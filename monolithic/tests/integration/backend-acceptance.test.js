import { createSyntheticUser } from '../fixtures/privileged-user.fixture.js';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import bcrypt from 'bcrypt';
import { reconcileExports, sealReconciledExport } from '../../scripts/reconcile-portfolio-close.mjs';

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
    let staffPool;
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
            const user = await createSyntheticUser(database, { ...credentials, full_name:'Synthetic Acceptance Customer' });
            await owner.query(`UPDATE public.customer_regulatory_profiles
                SET residence_country_code = 'GB', nationality_country_code = 'GB', risk_level = 'low',
                    kyc_status = 'verified', aml_status = 'cleared', kyc_verified_at = now() - interval '1 day',
                    kyc_expires_at = now() + interval '30 days', aml_screened_at = now() - interval '1 day'
                WHERE user_id = $1`, [user.id]);
            return { id: user.id, credentials, token: (await request('/auth/login', {
                method: 'POST', body: credentials
            })).token };
        }

        const candidate = { email: `onboarding-${randomUUID()}@example.invalid`, password: randomUUID(),
            full_name: 'Synthetic onboarding fixture' };
        const applicant = await createSyntheticUser(database,candidate);
        await request('/auth/register', { method:'POST', body:candidate, status:403 });
        await request('/auth/onboarding', { status: 401 });
        const { token: applicantToken } = await request('/auth/login', { method: 'POST', body: candidate });
        const submission = { residence: 'GB', nationality: 'FR', preferred_name: 'Élodie',
            simulated_acknowledged: true, kyc_status: 'verified', aml_status: 'cleared' };
        const sendProfile = (body, status) => request('/auth/onboarding',
            { method: 'POST', token: applicantToken, body, status });
        await sendProfile({ ...submission, residence: 'XX' }, 400);
        await sendProfile({ ...submission, simulated_acknowledged: false }, 400);
        const attempts = await Promise.all([sendProfile(submission, null), sendProfile(submission, null)]);
        assert.deepEqual(attempts.map(response => response.status).sort(), [204, 409]);
        assert.deepEqual(await request('/auth/onboarding', { token: applicantToken }), {
            submitted: true, residence_country: 'GB', nationality_country: 'FR',
            kyc_status: 'pending', aml_status: 'pending', pin_configured: false
        });
        assert.equal((await request('/welcome/profile', { token: applicantToken })).preferredName, 'Élodie');
        assert.equal((await owner.query("SELECT public.is_customer_service_eligible($1,'DEPOSIT') AS eligible",
            [applicant.id])).rows[0].eligible, false);
        await assert.rejects(appPool.query('SELECT * FROM public.customer_onboarding_submissions'), { code: '42501' });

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
        const portfolio = customer => request('/dashboard/portfolio?reporting_currency=GBP', { token: customer.token });
        const buyerHeld = await portfolio(payer);
        assert.equal(buyerHeld.protected_total, '7.00');
        assert.equal(Number(buyerHeld.attributable_total), Number(buyerHeld.booked_total) + 7);
        assert.equal(buyerHeld.history_status, 'missing_close');
        const sellerHeld = await portfolio(merchant);
        assert.equal(sellerHeld.pending_merchant_total, '7.00');
        assert.equal(sellerHeld.attributable_total, '0.00');
        const workspace = customer => request('/pay/workspace', { token: customer.token });
        assert.equal((await workspace(payer)).payments.find(row => row.id === payment).participant, 'buyer');
        assert.equal((await workspace(merchant)).payments.find(row => row.id === payment).participant, 'merchant');
        assert.equal((await workspace(agent)).payments.some(row => row.id === payment), false);
        const boundary = (await owner.query("SELECT date_trunc('month',now(),'UTC') AS boundary"))
            .rows[0].boundary.toISOString().replace('.000Z', 'Z');
        const position = booked => ({ currency: 'GBP', booked, restricted: '0', protected: '0', merchant_payable: '0' });
        const ordered = [payer.id, merchant.id].sort();
        const closeFor = customers => reconcileExports({ source: 'test-ledger', boundary, customers },
            { source: 'test-independent', boundary, customers });
        const invalid = closeFor(ordered.map((user_id, index) => ({
            user_id, positions: [position(index ? '3.001' : '3')]
        })));
        await assert.rejects(sealReconciledExport(owner, invalid), /precision/);
        assert.equal((await owner.query('SELECT 1 FROM public.portfolio_closes WHERE user_id=ANY($1::uuid[])',
            [ordered])).rowCount, 0);
        const valid = closeFor([
            { user_id: payer.id, positions: [position('40.00')] },
            { user_id: merchant.id, positions: [position('0.00')] }
        ]);
        const secondOwner = new pg.Client({
            host: '127.0.0.1', port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433), database,
            user: process.env.TEST_ADMIN_DB_USER, password: process.env.TEST_ADMIN_DB_PASSWORD
        });
        await secondOwner.connect();
        try {
            const results = await Promise.all([sealReconciledExport(owner, valid), sealReconciledExport(secondOwner, valid)]);
            assert.deepEqual(results.sort((a, b) => b.sealed - a.sealed), [
                { sealed: 2, previouslySealed: 0 }, { sealed: 0, previouslySealed: 2 }
            ]);
        } finally {
            await secondOwner.end();
        }
        await assert.rejects(sealReconciledExport(owner, closeFor([
            { user_id: payer.id, positions: [position('41')] },
            { user_id: merchant.id, positions: [position('0')] }
        ])), /conflicts/);
        await assert.rejects(owner.query(`
            INSERT INTO public.portfolio_close_positions
                (user_id,boundary,currency,booked,restricted,protected,merchant_payable)
            VALUES($1,date_trunc('month',now(),'UTC'),'USD',0,0,0,0)
        `, [payer.id]), { code: '42501' });
        const change = (await portfolio(payer)).historical_change;
        assert.equal(Number(change.absolute), Number(buyerHeld.attributable_total) - 40);
        assert.equal(change.basis, 'portfolio_balance_change');
        assert.equal((await portfolio(merchant)).historical_change.percentage, null);
        await assert.rejects(appPool.query('SELECT * FROM public.portfolio_closes'), { code: '42501' });
        const { intent: overCardLimit } = await createIntent('link', '4');
        await capture(payer.token, source, randomUUID(), 409, card.id, overCardLimit.id);
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'settle', payout_account_id: payout }, status: 404 });
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'release', decision_reference: 'SIM-DELIVERY' }, status: 404 });
        await request(actions, { token: payer.token, method: 'POST', body: { action: 'release', decision_reference: 'SIM-DELIVERY' } });
        assert.equal((await portfolio(payer)).protected_total, '0.00');
        const released = await portfolio(merchant);
        assert.equal(released.merchant_payable_total, '7.00');
        assert.equal(released.pending_merchant_total, '0.00');
        assert.equal(released.booked_total, '0.00');
        assert.equal(released.attributable_total, '7.00');
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'settle', payout_account_id: payout } });
        const settledPortfolio = await portfolio(merchant);
        assert.equal(settledPortfolio.attributable_total, '7.00');
        assert.equal(settledPortfolio.booked_total, '7.00');
        assert.equal(settledPortfolio.merchant_payable_total, '0.00');
        await request(actions, { token: merchant.token, method: 'POST', body: { action: 'refund' }, status: 409 });
        const { receipt } = await request('/receipts/FT-P-' + payment, { token: payer.token });
        assert.equal(Number(receipt.total_debit), 7);
        await request('/receipts/FT-P-' + payment, { token: agent.token, status: 404 });

        const { intent: refundIntent } = await createIntent('qr', '4');
        const { payment: refundPayment } = await capture(payer.token, source, randomUUID(), 200, null, refundIntent.id);
        await request('/pay/operations/' + refundPayment.id + '/actions', {
            token: merchant.token, method: 'POST', body: { action: 'refund' }
        });
        assert.equal((await portfolio(merchant)).merchant_payable_total, '0.00');
        const refund = await request('/receipts/FT-V-' + refundPayment.id, { token: payer.token });
        assert.equal(refund.receipt.original_receipt, 'FT-P-' + refundPayment.id);
        const balances = await owner.query('SELECT id,balance FROM public.accounts WHERE id IN ($1,$2)', [source, payout]);
        assert.deepEqual(Object.fromEntries(balances.rows.map(row => [row.id, Number(row.balance)])), { [source]: 48, [payout]: 7 });
        await assert.rejects(appPool.query('UPDATE public.pay_postings SET amount = 0'), { code: '42501' });

        const reviewer = await customer();
        const approver = await customer();
        await owner.query("UPDATE public.users SET role='admin' WHERE id IN ($1,$2)", [reviewer.id, approver.id]);
        await owner.query("INSERT INTO public.pay_dispute_authorities VALUES ($1,'reviewer'),($2,'approver')",
            [reviewer.id, approver.id]);
        const { intent: disputedIntent } = await createIntent('protected_purchase', '3');
        const { payment: disputed } = await capture(payer.token, source, randomUUID(), 200, null, disputedIntent.id);
        assert.equal((await workspace(payer)).payments.find(row => row.id === disputed.id).dispute_status, null);
        const disputedActions = '/pay/operations/' + disputed.id + '/actions';
        const dispute = (user, step, status, body) => request('/pay/operations/' + disputed.id + '/dispute/' + step,
            { token: user.token, method: 'POST', status, body });
        const evidence = (token, reference, status) => request('/pay/operations/' + disputed.id + '/shipment-evidence',
            { token, method: 'POST', body: { reference }, status });
        const queue = (actor, status = 200) => request('/pay/disputes/queue', { token: actor.token, status });
        await evidence(payer.token, 'SIM-123', 404);
        await evidence(merchant.token, 'SIM-123', 204);
        await evidence(merchant.token, 'SIM-123', 204);
        await evidence(merchant.token, 'SIM-456', 409);
        await queue(agent, 404);
        await assert.rejects(appPool.query('SELECT * FROM public.pay_shipment_evidence'), { code: '42501' });
        await dispute(agent, 'open', 404);
        await Promise.all([dispute(payer, 'open', 204), dispute(merchant, 'open', 204)]);
        for (const participant of [payer, merchant]) {
            assert.equal((await workspace(participant)).payments.find(row => row.id === disputed.id).dispute_status, 'suspended');
        }
        assert.equal((await workspace(agent)).payments.some(row => row.id === disputed.id), false);
        await request(disputedActions, { token: payer.token, method: 'POST',
            body: { action: 'release', decision_reference: 'SIM-DELIVERY' }, status: 409 });
        await request(disputedActions, { token: merchant.token, method: 'POST', body: { action: 'refund' }, status: 409 });
        assert.equal((await portfolio(payer)).protected_total, '3.00');
        await dispute(merchant, 'review', 404, { outcome: 'release' });
        await dispute(approver, 'approve', 404);
        assert.equal((await queue(reviewer)).cases.find(row => row.operation_id === disputed.id).shipment_reference, 'SIM-123');
        assert.equal((await queue(approver)).cases.some(row => row.operation_id === disputed.id), false);
        await dispute(reviewer, 'review', 204, { outcome: 'refund' });
        assert.equal((await queue(approver)).cases.find(row => row.operation_id === disputed.id).outcome, 'refund');
        await dispute(reviewer, 'approve', 404);
        await Promise.all([dispute(approver, 'approve', 204), dispute(approver, 'approve', 204)]);
        assert.equal((await portfolio(payer)).protected_total, '0.00');
        assert.equal((await workspace(merchant)).payments.find(row => row.id === disputed.id).dispute_status, 'resolved');
        const { rows: [restored] } = await owner.query('SELECT balance FROM public.accounts WHERE id=$1', [source]);
        assert.equal(Number(restored.balance), 48);
        await assert.rejects(appPool.query('SELECT * FROM public.pay_dispute_authorities'), { code: '42501' });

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

        const { intent: settlementIntent } = await createIntent('protected_milestone', '2');
        const { payment: settlement } = await capture(payer.token, source, randomUUID(), 200, null, settlementIntent.id);
        const settlementPath = '/pay/operations/' + settlement.id;
        const settle = status => request(settlementPath + '/actions', { token: merchant.token,
            method: 'POST', body: { action: 'settle', payout_account_id: payout }, status });
        await request(settlementPath + '/actions', { token: payer.token, method: 'POST',
            body: { action: 'release', decision_reference: 'SIM-MILESTONE' } });
        await request(settlementPath + '/dispute/open', { token: payer.token, method: 'POST', status: 204 });
        await settle(409);
        await request(settlementPath + '/dispute/review', { token: reviewer.token, method: 'POST', status: 204,
            body: { outcome: 'release' } });
        await settle(409);
        await request(settlementPath + '/dispute/approve', { token: approver.token, method: 'POST', status: 204 });
        await settle(200);
        const casePath = settlementPath + '/settled-case';
        await request(casePath, { token: agent.token, method: 'POST', status: 404 });
        const snapshotBalances = () => owner.query('SELECT id,balance FROM public.accounts WHERE id IN ($1,$2) ORDER BY id', [source, payout]);
        const beforeCase = (await snapshotBalances()).rows;
        await Promise.all([payer, merchant].map(actor => request(casePath, { token: actor.token, method: 'POST', status: 204 })));
        assert.deepEqual((await snapshotBalances()).rows, beforeCase);
        assert.equal((await owner.query('SELECT 1 FROM public.settled_pay_cases WHERE operation_id=$1', [settlement.id])).rowCount, 1);
        await assert.rejects(appPool.query('SELECT * FROM public.settled_pay_cases'), { code: '42501' });

        const namedPay = process.env.FINTRANS_TEST_NAMED_PAY === 'true';
        let namedReviewer, namedApprover;
        let staffDecision;
        if (namedPay) {
            assert.equal(process.env.NODE_ENV, 'test');
            assert.equal(process.env.DB_HOST, '127.0.0.1');
            ({adminPool:staffPool} = await import('../../src/routes/admin.routes.js'));
            assert.ok(staffPool);
            const { generateTotpEnrollment } = await import('../../src/services/auth-factors.service.js');
            const totp = (secret, offset) => {
                const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
                const bits = [...secret].map(ch => alphabet.indexOf(ch).toString(2).padStart(5,'0')).join('');
                const key = Buffer.from(bits.match(/.{8}/g).map(value => Number.parseInt(value,2)));
                const time = Buffer.alloc(8);
                time.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000) + offset));
                const mac = createHmac('sha1',key).update(time).digest();
                return String((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1_000_000).padStart(6,'0');
            };
            const staffLogin = async (role, capacity) => {
                const id = randomUUID();
                const email = 'named-pay-' + id + '@example.invalid';
                const password = 'Synthetic!D4' + randomUUID();
                const factor = generateTotpEnrollment(id,process.env.STAFF_FACTOR_KEY);
                await owner.query(`INSERT INTO administration.staff(id,email,display_name,role,password_hash,encrypted_totp)
                    VALUES($1,$2,'Synthetic Named Staff',$3,$4,$5)`,
                    [id,email,role,await bcrypt.hash(password,12),factor.encrypted]);
                const actor = capacity && (await owner.query('SELECT administration.assign_pay_staff($1,$2,$3) AS id',
                    [id,capacity,randomUUID()])).rows[0].id;
                const {token} = await request('/admin/session',{method:'POST',status:201,body:{email,password,otp:totp(factor.secret,-1)}});
                return {id,actor,token,fresh:() => request('/admin/session/step-up',{token,method:'POST',
                    body:{otp:totp(factor.secret,0)},status:204})};
            };
            namedReviewer = await staffLogin('dispute','reviewer');
            namedApprover = await staffLogin('approver','approver');
            staffDecision = (operator, operation, workflow, step, status = 200, body = {}) => request(
                '/admin/disputes/' + operation + '/' + workflow + '/' + step,
                {token:operator.token,method:'POST',status,body});
            const unassigned = await staffLogin('dispute');
            await unassigned.fresh();
            await staffDecision(unassigned,settlement.id,'settled','review',403);
            await staffDecision(namedReviewer,settlement.id,'settled','review',403);
            await assert.rejects(appPool.query("SELECT public.process_settled_pay_refund($1,$2,'review')",
                [namedReviewer.actor,settlement.id]),{code:'PD003'});
            await assert.rejects(appPool.query("SELECT public.process_pay_dispute_core($1,$2,'review','refund',NULL)",
                [namedReviewer.actor,settlement.id]),{code:'42501'});
            await assert.rejects(appPool.query("SELECT public.process_pay_dispute($1,$2,'review','refund')",
                [namedReviewer.actor,settlement.id]),{code:'PD003'});
            assert.deepEqual((await appPool.query('SELECT * FROM public.read_auth_identity($1,NULL)',
                [namedReviewer.actor])).rows,[]);
            await assert.rejects(owner.query(
                "INSERT INTO public.auth_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '10 minutes')",
                [randomUUID(),namedReviewer.actor]),{code:'42501'});
            await namedReviewer.fresh();
            await namedApprover.fresh();
            await owner.query('INSERT INTO administration.staff_customer_conflicts VALUES($1,$2)',[namedReviewer.id,merchant.id]);
            try { await staffDecision(namedReviewer,settlement.id,'settled','review',403); }
            finally {
                await owner.query('DELETE FROM administration.staff_customer_conflicts WHERE staff_id=$1 AND customer_id=$2',
                    [namedReviewer.id,merchant.id]);
            }

            const compliance = await staffLogin('compliance');
            const operations = await staffLogin('operations');
            await compliance.fresh();
            await operations.fresh();
            const recommendation = {target:applicant.id,answer:'reject',evidence:randomUUID()};
            const onboarding = await request('/admin/reviews/onboarding',{token:compliance.token,method:'POST',body:recommendation});
            await request('/admin/reviews/onboarding/'+onboarding.id+'/decision',
                {token:compliance.token,method:'POST',body:{answer:'accept'},status:403});
            const approveOnboarding = () => request('/admin/reviews/onboarding/'+onboarding.id+'/decision',
                {token:namedApprover.token,method:'POST',body:{answer:'accept'}});
            assert.deepEqual(await Promise.all([approveOnboarding(),approveOnboarding()]),[onboarding,onboarding]);
            assert.equal((await request('/auth/onboarding',{token:applicantToken})).kyc_status,'pending');
            assert.equal((await owner.query("SELECT public.is_customer_service_eligible($1,'ACCOUNT_OPENING') AS allowed",
                [applicant.id])).rows[0].allowed,false);
            const reversal = await request('/admin/reviews/reversal',{token:operations.token,method:'POST',
                body:{target:withdrawal.id,answer:'investigate',evidence:randomUUID()}});
            await request('/admin/reviews/reversal/'+reversal.id+'/decision',
                {token:namedApprover.token,method:'POST',body:{answer:'accept'}});
            assert.equal((await owner.query("SELECT status FROM public.transactions WHERE id=$1",[withdrawal.id])).rows[0].status,'completed');
        }

        const settledRefund = (actor, step, status = 200) => {
            if (namedPay && step !== 'authorise') {
                const operator = actor === reviewer ? namedReviewer : namedApprover;
                return staffDecision(operator,settlement.id,'settled',step,actor === reviewer && step === 'approve' ? 403 : status);
            }
            return request(settlementPath + '/settled-refund/' + step,{ token: actor.token, method: 'POST', status });
        };
        await settledRefund(payer, 'authorise', 404);
        await settledRefund(merchant, 'authorise');
        await settledRefund(approver, 'approve', 404);
        await settledRefund(reviewer, 'review');
        await settledRefund(reviewer, 'approve', 404);
        const merchantCash = (await snapshotBalances()).rows.find(row => row.id === payout).balance;
        await request('/transactions/withdrawal', { token: merchant.token, method: 'POST', key: randomUUID(),
            body: { account_id: payout, amount: merchantCash }, status: 201 });
        const unfunded = (await snapshotBalances()).rows;
        assert.equal((await settledRefund(approver, 'approve')).status, 'outstanding');
        assert.deepEqual((await snapshotBalances()).rows, unfunded);
        await request('/receipts/FT-W-' + settlement.id, { token: payer.token, status: 404 });
        await request('/transactions/deposit', { token: merchant.token, method: 'POST', key: randomUUID(),
            body: { account_id: payout, amount: '2' }, status: 201 });
        await owner.query('UPDATE public.accounts SET outgoing_restriction_count=1 WHERE id=$1', [payout]);
        try {
            await settledRefund(approver, 'approve', 404);
        } finally {
            await owner.query('UPDATE public.accounts SET outgoing_restriction_count=0 WHERE id=$1', [payout]);
        }
        const postResults = await Promise.all([settledRefund(approver, 'approve'), settledRefund(approver, 'approve')]);
        assert.deepEqual(postResults, [{ status: 'refunded' }, { status: 'refunded' }]);
        const postReceipt = await request('/receipts/FT-W-' + settlement.id, { token: payer.token });
        assert.equal(Number(postReceipt.receipt.principal), 2);
        assert.equal(Number(postReceipt.receipt.destination_credit), 2);
        assert.equal(Number((await snapshotBalances()).rows.find(row => row.id === payout).balance), 0);

        const { intent: splitIntent } = await createIntent('protected_purchase', '5');
        const { payment: split } = await capture(payer.token, source, randomUUID(), 200, null, splitIntent.id);
        const splitPath = '/pay/operations/' + split.id;
        const splitStep = (actor, step, status, body) => {
            if (namedPay && step !== 'open') {
                const operator = actor === reviewer ? namedReviewer : namedApprover;
                return staffDecision(operator,split.id,'protected',step,
                    status === 204 ? 200 : actor === reviewer && step === 'approve' ? 403 : status,body);
            }
            return request(splitPath + '/dispute/' + step,{ token: actor.token, method: 'POST', status, body });
        };
        await splitStep(payer, 'open', 204);
        await splitStep(reviewer, 'review', 400, { outcome: 'split', refund_amount: '5' });
        await splitStep(reviewer, 'review', 400, { outcome: 'split', refund_amount: '1.251' });
        await splitStep(reviewer, 'review', 204, { outcome: 'split', refund_amount: '1.25' });
        await splitStep(reviewer, 'approve', 404);

        const { rows: [restriction] } = await owner.query("INSERT INTO public.account_restrictions(account_id,kind) VALUES($1,'regulatory') RETURNING id", [source]);
        try {
            await splitStep(approver, 'approve', 404);
            assert.equal((await owner.query("SELECT stage FROM public.pay_postings WHERE operation_id=$1", [split.id])).rowCount, 1);
            assert.equal((await owner.query("SELECT 1 FROM public.pay_dispute_approvals WHERE operation_id=$1", [split.id])).rowCount, 0);
        } finally {
            await owner.query('UPDATE public.account_restrictions SET lifted_at=clock_timestamp() WHERE id=$1', [restriction.id]);
        }
        await Promise.all([splitStep(approver, 'approve', 204), splitStep(approver, 'approve', 204)]);
        const splitReceipt = await request('/receipts/FT-V-' + split.id, { token: payer.token });
        assert.equal(Number(splitReceipt.receipt.destination_credit), 1.25);
        if (namedPay) {
            const {rows} = await owner.query(`SELECT actor,event FROM administration.audit
                WHERE resource IN ($1,$2) AND event IN ('protected_pay_review','protected_pay_approval',
                    'settled_refund_review','settled_refund_outstanding','settled_refund_posted') ORDER BY event`,
                [split.id,settlement.id]);
            assert.deepEqual(rows, [
                {actor:namedApprover.id,event:'protected_pay_approval'},
                {actor:namedReviewer.id,event:'protected_pay_review'},
                {actor:namedApprover.id,event:'settled_refund_outstanding'},
                {actor:namedApprover.id,event:'settled_refund_posted'},
                {actor:namedReviewer.id,event:'settled_refund_review'}
            ]);
            const detail = await request('/admin/disputes/'+split.id,{token:namedReviewer.token});
            assert.equal(detail.record.protected_status,'approved');
            await request('/admin/disputes/'+split.id,{token:payer.token,status:401});
        }

        assert.equal((await portfolio(merchant)).merchant_payable_total, '3.75');
        await request(splitPath + '/actions', { token: merchant.token, method: 'POST',
            body: { action: 'refund' }, status: 409 });
        await request(splitPath + '/actions', { token: merchant.token, method: 'POST',
            body: { action: 'settle', payout_account_id: payout } });
        assert.equal(Number((await snapshotBalances()).rows.find(row => row.id === payout).balance), 3.75);

        const { intent: releasedIntent } = await createIntent('protected_milestone', '2');
        const { payment: preReleased } = await capture(payer.token, source, randomUUID(), 200, null, releasedIntent.id);
        const releasedPath = '/pay/operations/' + preReleased.id;
        await request(releasedPath + '/actions', { token: payer.token, method: 'POST',
            body: { action: 'release', decision_reference: 'SIM-PREVIOUS-RELEASE' } });
        await request(releasedPath + '/dispute/open', { token: merchant.token, method: 'POST', status: 204 });
        await request(releasedPath + '/dispute/review', { token: reviewer.token, method: 'POST', status: 204,
            body: { outcome: 'split', refund_amount: '0.50' } });
        await request(releasedPath + '/dispute/approve', { token: approver.token, method: 'POST', status: 204 });
        assert.equal((await portfolio(merchant)).merchant_payable_total, '1.50');
        const releasedStages = (await owner.query('SELECT stage,amount FROM public.pay_postings WHERE operation_id=$1 ORDER BY stage',
            [preReleased.id])).rows;
        assert.deepEqual(releasedStages.map(row => [row.stage, Number(row.amount)]),
            [['capture', 2], ['release', 2], ['split_refund', 0.5]]);

        const { intent: raceIntent } = await createIntent('protected_milestone', '1');
        const { payment: race } = await capture(payer.token, source, randomUUID(), 200, null, raceIntent.id);
        const racePath = '/pay/operations/' + race.id;
        await request(racePath + '/actions', { token: payer.token, method: 'POST',
            body: { action: 'release', decision_reference: 'SIM-RACE' } });
        const [opened, paid] = await Promise.all([
            request(racePath + '/dispute/open', { token: payer.token, method: 'POST', status: null }),
            request(racePath + '/actions', { token: merchant.token, method: 'POST', status: null,
                body: { action: 'settle', payout_account_id: payout } })
        ]);
        assert.ok((opened.status === 204 && paid.status === 409) || (opened.status === 409 && paid.status === 200));
        const { rows: [raceState] } = await owner.query(`
            SELECT EXISTS(SELECT 1 FROM public.pay_disputes WHERE operation_id=$1) AS disputed,
                EXISTS(SELECT 1 FROM public.pay_postings WHERE operation_id=$1 AND stage='settle') AS settled
        `, [race.id]);
        assert.deepEqual(raceState, { disputed: opened.status === 204, settled: paid.status === 200 });

        const blocker = new pg.Client(owner.connectionParameters);
        await blocker.connect();
        try {
            const { rows: [{ pid: blockerPid }] } = await blocker.query('SELECT pg_backend_pid() AS pid');
            async function waitForQueuedAccountCalls(expected) {
                for (let i = 0; i < 150; i++) {
                    const { rows: [{ queued }] } = await owner.query(`
                        WITH RECURSIVE waiting(pid) AS (
                            SELECT $1::integer
                            UNION
                            SELECT a.pid FROM pg_stat_activity a
                            JOIN waiting w ON w.pid=ANY(pg_blocking_pids(a.pid))
                            WHERE a.datname=current_database() AND a.usename=ANY($2::text[])
                        ) SELECT count(*)::integer-1 AS queued FROM waiting
                    `, [blockerPid, namedPay ? ['fintrans_app',process.env.STAFF_DB_USER] : ['fintrans_app']]);
                    if (queued >= expected) return;
                    await delay(20);
                }
                assert.fail('Both financial paths must queue on the same account lock');
            }

            for (const refundFirst of [true, false]) {
                const racePayout = await account(merchant);
                const { intent } = await createIntent('protected_milestone', '2');
                const { payment } = await capture(payer.token, source, randomUUID(), 200, null, intent.id);
                const path = '/pay/operations/' + payment.id;
                await request(path + '/actions', { token: payer.token, method: 'POST',
                    body: { action: 'release', decision_reference: 'SIM-REFUND-DEBIT-RACE' } });
                await request(path + '/actions', { token: merchant.token, method: 'POST',
                    body: { action: 'settle', payout_account_id: racePayout } });
                await request(path + '/settled-case', { token: payer.token, method: 'POST', status: 204 });
                const refund = (actor, step, status = 200) => namedPay && step !== 'authorise'
                    ? staffDecision(actor === reviewer ? namedReviewer : namedApprover,payment.id,'settled',step,status)
                    : request(path + '/settled-refund/' + step,{ token: actor.token, method: 'POST', status });
                await refund(merchant, 'authorise');
                await refund(reviewer, 'review');
                const withdrawalKey = randomUUID();
                const debit = () => request('/transactions/withdrawal', {
                    token: merchant.token, method: 'POST', key: withdrawalKey, status: null,
                    body: { account_id: racePayout, amount: '2' }
                });
                const approve = () => refund(approver, 'approve', null);
                const balances = async () => Object.fromEntries((await owner.query(
                    'SELECT id,balance FROM public.accounts WHERE id IN ($1,$2)', [source, racePayout]
                )).rows.map(row => [row.id, Number(row.balance)]));

                // A real restriction must block both routes before the race.
                await owner.query("SELECT public.operate_account_restriction($1,'regulatory','impose',NULL)", [racePayout]);
                const restricted = await balances();
                assert.equal((await approve()).status, 404);
                assert.equal((await debit()).status, 409);
                assert.deepEqual(await balances(), restricted);
                // Isolated fixture cleanup. Operator review is exercised in the security acceptance suite.
                const { rows: [restriction] } = await owner.query(
                    "SELECT id FROM public.account_restrictions WHERE account_id=$1 AND kind='regulatory' AND lifted_at IS NULL", [racePayout]);
                await owner.query('UPDATE public.account_restrictions SET lifted_at=clock_timestamp() WHERE id=$1', [restriction.id]);
                await owner.query("SELECT public.record_account_restriction_change($1,$2,'regulatory','TEST_FIXTURE_RESTRICTION_CLEARED')",
                    [merchant.id, racePayout]);

                const before = await balances();
                assert.equal(before[racePayout], 2);
                await blocker.query('BEGIN');
                const calls = [];
                try {
                    await blocker.query('SELECT id FROM public.accounts WHERE id=$1 FOR UPDATE', [racePayout]);
                    calls.push((refundFirst ? approve : debit)());
                    await waitForQueuedAccountCalls(1);
                    calls.push((refundFirst ? debit : approve)());
                    await waitForQueuedAccountCalls(2);
                } finally {
                    await blocker.query('ROLLBACK');
                    await Promise.allSettled(calls);
                }
                const ordered = await Promise.all(calls);
                const [refundResult, debitResult] = refundFirst ? ordered : ordered.toReversed();
                assert.equal(refundResult.status, 200);
                assert.equal(refundResult.payload.status, refundFirst ? 'refunded' : 'outstanding');
                assert.equal(debitResult.status, refundFirst ? 409 : 201);
                assert.deepEqual(await balances(), { [source]: before[source] + (refundFirst ? 2 : 0), [racePayout]: 0 });
                assert.equal((await approve()).payload.status, refundResult.payload.status);
                const replay = await debit();
                assert.equal(replay.status, refundFirst ? 409 : 200);
                if (!refundFirst) assert.equal(replay.payload.transaction.id, debitResult.payload.transaction.id);
                assert.equal((await owner.query(
                    "SELECT 1 FROM public.pay_postings WHERE operation_id=$1 AND stage='settled_refund'", [payment.id]
                )).rowCount, refundFirst ? 1 : 0);
                assert.equal((await owner.query(
                    "SELECT 1 FROM public.transactions WHERE source_account_id=$1 AND transaction_type='withdrawal'", [racePayout]
                )).rowCount, refundFirst ? 0 : 1);
                assert.equal((await request('/receipts/FT-W-' + payment.id, { token: payer.token, status: null })).status,
                    refundFirst ? 200 : 404);
                console.log(`Merchant refund versus Banking debit verified with ${refundFirst ? 'refund' : 'debit'} first`);
            }
        } finally {
            await blocker.end();
        }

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
        const newPassword = 'N!'+randomUUID();
        const resetBody = { email: payer.credentials.email, reset_code: resetCode,
            new_password: newPassword, confirm_password: newPassword };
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
        if (staffPool) await staffPool.end();
        if (appPool) await appPool.end();
        await owner.end();
    }
});
