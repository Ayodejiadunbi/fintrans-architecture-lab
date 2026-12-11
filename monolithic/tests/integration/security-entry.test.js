import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';

test('API consumes a shared security budget and emits redacted denials', {
    skip: process.env.FINTRANS_TEST_SECURITY_ENTRY !== 'true' && 'Requires isolated security entry database'
}, async () => {
    assert.equal(process.env.DB_NAME, 'fintrans_integration_test');
    const previousFixtureSetting = process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES;
    process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES = 'false';
    const { default: pool } = await import('../../src/config/database.js');
    const { default: app } = await import('../../src/app.js');
    const email = `budget-${randomUUID()}@example.invalid`;
    const digest = createHmac('sha256', process.env.SECURITY_THROTTLE_KEY ?? process.env.JWT_SECRET)
        .update('login-account').update('\0').update(email).digest('hex');
    const events = [];
    const warn = console.warn;
    console.warn = event => events.push(JSON.parse(event));
    const server = app.listen(0, '127.0.0.1');
    try {
        await once(server, 'listening');
        // Separate database connections preconsume capacity. The HTTP process must
        // read that same budget even though this email has never hit its router.
        const consume = () => pool.query(
            "SELECT public.consume_security_budget('login-account',$1) AS retry", [digest]
        );
        const results = await Promise.all(Array.from({ length: 9 }, consume));
        assert.equal(results.filter(result => result.rows[0].retry === 0).length, 8);
        assert.equal(results.filter(result => result.rows[0].retry > 0).length, 1);
        const url = `http://127.0.0.1:${server.address().port}/api`;
        const response = await fetch(url + '/auth/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: 'synthetic-invalid' })
        });
        assert.equal(response.status, 429);
        assert.match(response.headers.get('retry-after'), /^\d+$/);
        await response.json();
        const protectedResponse = await fetch(url + '/accounts');
        assert.equal(protectedResponse.status, 401);
        await protectedResponse.json();
        assert.deepEqual(events.map(({ surface, status }) => [surface, status]), [['auth', 429], ['accounts', 401]]);
        assert.ok(events.every(event => JSON.stringify(Object.keys(event).sort()) ===
            JSON.stringify(['event', 'method', 'status', 'surface', 'timestamp'])));
        await assert.rejects(pool.query('SELECT * FROM public.security_throttle_buckets'), { code: '42501' });
    } finally {
        console.warn = warn;
        if (previousFixtureSetting === undefined) delete process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES;
        else process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES = previousFixtureSetting;
        server.close();
        await once(server, 'close');
        await pool.end();
    }
});
