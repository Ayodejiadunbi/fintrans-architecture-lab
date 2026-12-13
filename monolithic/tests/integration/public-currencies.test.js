import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';

test('public currency catalogue exposes active metadata and protects its request budget', {
    skip: process.env.FINTRANS_TEST_PUBLIC_CURRENCIES !== 'true' && 'Requires an isolated migrated PostgreSQL fixture'
}, async t => {
    assert.equal(process.env.DB_HOST, '127.0.0.1');
    assert.equal(process.env.DB_USER, 'fintrans_app');
    assert.equal(process.env.NODE_ENV, 'test');
    assert.ok(['fintrans_integration_test', 'fintrans_migration_007_replay_test'].includes(process.env.DB_NAME));
    assert.notEqual(process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES, 'true');

    process.env.SECURITY_THROTTLE_KEY = randomBytes(32).toString('hex');
    const { default: pool } = await import('../../src/config/database.js');
    t.after(() => pool.end());
    const { default: app } = await import('../../src/app.js');

    const { rows: [privileges] } = await pool.query(`
        SELECT current_database() AS database, current_user AS role,
               has_table_privilege(current_user, 'public.currencies', 'SELECT') AS can_read,
               has_table_privilege(current_user, 'public.currencies', 'INSERT, UPDATE, DELETE, TRUNCATE')
                   OR has_any_column_privilege(current_user, 'public.currencies', 'INSERT, UPDATE') AS can_write
    `);
    assert.deepEqual(privileges, {
        database: process.env.DB_NAME, role: 'fintrans_app', can_read: true, can_write: false
    });
    const { rows } = await pool.query('SELECT code, name, decimal_places, is_active FROM public.currencies ORDER BY code');
    const expected = rows.filter(row => row.is_active).map(({ code, name, decimal_places }) => ({
        code, name, decimal_places
    }));
    assert.equal(expected.length, 24);
    assert.ok(rows.some(row => !row.is_active), 'Seed an inactive test currency in the isolated fixture');
    for (const currency of expected) {
        assert.match(currency.code, /^[A-Z]{3}$/);
        assert.ok(currency.name);
        assert.ok(Number.isInteger(currency.decimal_places) && currency.decimal_places >= 0 && currency.decimal_places <= 3);
    }

    const server = app.listen(0, '127.0.0.1');
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const list = origin + '/api/public/currencies';
    const response = await fetch(list);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { currencies: expected });

    assert.equal((await fetch(list + '?include_inactive=true')).status, 400);
    const write = await fetch(list, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(write.status, 405);
    assert.equal(write.headers.get('Allow'), 'GET, HEAD');

    for (const [path, method] of [
        ['/api/accounts', 'GET'],
        ['/api/transactions', 'GET'],
        ['/api/transactions/transfer', 'POST'],
        ['/api/fx/operations', 'GET']
    ]) {
        assert.equal((await fetch(origin + path, { method })).status, 401, path);
    }

    const query = pool.query.bind(pool);
    const unavailable = t.mock.method(pool, 'query', (sql, ...args) => {
        if (sql.includes('FROM public.currencies')) {
            return Promise.reject(Object.assign(new Error('Synthetic database failure'), { code: 'XX000' }));
        }
        return query(sql, ...args);
    });
    try {
        const failure = await fetch(list);
        assert.equal(failure.status, 503);
        assert.deepEqual(await failure.json(), { message: 'Currency catalogue unavailable' });
    } finally {
        unavailable.mock.restore();
    }

    // The first three GETs consumed quota even when validation or the catalogue read failed.
    for (let request = 3; request < 60; request++) {
        const allowed = await fetch(list, { method: 'HEAD' });
        assert.equal(allowed.status, 200);
    }
    const limited = await fetch(list, { headers: { 'X-Forwarded-For': '192.0.2.42' } });
    assert.equal(limited.status, 429);
    assert.match(limited.headers.get('Retry-After'), /^[1-9]\d*$/);
    assert.deepEqual(await limited.json(), { message: 'Too many requests' });
    assert.equal((await fetch(origin + '/api/auth/registration/countries')).status, 200);
});
