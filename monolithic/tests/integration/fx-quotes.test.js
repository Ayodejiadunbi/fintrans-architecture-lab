import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import pg from 'pg';

const database = process.env.DB_NAME;
const enabled = process.env.FINTRANS_TEST_FX === 'true';

test('FX API versions rates, protects quote ownership and claims quotes once', {
    skip: !enabled && 'Requires the isolated FX migration and privileged fixture opt-in'
}, async () => {
    assert.ok(['fintrans_integration_test', 'fintrans_rollback_test'].includes(database));
    assert.equal(process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES, 'true');

    const owner = new pg.Client({
        host: '127.0.0.1',
        port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433),
        database,
        user: process.env.TEST_ADMIN_DB_USER,
        password: process.env.TEST_ADMIN_DB_PASSWORD
    });
    await owner.connect();

    let server;
    let pool;
    try {
        const { rows: [identity] } = await owner.query(`
            SELECT current_database() AS database, current_user AS role,
                   pg_get_userbyid(relowner) AS owner
            FROM pg_class WHERE oid = 'public.fx_quotes'::regclass
        `);
        assert.equal(identity.database, database);
        assert.equal(identity.role, process.env.TEST_ADMIN_DB_USER);
        assert.equal(identity.role, identity.owner);
        assert.notEqual(identity.role, 'fintrans_app');

        const syntheticUser = async role => {
            const { rows } = await owner.query(
                `INSERT INTO public.users (full_name, email, password_hash, role)
                 VALUES ('Synthetic FX Test', $1, 'synthetic-unusable-password-hash', $2) RETURNING id`,
                [`fx-${randomUUID()}@example.invalid`, role]
            );
            return rows[0].id;
        };

        const admin = await syntheticUser('admin');
        const customer = await syntheticUser('customer');
        const other = await syntheticUser('customer');
        ({ default: pool } = await import('../../src/config/database.js'));
        const { rows: [appIdentity] } = await pool.query('SELECT current_database() AS database, current_user AS role');
        assert.deepEqual(appIdentity, { database, role: 'fintrans_app' });

        const { default: app } = await import('../../src/app.js');
        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const url = 'http://127.0.0.1:' + server.address().port + '/api/fx';
        const request = async (actor, path, method = 'GET', body, key) => {
            const headers = { 'Content-Type': 'application/json' };
            if (actor) {
                // Deliberately use an admin claim for every identity.
                // Privileged operations check the current database role.
                const token = jwt.sign({ sub: actor, role: 'admin' }, process.env.JWT_SECRET, {
                    algorithm: 'HS256', issuer: 'fintrans', audience: 'fintrans-api', expiresIn: '5m'
                });
                headers.Authorization = 'Bearer ' + token;
            }
            if (key) headers['Idempotency-Key'] = key;
            const response = await fetch(url + path, {
                method, headers, body: body ? JSON.stringify(body) : undefined
            });
            return { status: response.status, body: await response.json() };
        };

        const pairInput = { source_currency: 'GBP', destination_currency: 'JPY', is_active: true };
        assert.equal((await request(null, '/pairs')).status, 401);
        assert.equal((await request(customer, '/pairs', 'PUT', pairInput)).status, 403);
        assert.equal((await request(admin, '/pairs', 'PUT', { ...pairInput, destination_currency: 'GBP' })).status, 400);
        const configured = await request(admin, '/pairs', 'PUT', pairInput);
        assert.equal(configured.status, 200, JSON.stringify(configured.body));
        const pair = configured.body.pair.id;
        assert.ok((await request(customer, '/pairs')).body.pairs.some(row => row.id === pair));

        const rateInput = {
            rate: '2.5', fee: '0.25', source_reference: 'SIMULATED-TEST',
            valid_until: new Date(Date.now() + 120_000).toISOString()
        };
        const ratePath = '/pairs/' + pair + '/rates';
        assert.equal((await request(other, ratePath, 'POST', rateInput)).status, 403);
        assert.equal((await request(admin, ratePath, 'POST', { ...rateInput, fee: '0.001' })).status, 400);
        const first = await request(admin, ratePath, 'POST', rateInput);
        assert.equal(first.status, 201, JSON.stringify(first.body));

        const key = randomUUID();
        const input = { pair_id: pair, principal: '1.00' };
        const results = await Promise.all([
            request(customer, '/quotes', 'POST', input, key),
            request(customer, '/quotes', 'POST', input, key)
        ]);
        for (const result of results) assert.equal(result.status, 200, JSON.stringify(result.body));
        const quote = results[0].body.quote;
        assert.deepEqual(results[1].body.quote, quote);
        assert.equal(quote.total_debit, '1.25');
        assert.equal(quote.destination_credit, '2');
        assert.equal(quote.rounding_difference, '-0.500');
        assert.equal((await request(other, '/quotes/' + quote.id)).status, 404);
        assert.equal((await request(customer, '/quotes/' + quote.id)).body.quote.id, quote.id);
        assert.equal((await request(customer, '/quotes', 'POST', { ...input, principal: '2.00' }, key)).status, 409);

        const second = await request(admin, ratePath, 'POST', { ...rateInput, rate: '3.5' });
        assert.equal(second.status, 201);
        assert.equal(second.body.rate.version, first.body.rate.version + 1);
        assert.deepEqual((await request(customer, '/quotes', 'POST', input, key)).body.quote, quote);

        const next = await request(customer, '/quotes', 'POST', input, randomUUID());
        assert.equal(next.body.quote.destination_credit, '4');
        assert.equal(next.body.quote.rate_version_id, second.body.rate.id);
        assert.equal((await request(customer, '/quotes', 'POST', { ...input, principal: 1 }, randomUUID())).status, 400);

        await assert.rejects(pool.query('SELECT * FROM public.fx_quotes'), { code: '42501' });
        await assert.rejects(pool.query('UPDATE public.fx_rate_versions SET rate = 1 WHERE false'), { code: '42501' });
        await assert.rejects(pool.query('SELECT public.claim_fx_quote($1, $2)', [customer, quote.id]), { code: '42501' });
        await assert.rejects(owner.query('SELECT public.claim_fx_quote($1, $2)', [other, quote.id]), { code: 'FX003' });
        await owner.query('BEGIN');
        await owner.query('SELECT public.claim_fx_quote($1, $2)', [customer, quote.id]);
        await owner.query('SAVEPOINT second_claim');
        await assert.rejects(owner.query('SELECT public.claim_fx_quote($1, $2)', [customer, quote.id]), { code: 'FX004' });
        await owner.query('ROLLBACK TO SAVEPOINT second_claim');
        await owner.query('ROLLBACK');
        const afterRollback = await owner.query('SELECT 1 FROM public.fx_quote_claims WHERE quote_id = $1', [quote.id]);
        assert.equal(afterRollback.rowCount, 0);

        const { rows: [rounding] } = await owner.query(`
            SELECT public.fx_round_half_even(1.005, 2::smallint) AS cents,
                   public.fx_round_half_even(1.2355, 3::smallint) AS mills,
                   public.fx_round_half_even(-2.5, 0::smallint) AS negative,
                   public.fx_round_half_even(999999999999999.125, 2::smallint) AS large
        `);
        assert.deepEqual(rounding, { cents: '1.00', mills: '1.236', negative: '-2', large: '999999999999999.12' });

        const shortExpiry = new Date(Date.now() + 2_000).toISOString();
        assert.equal((await request(admin, ratePath, 'POST', { ...rateInput, valid_until: shortExpiry })).status, 201);
        const shortQuote = await request(customer, '/quotes', 'POST', input, randomUUID());
        assert.equal(shortQuote.status, 200);
        assert.equal(new Date(shortQuote.body.quote.expires_at).toISOString(), shortExpiry);

        await setTimeout(Math.max(0, Date.parse(shortExpiry) - Date.now()) + 50);
        assert.equal((await request(customer, '/quotes', 'POST', input, randomUUID())).status, 404);
        await assert.rejects(owner.query('SELECT public.claim_fx_quote($1, $2)', [customer, shortQuote.body.quote.id]), { code: 'FX003' });

        assert.equal((await request(admin, '/pairs', 'PUT', { ...pairInput, is_active: false })).status, 200);
        assert.ok(!(await request(customer, '/pairs')).body.pairs.some(row => row.id === pair));
        await assert.rejects(owner.query('SELECT public.claim_fx_quote($1, $2)', [customer, quote.id]), { code: 'FX003' });

        await owner.query("UPDATE public.users SET role = 'customer' WHERE id = $1", [admin]);
        assert.equal((await request(admin, ratePath, 'POST', rateInput)).status, 403);
    } finally {
        if (server) {
            server.close();
            await once(server, 'close');
        }
        if (pool) await pool.end();
        await owner.end();
    }
});
