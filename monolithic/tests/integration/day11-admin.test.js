import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

const enabled = process.env.FINTRANS_TEST_ADMIN === 'true';
function currentCode(secret, offset = 0) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits = [...secret].map(char => alphabet.indexOf(char).toString(2).padStart(5,'0')).join('');
    const key = Buffer.from(bits.match(/.{8}/g).map(value => Number.parseInt(value,2)));
    const data = Buffer.alloc(8);
    data.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30_000) + offset));
    const digest = createHmac('sha1',key).update(data).digest();
    return String((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1_000_000).padStart(6,'0');
}

test('staff and customer isolation, enforced permissions, session lifecycle and independent approval', {
    skip: !enabled && 'Requires isolated Day 11 database and explicit fixture mode'
}, async t => {
    const container = process.env.FINTRANS_STAFF_TEST_CONTAINER;
    assert.equal(process.env.DB_NAME, 'fintrans_day11_test');
    assert.equal(process.env.DB_HOST, '127.0.0.1');
    assert.equal(process.env.NODE_ENV, 'test');
    assert.notEqual(process.env.STAFF_DB_USER, process.env.DB_USER);
    assert.match(container, /^fintrans-[a-z0-9-]+$/);
    const owner = process.env.TEST_ADMIN_DB_USER;
    assert.match(owner, /^[a-z][a-z0-9_]+$/);
    const sql = value => execFileSync('docker',['exec','-i',container,'psql','-XAt','-p','5433','-v','ON_ERROR_STOP=1',
        '-U',owner,'-d','fintrans_day11_test','-c',value],{encoding:'utf8'}).trim();
    assert.equal(sql("SELECT current_database() || ':' || (current_user = pg_get_userbyid(nspowner))::text FROM pg_namespace WHERE nspname='administration'"), 'fintrans_day11_test:true');
    const { default: app } = await import('../../src/app.js');
    const { adminPool } = await import('../../src/routes/admin.routes.js');
    const { default: customerPool } = await import('../../src/config/database.js');
    const { generateTotpEnrollment } = await import('../../src/services/auth-factors.service.js');
    assert.ok(adminPool);
    const server = app.listen(0, '127.0.0.1');
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await Promise.all([adminPool.end(),customerPool.end()]);
    });
    await once(server,'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    async function request(path, status, { token, body, method = body ? 'POST' : 'GET' } = {}) {
        const response = await fetch(base + path, { method,
            headers: { ...(body && {'Content-Type':'application/json'}), ...(token && {Authorization:'Bearer ' + token}) },
            body: body && JSON.stringify(body) });
        assert.equal(response.status,status,path);
        if (path.startsWith('/admin')) assert.equal(response.headers.get('cache-control'), 'no-store');
        return status === 204 ? null : response.json();
    }
    const password = 'SyntheticTest!' + randomUUID();
    const hash = await bcrypt.hash(password,12);
    const customerEmail = 'customer-' + randomUUID() + '@example.invalid';
    const customerId = sql(`INSERT INTO public.users(email,full_name,password_hash) VALUES ('${customerEmail}','Synthetic Admin Boundary Customer','${hash}') RETURNING id`).split('\n')[0];
    const makeStaff = async role => {
        const id = randomUUID();
        const email = role + '-' + id + '@example.invalid';
        const { encrypted,secret } = generateTotpEnrollment(id,process.env.STAFF_FACTOR_KEY);
        sql(`INSERT INTO administration.staff(id,email,display_name,role,password_hash,encrypted_totp)
             VALUES('${id}','${email}','Synthetic ${role}','${role}','${hash}','${encrypted}')`);
        return { id,email,secret };
    };
    const [maker, checker, target, operations] = await Promise.all(
        ['security','approver','auditor','operations'].map(makeStaff));
    await request('/admin/customers',401);
    await request('/admin/session',400,{body:{email:maker.email,password}});
    await request('/admin/session',401,{body:{email:customerEmail,password,otp:'111111'}});
    const unknown = { email:'throttle-' + randomUUID() + '@example.invalid',password,otp:'111111' };
    for (let hit=0; hit<8; hit++) await request('/admin/session',401,{body:unknown});
    await request('/admin/session',429,{body:unknown});
    const customer = await request('/auth/login',200,{body:{email:customerEmail,password}});
    assert.ok(customer.token);
    await request('/admin/customers',401,{token:customer.token});
    const forged = jwt.sign({sub:customerId,role:'admin',mfa:true,jti:randomUUID()},process.env.JWT_SECRET,
        {issuer:'fintrans',audience:'fintrans-api',expiresIn:'10m'});
    await request('/admin/customers',401,{token:forged});

    async function login(staff) {
        const body={email:staff.email,password,otp:currentCode(staff.secret,-1)};
        const {token}=await request('/admin/session',201,{body});
        await request('/admin/session',401,{body});
        return token;
    }
    const makerToken = await login(maker);
    const opsToken = await login(operations);
    const checkerToken = await login(checker);
    const targetToken = await login(target);
    const digest = token => createHash('sha256').update(token).digest('hex');
    assert.equal(sql(`SELECT count(*) FROM administration.sessions WHERE digest='${digest(makerToken)}'`),'1');
    await request('/accounts',401,{token:makerToken});
    await request('/admin/customers',403,{token:makerToken});
    await request('/admin/compliance',403,{token:opsToken});
    await request('/admin/customers?page=-1',400,{token:opsToken});
    await request('/admin/customers/'+randomUUID(),404,{token:opsToken});
    const detail = await request('/admin/customers/'+customerId,200,{token:opsToken});
    assert.equal(detail.record.id, customerId);
    assert.deepEqual(Object.keys(detail.record).sort(),
        ['id','display_name','is_active','created_at','kyc_status','aml_status','residence_country_code','contact_verified'].sort());
    const search = await request('/admin/search?q=Synthetic%20Admin%20Boundary',200,{token:opsToken});
    assert.ok(search.results.some(record => record.id === customerId));
    assert.deepEqual(await request('/admin/search?q=Synthetic%20Admin%20Boundary',200,{token:checkerToken}),{results:[]});
    await assert.rejects(customerPool.query('SELECT * FROM administration.staff'),{code:'42501'});
    await assert.rejects(adminPool.query('SELECT * FROM public.users'),{code:'42501'});
    await assert.rejects(adminPool.query("UPDATE administration.staff SET role='super_admin' WHERE false"),{code:'42501'});
    await assert.rejects(adminPool.query('DELETE FROM administration.audit WHERE false'),{code:'42501'});

    const suspension = {target:target.id,reason:'access_review'};
    await request('/admin/suspensions',403,{body:suspension,token:makerToken});
    await request('/admin/session/step-up',204,{body:{otp:currentCode(maker.secret)},token:makerToken});
    await request('/admin/session/step-up',403,{body:{otp:currentCode(maker.secret)},token:makerToken});
    await request('/admin/suspensions',403,{body:{...suspension,target:maker.id},token:makerToken});
    const {id} = await request('/admin/suspensions',201,{body:suspension,token:makerToken});
    await request('/admin/suspensions',409,{body:suspension,token:makerToken});
    const approve = '/admin/suspensions/'+id+'/approve';
    // Exercise the database independence check even with intentionally overlapping
    // fixture permissions. Restore the permission in the same test on every path.
    sql("INSERT INTO administration.role_permissions VALUES('security','staff.suspension.approve')");
    try { await request(approve,403,{body:{},token:makerToken}); }
    finally { sql("DELETE FROM administration.role_permissions WHERE role='security' AND permission='staff.suspension.approve'"); }
    await request('/admin/session/step-up',204,{body:{otp:currentCode(checker.secret)},token:checkerToken});
    assert.deepEqual(await Promise.all([1,2].map(() => request(approve,200,{body:{},token:checkerToken}))),[{id},{id}]);
    await request('/admin/session',401,{token:targetToken});
    await request('/admin/session',401,{body:{email:target.email,password,otp:currentCode(target.secret)}});
    assert.equal(sql(`SELECT count(*) FROM administration.audit WHERE event='suspension_approved' AND resource='${id}'`),'1');

    const lastSeen = digest(opsToken);
    sql(`UPDATE administration.sessions SET last_seen_at=clock_timestamp()-interval '11 minutes' WHERE digest='${lastSeen}'`);
    await request('/admin/session',401,{token:opsToken});
    sql(`UPDATE administration.sessions SET last_seen_at=clock_timestamp(), created_at=clock_timestamp()-interval '31 minutes' WHERE digest='${lastSeen}'`);
    await request('/admin/session',401,{token:opsToken});
    await request('/admin/session',204,{method:'DELETE',token:checkerToken});
    await request('/admin/session',401,{token:checkerToken});
    const audit = await request('/admin/audit',200,{token:makerToken});
    assert.ok(audit.items.some(event => event.event === 'denied' && event.actor === maker.id && event.correlation_id));
    assert.ok(audit.items.some(event => event.event === 'logout'));
    assert.equal(JSON.stringify(audit).includes('encrypted_totp'),false);
});
