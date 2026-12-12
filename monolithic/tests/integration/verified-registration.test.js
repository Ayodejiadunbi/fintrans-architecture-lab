import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const origin = process.env.FINTRANS_REGISTRATION_TEST_ORIGIN;
const mailpit = process.env.FINTRANS_REGISTRATION_TEST_MAILPIT;
const container = process.env.FINTRANS_REGISTRATION_TEST_CONTAINER;
const example = {
    account_type:'personal',first:'Élodie',last:'O’Neill',birth_date:'1997-05-15',dial_code:'+1',
    residence:'GB',nationality:'FR',street:'42 Synthetic Lane',city:'Testborough',postal:'SW1A 1AA',
    employment:'employed',source_of_funds:'income',purpose:'everyday',tax_country:'GB',simulator_acknowledged:true
};

test('isolated Mailpit registration verifies contacts atomically and fails closed', {
    skip: !(origin && mailpit && container) && 'Requires isolated registration server, Mailpit and disposable fixture'
}, async () => {
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
    assert.match(mailpit,/^http:\/\/127\.0\.0\.1:\d+$/);
    assert.match(container,/^fintrans-[\w-]+$/);
    const request = (path,body,token) => fetch(origin+'/api'+path,{
        method:body ? 'POST' : 'GET', headers:{'Content-Type':'application/json',...(token&&{Authorization:'Bearer '+token})},
        ...(body&&{body:JSON.stringify(body)})
    });
    const base = '/auth/registration/drafts';
    const password = 'Violet!'+randomUUID();
    function fixture(sql) {
        return execFileSync('docker',['exec','-i',container,'psql','-X','-tA','-v','ON_ERROR_STOP=1',
            '-p','5433','-U','ayodejiadunbi','-d','fintrans_migration_007_replay_test','-c',sql],{encoding:'utf8'}).trim();
    }
    async function readCode(recipient, previous) {
        for (let i=0;i<30;i++) {
            const { messages } = await (await fetch(mailpit+'/api/v1/messages')).json();
            const mail=messages.find(row => row.ID!==previous && row.To.some(address => address.Address===recipient));
            if (mail) {
                const message=await (await fetch(mailpit+'/api/v1/message/'+mail.ID)).json();
                const code=message.Text.match(/code is (\d{6})/);
                assert.ok(code);
                return { id:mail.ID,code:code[1] };
            }
            await delay(100);
        }
        assert.fail('Synthetic verification delivery did not arrive');
    }
    // This suite shares one loopback IP. Clear only its disposable fixture scope.
    const resetFixtureIpBudget = () => fixture("DELETE FROM public.security_throttle_buckets WHERE scope='register-ip'");
    resetFixtureIpBudget();
    const identity={...example,email:randomUUID()+'@example.invalid',mobile:'20255501'+String(randomInt(0,100)).padStart(2,'0')};
    const uk = {...identity,step:1,phone_country:'GB',dial_code:'+44',mobile:'7700900123'};
    const invalidUK = await request('/auth/registration/validate-step',uk);
    assert.equal(invalidUK.status,400);
    assert.equal((await invalidUK.json()).field,'mobile');
    assert.equal((await request('/auth/registration/validate-step',{...uk,mobile:'+44 7400 123456'})).status,204);
    const lookup = await request('/auth/registration/address-lookup',{country:'GB',postcode:'SW1A1AA'});
    assert.equal(lookup.status,200);
    const addresses = await lookup.json();
    assert.equal(addresses.simulated,true);
    assert.ok(addresses.addresses.some(address=>address.street==='12 Demo Crescent'));
    resetFixtureIpBudget();
    assert.equal((await request('/auth/register',{full_name:'Direct bypass',email:identity.email,password})).status,403);
    assert.equal((await request(base,{...identity,postal:'bad'})).status,400);
    const opened=await request(base,identity);
    assert.equal(opened.status,201);
    const {id}=await opened.json();
    const path=base+'/'+id;
    assert.equal((await request('/auth/register',{challenge:id,password,confirm_password:password})).status,403);
    assert.equal((await request(path+'/mobile/send',{})).status,429);
    assert.equal((await request(path+'/email/send',{})).status,202);
    const sent=await readCode(identity.email);
    assert.equal((await request(path+'/email/send',{})).status,429);
    const wrong=sent.code==='000000'?'111111':'000000';
    for (let i=0;i<5;i++) assert.equal((await request(path+'/email/verify',{code:wrong})).status,400);
    assert.equal((await request(path+'/email/verify',{code:sent.code})).status,400);
    fixture(`UPDATE public.registration_contact_budgets SET last_sent_at=now()-interval '61 seconds' WHERE contact_key=(SELECT email FROM public.registration_drafts WHERE id='${id}'::uuid)`);
    assert.equal((await request(path+'/email/send',{})).status,202);
    const second=await readCode(identity.email,sent.id);
    fixture(`UPDATE public.registration_challenges SET expires_at=now()-interval '1 second' WHERE draft_id='${id}'::uuid`);
    assert.equal((await request(path+'/email/verify',{code:second.code})).status,400);
    fixture(`UPDATE public.registration_contact_budgets SET last_sent_at=now()-interval '61 seconds' WHERE contact_key=(SELECT email FROM public.registration_drafts WHERE id='${id}'::uuid)`);
    assert.equal((await request(path+'/email/send',{})).status,202);
    const third=await readCode(identity.email,second.id);
    if (third.code!==second.code) assert.equal((await request(path+'/email/verify',{code:second.code})).status,400);
    const races=await Promise.all([1,2].map(()=>request(path+'/email/verify',{code:third.code})));
    assert.deepEqual(races.map(response => response.status).sort(),[204,400]);
    assert.deepEqual(await (await request(path)).json(),{email_verified:true,mobile_verified:false});
    resetFixtureIpBudget();
    const duplicate=await request(base,identity);
    assert.equal(duplicate.status,201);
    const secondDraft=(await duplicate.json()).id;
    fixture(`UPDATE public.registration_contact_budgets SET sent=6,last_sent_at=now()-interval '61 seconds'
        WHERE channel='email' AND contact_key=(SELECT email FROM public.registration_drafts WHERE id='${id}'::uuid)`);
    assert.equal((await request(base+'/'+secondDraft+'/email/send',{})).status,429);
    assert.equal(fixture("SELECT has_any_column_privilege('fintrans_app','public.users','INSERT')"),'f');
    resetFixtureIpBudget();
    const inbox='mobile-simulator@example.invalid';
    const earlier=(await (await fetch(mailpit+'/api/v1/messages')).json()).messages.find(row=>row.To.some(address=>address.Address===inbox));
    assert.equal((await request(path+'/mobile/send',{})).status,202);
    const mobile=await readCode(inbox,earlier?.ID);
    assert.equal((await request(path+'/mobile/verify',{code:mobile.code})).status,204);
    assert.equal((await request('/auth/register',{challenge:id,password:'Password123!',confirm_password:'Password123!'})).status,400);
    assert.equal((await request('/auth/register',{challenge:id,password,confirm_password:'unmatched'})).status,400);
    const create=()=>request('/auth/register',{challenge:id,password,confirm_password:password});
    const completions=await Promise.all([create(),create()]);
    assert.ok(completions.some(response=>response.status===202));
    const state=fixture(`SELECT count(*)||':'||min(kyc_status)||':'||min(aml_status)
        FROM public.users u JOIN public.customer_regulatory_profiles p ON p.user_id=u.id
        JOIN public.registered_personal_profiles r ON r.user_id=u.id WHERE r.draft_id='${id}'::uuid`);
    assert.equal(state,'1:pending:pending');
    fixture(`
        DO $guard$ BEGIN
            INSERT INTO public.accounts(user_id,account_number,currency)
            SELECT user_id,'9990000011','GBP' FROM public.registered_personal_profiles WHERE draft_id='${id}'::uuid;
            RAISE EXCEPTION 'Direct account opening should have been denied';
        EXCEPTION WHEN SQLSTATE 'RA001' THEN NULL;
        END $guard$;
    `);
    const login=await request('/auth/login',{email:identity.email,password});
    const { token,mfa_enrollment_required:required }=await login.json();
    assert.equal(required,true);
    assert.equal((await request('/accounts',null,token)).status,403);
    console.log('Verified registration challenge failure, expiry, resend, concurrency and financial gates passed.');
});
