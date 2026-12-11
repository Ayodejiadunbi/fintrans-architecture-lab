import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';

test('platform, merchant postings and card controls enforce ownership and financial invariants', {
    skip: process.env.FINTRANS_TEST_ACCEPTANCE !== 'true' && 'Requires isolated acceptance fixtures'
}, async () => {
    const database = process.env.DB_NAME;
    assert.equal(database, 'fintrans_integration_test');
    assert.equal(process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES, 'true');
    const owner = new pg.Client({
        host: '127.0.0.1', port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433), database,
        user: process.env.TEST_ADMIN_DB_USER, password: process.env.TEST_ADMIN_DB_PASSWORD
    });
    await owner.connect();
    let appPool;
    let server;
    try {
        const { rows: [identity] } = await owner.query(`
            SELECT current_database() database, current_user = pg_get_userbyid(relowner) AS owner
            FROM pg_class WHERE oid = 'public.pay_postings'::regclass
        `);
        assert.deepEqual(identity, { database, owner: true });
        ({ default: appPool } = await import('../../src/config/database.js'));
        const { rows: [runtime] } = await appPool.query('SELECT current_database() database,current_user AS role');
        assert.deepEqual(runtime, { database, role: 'fintrans_app' });
        const { default: app } = await import('../../src/app.js');
        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');

        async function request(path, { method = 'GET', token, body, key, status = 200 } = {}) {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
                method, headers: { 'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(key ? { 'Idempotency-Key': key } : {}) },
                body: body === undefined ? undefined : JSON.stringify(body)
            });
            const payload = response.status === 204 ? null : await response.json();
            if (status === null) return { status: response.status, payload };
            assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(payload)}`);
            return payload;
        }

        async function customer() {
            const credentials = { email: `acceptance-${randomUUID()}@example.invalid`, password: randomUUID() };
            const { user } = await request('/auth/register', { method: 'POST', body: {
                ...credentials, full_name: 'Synthetic Acceptance Customer' }, status: 201 });
            await owner.query(`UPDATE public.customer_regulatory_profiles
                SET residence_country_code = 'GB', nationality_country_code = 'GB', risk_level = 'low',
                    kyc_status = 'verified', aml_status = 'cleared', kyc_verified_at = now() - interval '1 day',
                    kyc_expires_at = now() + interval '30 days', aml_screened_at = now() - interval '1 day'
                WHERE user_id = $1`, [user.id]);
            return { id: user.id, credentials, token: (await request('/auth/login', {
                method: 'POST', body: credentials
            })).token };
        }

        const payer = await customer();
        const merchant = await customer();
        const agent = await customer();
        await owner.query('INSERT INTO public.support_agents(user_id) VALUES ($1)', [agent.id]);

        const serviceCodes = ['MERCHANT_PAYMENT', 'PROTECTED_PAYMENT', 'MERCHANT_SETTLEMENT', 'CARD_ISSUANCE', 'CARD_PAYMENT'];
        await owner.query('UPDATE public.financial_services SET is_active = TRUE WHERE code = ANY($1::text[])', [serviceCodes]);
        await owner.query(`INSERT INTO public.service_eligibility(country_code,service_code,is_allowed,policy_reference,effective_from)
            SELECT 'GB',code,TRUE,'SIM-ACCEPTANCE',now()-interval '1 day' FROM unnest($1::text[]) code
            ON CONFLICT (country_code,service_code) DO NOTHING`, [serviceCodes]);
        await owner.query(`INSERT INTO public.transaction_limit_policies(country_code,service_code,currency,risk_level,
            single_transaction_limit,daily_limit,monthly_limit,policy_reference,is_active,effective_from)
            SELECT 'GB',code,'GBP','low',50,100,200,'SIM-ACCEPTANCE',TRUE,now()-interval '1 day'
            FROM unnest($1::text[]) code
            WHERE NOT EXISTS (SELECT 1 FROM public.transaction_limit_policies p WHERE p.service_code = code AND p.currency = 'GBP')
        `, [serviceCodes]);
        const { rows: [shop] } = await owner.query(
            "INSERT INTO public.pay_merchants(owner_id,name,active) VALUES ($1,'Synthetic Merchant',TRUE) RETURNING id",
            [merchant.id]
        );

        const account = async actor => (await request('/accounts', { token: actor.token, method: 'POST',
            body: { account_type: 'current', currency: 'GBP' }, status: 201 })).account.id;
        const source = await account(payer);
        const payout = await account(merchant);
        await request('/transactions/deposit', { token: payer.token, method: 'POST', key: randomUUID(),
            body: { account_id: source, amount: '60' }, status: 201 });
        const { transaction: withdrawal } = await request('/transactions/withdrawal', {
            token: payer.token, method: 'POST', key: randomUUID(), body: { account_id: source, amount: '5' }, status: 201
        });
        const period = new Date().toISOString().slice(0, 7);
        await request('/insights/categories/' + withdrawal.id, {
            token: merchant.token, method: 'PUT', body: { category: 'food' }, status: 404
        });
        await request('/insights/categories/' + withdrawal.id, {
            token: payer.token, method: 'PUT', body: { category: 'food' }, status: 204
        });
        await request('/insights/budgets', { token: payer.token, method: 'PUT',
            body: { period, currency: 'GBP', category: 'food', amount: '30' }, status: 204 });
        const insight = await request('/insights/monthly/' + period, { token: payer.token });
        assert.deepEqual(insight.groups.map(row => [row.category, Number(row.gross), Number(row.budget)]), [['food', 5, 30]]);

        const { case: support } = await request('/support/cases', { token: payer.token, method: 'POST',
            body: { category: 'fraud', subject: 'Synthetic suspicious activity', message: 'Please review',
                transaction_id: withdrawal.id }, status: 201 });
        await request('/support/cases/' + support.id, { token: merchant.token, status: 404 });
        await request('/support/cases', { token: merchant.token, method: 'POST',
            body: { category: 'payment', subject: 'Synthetic', message: 'Test', transaction_id: withdrawal.id }, status: 404 });
        const actionPath = '/support/cases/' + support.id + '/actions';
        await request(actionPath, { token: merchant.token, method: 'POST', body: { action: 'claim' }, status: 404 });
        await request(actionPath, { token: agent.token, method: 'POST', body: { action: 'claim' }, status: 204 });
        await request(actionPath, { token: agent.token, method: 'POST', body: { action: 'note', message: 'Private' }, status: 204 });
        await request(actionPath, { token: agent.token, method: 'POST', body: { action: 'reply', message: 'Reviewed' }, status: 204 });
        const customerCase = await request('/support/cases/' + support.id, { token: payer.token });
        assert.deepEqual(customerCase.messages.map(row => row.body), ['Reviewed', 'Please review']);
        const escalation = await request('/support/assistant', { token: payer.token, method: 'POST', body: { topic: 'fraud' } });
        assert.equal(escalation.humanEscalation, true);
        await request(actionPath, { token: agent.token, method: 'POST', body: { action: 'resolve' }, status: 204 });
        await request(actionPath, { token: payer.token, method: 'POST', body: { action: 'reopen' }, status: 204 });

        const { card } = await request('/cards', { token: payer.token, method: 'POST',
            body: { account_id: source, label: 'Simulation', spending_limit: '10' }, status: 201 });
        const createIntent = (mode, amount) => request('/pay/intents', { token: merchant.token, method: 'POST',
            key: randomUUID(), body: { merchant_id: shop.id, currency: 'GBP', amount, mode } });
        const { intent } = await createIntent('protected_milestone', '7');
        const checkout = await request('/pay/intents/' + intent.id, { token: payer.token });
        assert.equal(checkout.intent.merchant_name, 'Synthetic Merchant');
        assert.equal(checkout.intent.amount, '7');
        assert.equal(checkout.intent.status, 'ready');
        const capture = (token, accountId, key, status, cardId = card.id, intentId = intent.id) =>
            request('/pay/intents/' + intentId + '/capture', { token, method: 'POST', key, status,
                body: { account_id: accountId, card_id: cardId } });
        await request('/cards/' + card.id, { token: merchant.token, method: 'PATCH', body: { status: 'closed' }, status: 404 });
        await request('/cards/' + card.id, { token: payer.token, method: 'PATCH', body: { status: 'frozen' }, status: 204 });
        await capture(payer.token, source, randomUUID(), 404);
        await request('/cards/' + card.id, { token: payer.token, method: 'PATCH', body: { status: 'active' }, status: 204 });
        await capture(merchant.token, source, randomUUID(), 404);
        const paymentKey = randomUUID();
        const [first, duplicate] = await Promise.all([
            capture(payer.token, source, paymentKey, 200),
            capture(payer.token, source, paymentKey, 200)
        ]);
        assert.deepEqual(first, duplicate);
        const payment = first.payment.id;
        const actions = '/pay/operations/' + payment + '/actions';
        const { intent: overCardLimit } = await createIntent('link', '4');
        await capture(payer.token, source, randomUUID(), 409, card.id, overCardLimit.id);
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'settle', payout_account_id: payout }, status: 404 });
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'release', decision_reference: 'SIM-DELIVERY' }, status: 404 });
        await request(actions, { token: payer.token, method: 'POST', body: { action: 'release', decision_reference: 'SIM-DELIVERY' } });
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'settle', payout_account_id: payout } });
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'refund' }, status: 409 });
        const { receipt } = await request('/receipts/FT-P-' + payment, { token: payer.token });
        assert.equal(Number(receipt.total_debit), 7);
        await request('/receipts/FT-P-' + payment, { token: agent.token, status: 404 });

        const { intent: refundIntent } = await createIntent('qr', '4');
        const { payment: refundPayment } = await capture(payer.token, source, randomUUID(), 200, null, refundIntent.id);
        await request('/pay/operations/' + refundPayment.id + '/actions', {
            token: merchant.token, method: 'POST', body: { action: 'refund' }
        });
        const refund = await request('/receipts/FT-V-' + refundPayment.id, { token: payer.token });
        assert.equal(refund.receipt.original_receipt, 'FT-P-' + refundPayment.id);
        const balances = await owner.query('SELECT id,balance FROM public.accounts WHERE id IN ($1,$2)', [source, payout]);
        assert.deepEqual(Object.fromEntries(balances.rows.map(row => [row.id, Number(row.balance)])), { [source]: 48, [payout]: 7 });
        await assert.rejects(appPool.query('UPDATE public.pay_postings SET amount = 0'), { code: '42501' });

        const { intent: concurrentIntent } = await createIntent('checkout', '30');
        const [banking, pay] = await Promise.all([
            request('/transactions/withdrawal', { token: payer.token, method: 'POST', key: randomUUID(),
                status: null, body: { account_id: source, amount: '30' } }),
            capture(payer.token, source, randomUUID(), null, null, concurrentIntent.id)
        ]);
        const bankingWon = banking.status === 201;
        assert.equal(pay.status, bankingWon ? 409 : 200);
        if (!bankingWon) assert.match(banking.payload.message, /insufficient funds/i);
        const { rows: [remaining] } = await owner.query('SELECT balance FROM public.accounts WHERE id = $1', [source]);
        assert.equal(Number(remaining.balance), 18);

        const { token: second } = await request('/auth/login', { method: 'POST', body: payer.credentials });
        const sessions = (await request('/security/sessions', { token: payer.token })).sessions;
        assert.equal(sessions.length, 2);
        await request('/security/sessions/' + sessions.find(row => !row.current).id,
            { token: payer.token, method: 'DELETE', status: 204 });
        await request('/auth/me', { token: second, status: 401 });
        await request('/auth/me', { token: payer.token });

        const previousMfa = process.env.AUTH_REQUIRE_MFA;
        const previousPin = process.env.AUTH_REQUIRE_TRANSACTION_PIN;
        try {
            process.env.AUTH_REQUIRE_MFA = 'true';
            await request('/accounts', { token: payer.token, status: 403 });
            await request('/auth/me', { token: payer.token });
            process.env.AUTH_REQUIRE_MFA = 'false';
            process.env.AUTH_REQUIRE_TRANSACTION_PIN = 'true';
            await request('/transactions/withdrawal', { token: payer.token, method: 'POST',
                key: randomUUID(), body: { account_id: source, amount: '1' }, status: 403 });
        } finally {
            for (const [name, previous] of [['AUTH_REQUIRE_MFA', previousMfa], ['AUTH_REQUIRE_TRANSACTION_PIN', previousPin]]) {
                if (previous === undefined) delete process.env[name];
                else process.env[name] = previous;
            }
        }

        const resetCode = randomBytes(32).toString('hex');
        const resetDigest = createHash('sha256').update(resetCode).digest('hex');
        const review = randomUUID();
        const resetBody = { email: payer.credentials.email, reset_code: resetCode, new_password: randomUUID() };
        await request('/auth/password/reset', { method: 'POST', body: resetBody, status: 401 });
        const startRecovery = () => request('/auth/recovery/requests', { method: 'POST', status: 202,
            body: { email: payer.credentials.email, kind: 'password' } });
        await Promise.all([startRecovery(), startRecovery()]);
        const { rows: cases } = await owner.query(
            "SELECT id FROM public.account_recovery_requests WHERE user_id = $1 AND kind = 'password'", [payer.id]);
        assert.equal(cases.length, 1);
        const recoveryId = cases[0].id;
        const approve = "SELECT public.approve_account_recovery($1,$2,$3,$4) AS approved";
        await assert.rejects(appPool.query(approve, [recoveryId, 'password', review, resetDigest]), { code: '42501' });
        await owner.query('SET ROLE fintrans_password_recovery_operator');
        try {
            await assert.rejects(owner.query('SELECT password_hash FROM public.users LIMIT 1'), { code: '42501' });
            const opposite = await owner.query(approve, [recoveryId, 'authenticator', review, resetDigest]);
            assert.equal(opposite.rows[0].approved, false);
            const approval = await owner.query(approve, [recoveryId, 'password', review, resetDigest]);
            assert.equal(approval.rows[0].approved, true);
            const duplicateApproval = await owner.query(approve, [recoveryId, 'password', randomUUID(), resetDigest]);
            assert.equal(duplicateApproval.rows[0].approved, false);
        } finally {
            await owner.query('RESET ROLE');
        }
        await request('/auth/password/reset', { method: 'POST',
            body: { ...resetBody, email: merchant.credentials.email }, status: 401 });
        await owner.query('UPDATE public.account_recovery_requests SET expires_at = now() WHERE id = $1', [recoveryId]);
        await request('/auth/password/reset', { method: 'POST', body: resetBody, status: 401 });
        await owner.query("UPDATE public.account_recovery_requests SET expires_at = now() + interval '1 minute' WHERE id = $1", [recoveryId]);
        const reset = () => request('/auth/password/reset', { method: 'POST', body: resetBody, status: null });
        assert.deepEqual((await Promise.all([reset(), reset()])).map(result => result.status).sort(), [204, 401]);
        await request('/auth/me', { token: payer.token, status: 401 });
        await request('/auth/login', { method: 'POST', body: payer.credentials, status: 401 });
        await request('/auth/login', { method: 'POST',
            body: { email: resetBody.email, password: resetBody.new_password } });
        const { rows: history } = await owner.query(
            'SELECT action FROM public.audit_logs WHERE resource_id = $1 ORDER BY action', [recoveryId]);
        assert.deepEqual(history.map(row => row.action),
            ['ACCOUNT_RECOVERY_APPROVED', 'ACCOUNT_RECOVERY_REQUESTED', 'PASSWORD_RESET_COMPLETED']);
        const { rowCount: notifications } = await owner.query(
            "SELECT 1 FROM public.notifications WHERE user_id = $1 AND title = 'Account recovery'", [payer.id]);
        assert.equal(notifications, 3);
    } finally {
        if (server) {
            server.close();
            await once(server, 'close');
        }
        if (appPool) await appPool.end();
        await owner.end();
    }
});
