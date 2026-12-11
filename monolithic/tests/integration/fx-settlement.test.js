import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import pg from 'pg';

test('FX conversion, treasury, reversal and rollback reconcile', {
    skip: process.env.FINTRANS_TEST_FX !== 'true' && 'Requires isolated FX fixtures'
}, async () => {
    const database = process.env.DB_NAME;
    assert.ok(['fintrans_integration_test', 'fintrans_rollback_test'].includes(database));
    assert.equal(process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES, 'true');
    const owner = new pg.Client({
        host: '127.0.0.1', port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433), database,
        user: process.env.TEST_ADMIN_DB_USER, password: process.env.TEST_ADMIN_DB_PASSWORD
    });
    await owner.connect();
    let server;
    let application;
    try {
        const identity = await owner.query(`
            SELECT current_database() AS database, current_user = pg_get_userbyid(relowner) AS owner
            FROM pg_class WHERE oid = 'public.fx_operations'::regclass
        `);
        assert.deepEqual(identity.rows[0], { database, owner: true });

        const syntheticUser = async (role, eligible = false) => {
            const { rows: [user] } = await owner.query(
                `INSERT INTO public.users (full_name,email,password_hash,role)
                 VALUES ('Synthetic FX Settlement',$1,'synthetic-unusable-password-hash',$2) RETURNING id`,
                [`fx-settlement-${randomUUID()}@example.invalid`, role]
            );
            if (eligible) await owner.query(`
                UPDATE public.customer_regulatory_profiles SET residence_country_code = 'GB', nationality_country_code = 'GB',
                    risk_level = 'low', kyc_status = 'verified', aml_status = 'cleared',
                    kyc_verified_at = now() - interval '1 day', kyc_expires_at = now() + interval '30 days',
                    aml_screened_at = now() - interval '1 day'
                WHERE user_id = $1
            `, [user.id]);
            return user.id;
        };

        const admin = await syntheticUser('admin');
        const customer = await syntheticUser('customer', true);
        const other = await syntheticUser('customer', true);
        const ineligible = await syntheticUser('customer');
        ({ default: application } = await import('../../src/config/database.js'));
        const appIdentity = await application.query('SELECT current_database() AS database, current_user AS role');
        assert.deepEqual(appIdentity.rows[0], { database, role: 'fintrans_app' });
        const { default: app } = await import('../../src/app.js');
        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const root = `http://127.0.0.1:${server.address().port}/api`;
        const request = async (actor, path, { method = 'GET', body, key, status = 200 } = {}) => {
            const token = jwt.sign({ sub: actor }, process.env.JWT_SECRET, {
                algorithm: 'HS256', issuer: 'fintrans', audience: 'fintrans-api', expiresIn: '5m'
            });
            const response = await fetch(root + path, {
                method, headers: {
                    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
                    ...(key ? { 'Idempotency-Key': key } : {})
                },
                body: body === undefined ? undefined : JSON.stringify(body)
            });
            const payload = await response.json();
            if (status !== null) assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(payload)}`);
            return { status: response.status, ...payload };
        };
        const account = async (actor, currency) => (await request(actor, '/accounts', {
            method: 'POST', body: { account_type: 'current', currency }, status: 201
        })).account.id;
        const banking = (actor, kind, accountId, amount) => request(actor, `/transactions/${kind}`, {
            method: 'POST', body: { account_id: accountId, amount }, key: randomUUID(), status: 201
        });
        const balance = async id => (await owner.query('SELECT balance FROM public.accounts WHERE id = $1', [id])).rows[0].balance;
        const reserve = async () => (await owner.query("SELECT available FROM public.fx_treasury_reserves WHERE currency = 'USD'")).rows[0].available;
        const source = await account(customer, 'GBP');
        const destination = await account(customer, 'USD');
        const sourceOther = await account(other, 'GBP');
        const destinationOther = await account(other, 'USD');
        const deniedSource = await account(ineligible, 'GBP');
        const deniedDestination = await account(ineligible, 'USD');
        await banking(customer, 'deposit', source, '200');
        await banking(other, 'deposit', sourceOther, '200');

        const { pair } = await request(admin, '/fx/pairs', {
            method: 'PUT', body: { source_currency: 'GBP', destination_currency: 'USD', is_active: true }
        });
        const rates = `/fx/pairs/${pair.id}/rates`;
        const rate = { rate: '2', fee: '1', source_reference: 'SYNTHETIC-SETTLEMENT', valid_until: new Date(Date.now() + 240_000).toISOString() };
        await request(admin, rates, { method: 'POST', body: { ...rate, rate: '0' }, status: 400 });
        await request(admin, rates, { method: 'POST', body: rate, status: 201 });
        const quote = async (actor, principal) => (await request(actor, '/fx/quotes', {
            method: 'POST', body: { pair_id: pair.id, principal }, key: randomUUID()
        })).quote;
        const convert = (actor, q, from, to, status = 200, key = randomUUID()) => request(actor, '/fx/conversions', {
            method: 'POST', body: { quote_id: q.id, source_account_id: from, destination_account_id: to }, key, status
        });
        const fund = (actor, amount, key = randomUUID(), status = 200) => request(actor, '/fx/treasury/funding', {
            method: 'POST', body: { currency: 'USD', amount }, key, status
        });
        const reverse = (actor, id, status = 200, key = randomUUID()) => request(actor, `/fx/conversions/${id}/reversals`, {
            method: 'POST', body: { reason: 'Synthetic full reversal' }, key, status
        });

        const before = Number(await reserve());
        const now = Date.now();
        const expiry = new Date(now + 1800).toISOString();
        await request(admin, rates, { method: 'POST', body: { ...rate, valid_until: expiry }, status: 201 });
        const expired = await quote(customer, '10');
        await setTimeout(Math.max(0, Date.parse(expiry) - Date.now()) + 50);
        await convert(customer, expired, source, destination, 404);
        await request(admin, rates, { method: 'POST', body: rate, status: 201 });

        const q = await quote(customer, '10');
        await convert(other, q, sourceOther, destinationOther, 404);
        await convert(ineligible, await quote(ineligible, '10'), deniedSource, deniedDestination, 403);
        if (before < 20) await convert(customer, q, source, destination, 409);
        await fund(customer, '20', randomUUID(), 403);
        const fundingKey = randomUUID();
        const funding = (await fund(admin, '20', fundingKey)).operation;
        assert.equal((await fund(admin, '20', fundingKey)).operation.id, funding.id);
        await fund(admin, '21', fundingKey, 409);
        assert.equal(Number(await reserve()), before + 20);

        const unfunded = await account(customer, 'GBP');
        const insufficient = await convert(customer, await quote(customer, '10'), unfunded, destination, 409);
        assert.equal(insufficient.message, 'Insufficient customer balance');
        const overLimit = await convert(customer, await quote(customer, '100'), source, destination, 409);
        assert.equal(overLimit.message, 'FX allowance exceeded');

        const key = randomUUID();
        const outcomes = await Promise.all([
            convert(customer, q, source, destination, null, key),
            convert(customer, q, source, destination, null, key)
        ]);
        assert.deepEqual(outcomes.map(row => row.status), [200, 200]);
        const original = outcomes[0].operation;
        assert.equal(outcomes[1].operation.id, original.id);
        await convert(customer, q, source, destination, 409);
        assert.equal(await balance(source), '189.00');
        assert.equal(await balance(destination), '20.00');
        const portfolio = await request(customer, '/dashboard/portfolio?reporting_currency=GBP');
        assert.equal(portfolio.booked_total, '199.00');
        assert.equal(portfolio.available_total, '199.00');
        assert.equal(portfolio.historical_change, null);
        const dollars = portfolio.holdings.find(holding => holding.currency === 'USD');
        assert.equal(dollars.rate_direction, 'inverse');
        assert.ok(dollars.rate_version_id);
        const preference = await request(customer, '/dashboard/preferences', { method: 'PUT',
            body: { reporting_currency: 'USD' } });
        assert.equal(preference.reporting_currency, 'USD');
        assert.equal((await request(customer, '/dashboard/portfolio')).booked_total, '398.00');
        assert.equal((await request(other, '/dashboard/preferences')).reporting_currency, 'GBP');
        await request(customer, '/dashboard/portfolio?reporting_currency=ZZZ', { status: 400 });


        const history = await request(customer, '/transactions');
        assert.ok(history.transactions.some(row => row.id === original.id && row.transaction_type === 'fx_conversion'));
        await request(other, `/transactions/${original.id}`, { status: 404 });
        const notifications = await request(customer, '/notifications');
        assert.ok(notifications.notifications.some(row => row.fx_operation_id === original.id));

        await request(admin, rates, { method: 'POST', body: { ...rate, rate: '3' }, status: 201 });
        await reverse(customer, original.id, 403);
        const reversalKey = randomUUID();
        const reversal = (await reverse(admin, original.id, 200, reversalKey)).operation;
        assert.equal(reversal.reversal_of, original.id);
        assert.equal(reversal.rate, original.rate);
        assert.equal(reversal.fee, '1');
        await reverse(admin, original.id, 409);
        assert.equal((await reverse(admin, original.id, 200, reversalKey)).operation.id, reversal.id);
        assert.equal(await balance(source), '200.00');
        assert.equal(await balance(destination), '0.00');

        const failureQuote = await quote(customer, '5');
        const expectedBalance = await balance(source);
        const expectedDestination = await balance(destination);
        const expectedReserve = await reserve();
        const expectedOperations = await owner.query('SELECT count(*) AS count FROM public.fx_operations');
        const expectedUsage = await owner.query(
            'SELECT * FROM public.customer_transaction_limit_usage WHERE user_id = $1 ORDER BY service_code, period_type', [customer]
        );
        await owner.query(`
            CREATE FUNCTION public.test_fail_fx_posting() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'Synthetic posting failure'; END
            $$;
            CREATE TRIGGER test_fail_fx_posting BEFORE INSERT ON public.fx_postings
            FOR EACH ROW EXECUTE FUNCTION public.test_fail_fx_posting();
        `);
        try {
            await convert(customer, failureQuote, source, destination, 500);
        } finally {
            await owner.query('DROP TRIGGER test_fail_fx_posting ON public.fx_postings; DROP FUNCTION public.test_fail_fx_posting()');
        }
        assert.equal(await balance(source), expectedBalance);
        assert.equal(await balance(destination), expectedDestination);
        assert.equal(await reserve(), expectedReserve);
        assert.deepEqual((await owner.query('SELECT count(*) AS count FROM public.fx_operations')).rows, expectedOperations.rows);
        assert.deepEqual((await owner.query(
            'SELECT * FROM public.customer_transaction_limit_usage WHERE user_id = $1 ORDER BY service_code, period_type', [customer]
        )).rows, expectedUsage.rows);
        assert.equal((await owner.query('SELECT 1 FROM public.fx_quote_claims WHERE quote_id = $1', [failureQuote.id])).rowCount, 0);

        // Separate idempotency keys must still contend on the same quote.
        const duplicate = await quote(customer, '1');
        const sameQuote = await Promise.all([
            convert(customer, duplicate, source, destination, null),
            convert(customer, duplicate, source, destination, null)
        ]);
        assert.deepEqual(sameQuote.map(row => row.status).sort(), [200, 409]);
        await reverse(admin, sameQuote.find(row => row.operation).operation.id);

        const remaining = Number(await reserve());
        const use = Math.floor(remaining / 3 / 2) + 1;
        assert.ok(use <= 75, 'Use a disposable database with a small USD reserve');
        const race = await Promise.all([
            convert(customer, await quote(customer, String(use)), source, destination, null),
            convert(other, await quote(other, String(use)), sourceOther, destinationOther, null)
        ]);
        assert.deepEqual(race.map(row => row.status).sort(), [200, 409]);
        const winner = race.find(row => row.operation).operation;
        const winnerCustomer = winner.source_account_id === source ? customer : other;
        await banking(winnerCustomer, 'withdrawal', winner.destination_account_id, winner.destination_credit);
        await reverse(admin, winner.id, 409);
        assert.equal((await owner.query(
            "SELECT 1 FROM public.audit_logs WHERE action = 'FX_REVERSAL_EXCEPTION' AND resource_id = $1", [winner.id]
        )).rowCount, 1);

        const checks = [
            'UPDATE public.accounts SET balance = 10 WHERE false',
            'UPDATE public.fx_treasury_reserves SET available = 10 WHERE false',
            'DELETE FROM public.fx_operations WHERE false',
            'DELETE FROM public.fx_postings WHERE false',
            'SELECT public.fund_fx_treasury(NULL, NULL, NULL, NULL)',
            'SELECT public.reverse_fx_conversion(NULL, NULL, NULL, NULL)'
        ];
        for (const sql of checks) await assert.rejects(application.query(sql), { code: '42501' });
        await owner.query('SELECT public.verify_fx_operation(id) FROM public.fx_operations');
    } finally {
        if (server) {
            server.close();
            await once(server, 'close');
        }
        if (application) await application.end();
        await owner.end();
    }
});
