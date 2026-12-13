import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { generateTotpEnrollment } from '../src/services/auth-factors.service.js';
import { passwordAllowed } from '../src/services/password-policy.js';

const { DB_HOST, DB_PORT, DB_NAME, STAFF_FACTOR_KEY, TEST_ADMIN_DB_USER, TEST_ADMIN_DB_PASSWORD,
    FINTRANS_PROVISION_SYNTHETIC_STAFF, NODE_ENV } = process.env;
const [email, role, displayName] = process.argv.slice(2);
const allowed = ['fintrans_day11_test', 'fintrans_integration_test', 'fintrans_migration_007_replay_test'];
if (FINTRANS_PROVISION_SYNTHETIC_STAFF !== 'true' || NODE_ENV !== 'test' ||
    DB_HOST !== '127.0.0.1' || !allowed.includes(DB_NAME) ||
    !/^[a-z0-9][a-z0-9.-]{0,75}@example\.invalid$/.test(email ?? '') ||
    !/^Synthetic [\p{L}0-9 -]{1,80}$/u.test(displayName ?? '') ||
    !/^[a-f0-9]{64}$/i.test(STAFF_FACTOR_KEY ?? '') || STAFF_FACTOR_KEY.toLowerCase() === process.env.AUTH_FACTOR_KEY?.toLowerCase() ||
    !TEST_ADMIN_DB_USER || !TEST_ADMIN_DB_PASSWORD) {
    throw new Error('Explicit isolated synthetic staff configuration required');
}
if (process.stdin.isTTY) throw new Error('Pipe the synthetic password privately on stdin');
const password = (await buffer(process.stdin)).toString().replace(/\r?\n$/, '');
if (!passwordAllowed(password, { first: displayName.split(' ').at(-1), email })) {
    throw new Error('Synthetic password does not meet policy');
}

const client = new pg.Client({
    host: DB_HOST, port: Number(DB_PORT), database: DB_NAME,
    user: TEST_ADMIN_DB_USER, password: TEST_ADMIN_DB_PASSWORD
});
await client.connect();
try {
    await client.query('BEGIN');
    const { rows: [identity] } = await client.query(`
        SELECT current_database() AS database, current_user=pg_get_userbyid(nspowner) AS owner
        FROM pg_namespace WHERE nspname='administration'
    `);
    if (identity?.database !== DB_NAME || !identity.owner) throw new Error('Schema owner required');
    const id = randomUUID();
    const totp = generateTotpEnrollment(id, STAFF_FACTOR_KEY);
    await client.query(`
        INSERT INTO administration.staff(id,email,display_name,role,password_hash,encrypted_totp)
        VALUES($1,$2,$3,$4,$5,$6)
    `, [id,email,displayName,role,await bcrypt.hash(password,12),totp.encrypted]);
    await client.query("INSERT INTO administration.audit(actor,event,resource,correlation_id) VALUES(NULL,'provisioned',$1,$2)",
        [id,randomUUID()]);
    await client.query('COMMIT');
    // A private terminal or file is required. Never include this factor in evidence.
    process.stdout.write(totp.secret + '\n');
} finally {
    await client.end();
}
