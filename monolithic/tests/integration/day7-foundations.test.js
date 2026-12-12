import { createSyntheticUser } from '../fixtures/privileged-user.fixture.js';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import pg from 'pg';

test('owned receipts, remittance quotation and session controls', {
    skip: process.env.FINTRANS_TEST_DAY78 !== 'true' && 'Requires isolated Day 7 and Day 8 fixtures'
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
        const { rows: [identity] } = await owner.query(
            `SELECT current_database() AS database, current_user = pg_get_userbyid(relowner) AS owner
             FROM pg_class WHERE oid = 'public.remittance_corridors'::regclass`
        );
        assert.deepEqual(identity, { database, owner: true });

        ({ default: application } = await import('../../src/config/database.js'));
        const { rows: [appIdentity] } = await application.query(
            'SELECT current_database() AS database, current_user AS role'
        );
        assert.deepEqual(appIdentity, { database, role: 'fintrans_app' });

        const { default: app } = await import('../../src/app.js');
        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const base = `http://127.0.0.1:${server.address().port}/api`;
        const request = async (path, { token, body, method = 'GET', key, status = 200, headers = {} } = {}) => {
            const response = await fetch(base + path, {
                method, headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: 'Bearer ' + token } : {}),
                    ...(key ? { 'Idempotency-Key': key } : {}), ...headers
                },
                body: body === undefined ? undefined : JSON.stringify(body)
            });
            if (response.headers.get('content-type')?.startsWith('application/pdf')) {
                assert.equal(response.status, status);
                assert.equal(response.headers.get('cache-control'), 'private, no-store');
                return Buffer.from(await response.arrayBuffer()).toString();
            }
            const data = response.status === 204 ? null : await response.json();
            if (status === null) return { status: response.status, data };
            assert.equal(response.status, status, path);
            return data;
        };
        const register = async () => {
            const credentials = { email: `day7-${randomUUID()}@example.invalid`, password: randomUUID() };
            const user = await createSyntheticUser(process.env.DB_NAME, {
                ...credentials, full_name:'Synthetic Day 7 Customer'
            });
            return { id:user.id, credentials };
        };
        const login = async customer => (await request('/auth/login', {
            method: 'POST', body: customer.credentials
        })).token;
        const sender = await register();
        const other = await register();

        await owner.query(`
            UPDATE public.customer_regulatory_profiles
            SET residence_country_code = 'GB', nationality_country_code = 'GB',
                risk_level = 'low', kyc_status = 'verified', aml_status = 'cleared',
                kyc_verified_at = now() - interval '1 day', kyc_expires_at = now() + interval '30 days',
                aml_screened_at = now() - interval '1 day'
            WHERE user_id = $1
        `, [sender.id]);
        await owner.query(`
            UPDATE public.regulatory_profiles SET status = 'permitted', effective_from = now() - interval '1 day'
            WHERE country_code IN ('GB','JP');
            UPDATE public.financial_services SET is_active = TRUE WHERE code = 'INTERNATIONAL_TRANSFER';
            INSERT INTO public.service_eligibility (country_code,service_code,is_allowed,policy_reference,effective_from)
            VALUES ('GB','INTERNATIONAL_TRANSFER',TRUE,'SIM-DAY7',now()-interval '1 day'),
                   ('JP','INTERNATIONAL_TRANSFER',TRUE,'SIM-DAY7',now()-interval '1 day')
            ON CONFLICT (country_code,service_code) DO NOTHING;
        `);
        await owner.query(`
            INSERT INTO public.transaction_limit_policies (
                country_code,service_code,currency,risk_level,single_transaction_limit,daily_limit,
                monthly_limit,policy_reference,is_active,effective_from
            )
            SELECT 'GB','INTERNATIONAL_TRANSFER','GBP','low',100,200,300,'SIM-DAY7',TRUE,now()-interval '1 day'
            WHERE NOT EXISTS (
                SELECT 1 FROM public.transaction_limit_policies WHERE service_code = 'INTERNATIONAL_TRANSFER' AND currency = 'GBP'
            )
        `);
        const { rows: [corridor] } = await owner.query(`
            INSERT INTO public.remittance_corridors (
                source_country,destination_country,source_currency,destination_currency,channel,
                fee,delivery_minutes,policy_reference,is_active
            ) VALUES ('GB','JP','GBP','JPY','bank',0.50,10,'SIM-DAY7',TRUE)
            ON CONFLICT (source_country,destination_country,source_currency,destination_currency,channel)
            DO UPDATE SET is_active = TRUE RETURNING id
        `);
        const { rows: [admin] } = await owner.query(`
            INSERT INTO public.users (full_name,email,password_hash,role)
            VALUES ('Synthetic Day 7 Administrator',$1,'synthetic-unusable-password-hash','admin') RETURNING id
        `, [`day7-admin-${randomUUID()}@example.invalid`]);
        const { rows: [pair] } = await owner.query(
            "SELECT id FROM public.configure_fx_pair($1,'GBP','JPY',TRUE)", [admin.id]
        );
        await owner.query(
            "SELECT public.publish_fx_rate($1,$2,2.5,0.25,'SIM-DAY7',now()+interval '2 minutes')", [admin.id, pair.id]
        );

        const token = await login(sender);
        const otherToken = await login(other);
        await request('/auth/me', { token });
        const mocked = jwt.sign({ sub: sender.id, role: 'admin' }, process.env.JWT_SECRET, {
            algorithm: 'HS256', issuer: 'fintrans', audience: 'fintrans-api', expiresIn: '5m', jwtid: randomUUID()
        });
        await request('/auth/me', { token: mocked, status: 401 });
        const { account } = await request('/accounts', {
            token, method: 'POST', body: { account_type: 'current', currency: 'GBP' }, status: 201
        });
        const { transaction } = await request('/transactions/deposit', {
            token, method: 'POST', body: { account_id: account.id, amount: '60' }, key: randomUUID(), status: 201
        });
        const path = `/receipts/FT-B-${transaction.id}`;
        const { receipt } = await request(path, { token });
        assert.equal(Number(receipt.principal), 60);
        assert.match(receipt.destination_account, /^\*{4}\d{4}$/);
        assert.equal(receipt.simulated, true);
        assert.match(await request(path + '?format=pdf', { token }), /^%PDF-1\.4/);
        await request(path, { token: otherToken, status: 404 });
        await request(`/receipts/FT-B-${randomUUID()}`, { token, status: 404 });

        const { rows: [pending] } = await owner.query(`
            INSERT INTO public.transactions (reference, destination_account_id, transaction_type, amount, currency, status, idempotency_key)
            VALUES ($1,$2,'deposit',1,'GBP','pending',$3) RETURNING id
        `, ['SIM-PENDING-' + randomUUID(), account.id, randomUUID()]);
        await request(`/receipts/FT-B-${pending.id}`, { token, status: 404 });

        const adminToken = jwt.sign({ sub: admin.id }, process.env.JWT_SECRET, {
            algorithm: 'HS256', issuer: 'fintrans', audience: 'fintrans-api', expiresIn: '5m'
        });
        const { account: yen } = await request('/accounts', {
            token, method: 'POST', body: { account_type: 'current', currency: 'JPY' }, status: 201
        });
        await request('/fx/treasury/funding', { token: adminToken, method: 'POST',
            body: { currency: 'JPY', amount: '100' }, key: randomUUID() });
        const { quote: fxQuote } = await request('/fx/quotes', { token, method: 'POST',
            body: { pair_id: pair.id, principal: '5' }, key: randomUUID() });
        const { operation } = await request('/fx/conversions', { token, method: 'POST',
            body: { quote_id: fxQuote.id, source_account_id: account.id, destination_account_id: yen.id },
            key: randomUUID() });
        const fxReceipt = await request('/receipts/FT-X-' + operation.id, { token });
        assert.equal(fxReceipt.receipt.destination_credit, '12');
        assert.equal(fxReceipt.receipt.fee, '0.25');
        const operator = (accountId, kind, action, review = null) => owner.query(
            'SELECT public.operate_account_restriction($1,$2,$3,$4) AS id', [accountId, kind, action, review]);
        await operator(yen.id, 'administrative', 'impose');
        const deniedReversal = await request(`/fx/conversions/${operation.id}/reversals`, {
            token: adminToken, method: 'POST', body: { reason: 'Synthetic frozen reversal' },
            key: randomUUID(), status: 409
        });
        assert.equal(deniedReversal.message, 'Outgoing funds restricted');
        await operator(yen.id, 'administrative', 'lift');
        const { operation: reverse } = await request(`/fx/conversions/${operation.id}/reversals`, {
            token: adminToken, method: 'POST', body: { reason: 'Synthetic receipt verification' }, key: randomUUID()
        });
        const refund = await request('/receipts/FT-X-' + reverse.id, { token });
        assert.equal(refund.receipt.original_receipt, fxReceipt.receipt.reference);
        assert.equal(refund.receipt.total_debit, fxReceipt.receipt.total_debit);


        const draft = { display_name: 'Synthetic Receiver', destination_country: 'JP',
            destination_currency: 'JPY', channel: 'bank', simulator_reference: 'SIM-TEST0001' };
        await request('/remittance/beneficiaries', {
            token, method: 'POST', body: { ...draft, simulator_reference: 'real-account' }, status: 400
        });
        const { beneficiary } = await request('/remittance/beneficiaries', {
            token, method: 'POST', body: draft, status: 201
        });
        const { corridors } = await request('/remittance/corridors', { token });
        assert.ok(corridors.some(row => row.id === corridor.id));
        assert.deepEqual((await request('/remittance/corridors', { token: otherToken })).corridors, []);
        const input = { corridor_id: corridor.id, beneficiary_id: beneficiary.id, principal: '1.00' };
        const key = randomUUID();
        const quotations = await Promise.all([
            request('/remittance/quotes', { token, method: 'POST', body: input, key }),
            request('/remittance/quotes', { token, method: 'POST', body: input, key })
        ]);
        assert.deepEqual(quotations[0], quotations[1]);
        const { quote } = quotations[0];
        assert.equal(quote.destination_credit, '2');
        assert.equal(quote.total_debit, '1.75');
        await request('/remittance/quotes', { token, method: 'POST', body: { ...input, principal: '2' }, key, status: 409 });
        await request('/remittance/quotes', { token, method: 'POST', body: { ...input, principal: '100' }, key: randomUUID(), status: 409 });
        await request('/remittance/quotes', { token, method: 'POST', body: { ...input, corridor_id: randomUUID() }, key: randomUUID(), status: 404 });
        await request('/remittance/quotes/' + quote.id, { token: otherToken, status: 404 });
        const transferPath = '/remittance/transfers';
        const initiate = (quote, key = randomUUID()) => request(transferPath, {
            token, method: 'POST', body: { quote_id: quote.id, source_account_id: account.id }, key
        });
        const previousReserve = Number((await owner.query(
            "SELECT available FROM public.remittance_payout_reserves WHERE currency = 'JPY'"
        )).rows[0].available);
        // Keep the liquidity-denial scenario independent of repeat runs that prefund JPY.
        await owner.query(`
            UPDATE public.regulatory_profiles SET status='permitted', effective_from=now()-interval '1 day'
            WHERE country_code='CH';
            INSERT INTO public.service_eligibility(country_code,service_code,is_allowed,policy_reference,effective_from)
            VALUES ('CH','INTERNATIONAL_TRANSFER',TRUE,'SIM-ENTRY',now()-interval '1 day')
            ON CONFLICT (country_code,service_code) DO NOTHING;
        `);
        const { rows: [unfundedCorridor] } = await owner.query(`
            INSERT INTO public.remittance_corridors (
                source_country,destination_country,source_currency,destination_currency,channel,fee,delivery_minutes,policy_reference,is_active
            ) VALUES ('GB','CH','GBP','CHF','bank',0.50,10,'SIM-ENTRY',TRUE)
            ON CONFLICT (source_country,destination_country,source_currency,destination_currency,channel)
            DO UPDATE SET is_active=TRUE RETURNING id
        `);
        const { rows: [unfundedPair] } = await owner.query(
            "SELECT id FROM public.configure_fx_pair($1,'GBP','CHF',TRUE)", [admin.id]);
        await owner.query(
            "SELECT public.publish_fx_rate($1,$2,1.25,0.25,'SIM-ENTRY',now()+interval '4 minutes')",
            [admin.id, unfundedPair.id]);
        const { beneficiary: unfundedBeneficiary } = await request('/remittance/beneficiaries', {
            token, method: 'POST', status: 201,
            body: { ...draft, destination_country: 'CH', destination_currency: 'CHF' }
        });
        const { quote: unfundedQuote } = await request('/remittance/quotes', {
            token, method: 'POST', key: randomUUID(),
            body: { corridor_id: unfundedCorridor.id, beneficiary_id: unfundedBeneficiary.id, principal: '35' }
        });
        const reserveDenial = await request(transferPath, { token, method: 'POST',
            body: { quote_id: unfundedQuote.id, source_account_id: account.id }, key: randomUUID(), status: 409 });
        assert.equal(reserveDenial.message, 'Insufficient payout liquidity');
        const treasuryKey = randomUUID();
        const prefund = () => request('/remittance/treasury/funding', {
            token: adminToken, method: 'POST', body: { currency: 'JPY', amount: '10' }, key: treasuryKey
        });
        assert.deepEqual(await prefund(), await prefund());
        const transferKey = randomUUID();
        const { transfer } = await initiate(quote, transferKey);
        assert.equal((await initiate(quote, transferKey)).transfer.id, transfer.id);
        await request(transferPath, { token, method: 'POST',
            body: { quote_id: quote.id, source_account_id: account.id }, key: randomUUID(), status: 409 });
        await request(transferPath + '/' + transfer.id, { token: otherToken, status: 404 });
        await request('/receipts/FT-R-' + transfer.id, { token, status: 404 });

        const payoutEvent = async (t, outcome, method = 'bank') => {
            const body = { event_id: randomUUID(), intent_id: t.id, amount: '2', currency: 'JPY', outcome };
            const timestamp = String(Math.floor(Date.now() / 1000));
            const signingKey = method === 'bank' ? process.env.REMITTANCE_SIM_BANK_KEY : process.env.REMITTANCE_SIM_MOBILE_KEY;
            const signature = createHmac('sha256', signingKey)
                .update(JSON.stringify([timestamp,'remittance',method,body.event_id,body.intent_id,body.amount,body.currency,outcome]))
                .digest('hex');
            const headers = { 'X-Connect-Timestamp': timestamp, 'X-Connect-Signature': signature };
            const path = '/connect/simulator/remittance/' + method + '/events';
            await request(path, { method: 'POST', body, headers: { ...headers, 'X-Connect-Signature': '0'.repeat(64) }, status: 401 });
            await request(path, { method: 'POST', body, headers, status: 204 });
            await request(path, { method: 'POST', body, headers, status: 204 });
        };

        await payoutEvent(transfer, 'confirmed');
        assert.equal((await request(transferPath + '/' + transfer.id, { token })).transfer.status, 'paid');
        assert.equal((await request('/receipts/FT-R-' + transfer.id, { token })).receipt.destination_credit, '2');
        const refundQuote = (await request('/remittance/quotes', { token, method: 'POST', body: input, key: randomUUID() })).quote;
        const refunded = (await initiate(refundQuote)).transfer;
        await operator(account.id, 'administrative', 'impose');
        await payoutEvent(refunded, 'failed');
        await operator(account.id, 'administrative', 'lift');
        assert.equal((await request(transferPath + '/' + refunded.id, { token })).transfer.status, 'failed_refunded');
        await request('/receipts/FT-R-' + refunded.id, { token, status: 404 });
        const refundReceipt = await request('/receipts/FT-U-' + refunded.id, { token });
        assert.equal(refundReceipt.receipt.total_debit, '1.75');

        await request('/remittance/beneficiaries/' + beneficiary.id, { token: otherToken, method: 'DELETE', status: 404 });
        await request('/remittance/beneficiaries/' + beneficiary.id, { token, method: 'DELETE', status: 204 });
        await request('/remittance/quotes', { token, method: 'POST', body: input, key: randomUUID(), status: 404 });
        await assert.rejects(application.query('UPDATE public.remittance_corridors SET is_active = true WHERE false'), { code: '42501' });
        await assert.rejects(application.query('UPDATE public.auth_sessions SET revoked_at = NULL WHERE false'), { code: '42501' });

        await owner.query(`
            INSERT INTO public.connect_funding_methods (country, currency, method, is_active)
            VALUES ('GB','GBP','domestic_bank',TRUE),('GB','GBP','fintrans_banking',TRUE),
                   ('GB','GBP','apple_pay',TRUE),('GB','GBP','google_pay',TRUE)
            ON CONFLICT (country,currency,method) DO UPDATE SET is_active = TRUE
        `);
        const { account: source } = await request('/accounts', {
            token, method: 'POST', body: { account_type: 'current', currency: 'GBP' }, status: 201
        });
        const otherIntents = new Map();
        for (const method of ['fintrans_banking', 'apple_pay', 'google_pay']) {
            const body = { account_id: account.id, method, amount: '10' };
            if (method === 'fintrans_banking') body.source_account_id = source.id;
            const result = await request('/connect/funding-intents', {
                token, method: 'POST', body, key: randomUUID()
            });
            assert.equal(result.intent.method, method);
            otherIntents.set(method, result.intent.id);
        }
        const bankInput = { account_id: account.id, method: 'domestic_bank', amount: '10' };
        const bankKey = randomUUID();
        const { intent } = await request('/connect/funding-intents', {
            token, method: 'POST', body: bankInput, key: bankKey
        });
        assert.equal((await request('/connect/funding-intents', {
            token, method: 'POST', body: bankInput, key: bankKey
        })).intent.id, intent.id);
        await request('/connect/funding-intents/' + intent.id, { token: otherToken, status: 404 });

        const event = { event_id: randomUUID(), intent_id: intent.id, amount: '10',
            currency: 'GBP', outcome: 'confirmed' };
        const timestamp = String(Math.floor(Date.now() / 1000));
        const sign = payload => createHmac('sha256', process.env.CONNECT_SIM_BANK_KEY)
            .update(JSON.stringify([timestamp, 'domestic_bank', payload.event_id, payload.intent_id,
                payload.amount, payload.currency, payload.outcome])).digest('hex');
        const headers = { 'X-Connect-Timestamp': timestamp, 'X-Connect-Signature': sign(event) };
        const hook = '/connect/simulator/domestic_bank/events';
        await request(hook, { method: 'POST', body: event, headers: { ...headers, 'X-Connect-Signature': '0'.repeat(64) }, status: 401 });
        await request(hook, { method: 'POST', body: { ...event, amount: '100' }, headers, status: 401 });
        await request(hook, { method: 'POST', body: event, headers, status: 204 });
        await request(hook, { method: 'POST', body: event, headers, status: 204 });
        const conflicting = { ...event, outcome: 'failed' };
        await request(hook, { method: 'POST', body: conflicting,
            headers: { ...headers, 'X-Connect-Signature': sign(conflicting) }, status: 409 });
        const settled = (await request('/connect/funding-intents/' + intent.id, { token })).intent;
        assert.equal(settled.status, 'settled');
        assert.equal(Number((await request('/receipts/FT-B-' + settled.transaction_id, { token })).receipt.principal), 10);
        assert.equal((await owner.query('SELECT balance FROM public.accounts WHERE id = $1', [account.id])).rows[0].balance, '68.25');
        await request('/transactions/deposit', {
            token, method: 'POST', body: { account_id: source.id, amount: '20' }, key: randomUUID(), status: 201
        });
        const banking = (await request('/connect/funding-intents', {
            token, method: 'POST', body: { ...bankInput, method: 'fintrans_banking', source_account_id: source.id },
            key: randomUUID()
        })).intent;
        const execute = () => request('/connect/funding-intents/' + banking.id + '/execute', { token, method: 'POST' });
        await operator(source.id, 'regulatory', 'impose');
        const frozenFunding = await request('/connect/funding-intents/' + banking.id + '/execute', {
            token, method: 'POST', status: 409
        });
        assert.equal(frozenFunding.message, 'Outgoing funds restricted');
        const pendingFunding = (await request('/connect/funding-intents/' + banking.id, { token })).intent;
        assert.equal(pendingFunding.status, 'awaiting_confirmation');
        const fundingReview = randomUUID();
        await operator(source.id, 'regulatory', 'request_review', fundingReview);
        await owner.query('SET SESSION AUTHORIZATION fintrans_restriction_reviewer');
        try {
            const { rows: [review] } = await owner.query(
                'SELECT public.review_account_restriction_lift($1,$2) AS approved', [source.id, fundingReview]);
            assert.equal(review.approved, true);
        } finally {
            await owner.query('RESET SESSION AUTHORIZATION');
        }
        const internal = await execute();
        assert.deepEqual(await execute(), internal);
        assert.equal((await owner.query('SELECT balance FROM public.accounts WHERE id = $1', [account.id])).rows[0].balance, '78.25');
        assert.equal(Number((await owner.query(
            "SELECT available FROM public.remittance_payout_reserves WHERE currency = 'JPY'"
        )).rows[0].available), previousReserve + 8);
        await owner.query(`
            UPDATE public.financial_services SET is_active = TRUE WHERE code = 'MOBILE_MONEY';
            INSERT INTO public.service_eligibility (country_code,service_code,is_allowed,policy_reference,effective_from)
            VALUES ('JP','MOBILE_MONEY',TRUE,'SYNTHETIC-MOBILE-TEST',now()-interval '1 day')
            ON CONFLICT (country_code,service_code) DO NOTHING
        `);
        const { rows: [mobileCorridor] } = await owner.query(`
            INSERT INTO public.remittance_corridors (
                source_country,destination_country,source_currency,destination_currency,channel,
                fee,delivery_minutes,policy_reference,is_active
            ) VALUES ('GB','JP','GBP','JPY','mobile_money',0.50,5,'SIM-DAY7',TRUE)
            ON CONFLICT (source_country,destination_country,source_currency,destination_currency,channel)
            DO UPDATE SET is_active = TRUE RETURNING id
        `);
        const { beneficiary: wallet } = await request('/remittance/beneficiaries', {
            token, method: 'POST', body: { ...draft, channel: 'mobile_money' }, status: 201
        });
        const mobileQuote = (await request('/remittance/quotes', {
            token, method: 'POST', body: { ...input, corridor_id: mobileCorridor.id, beneficiary_id: wallet.id }, key: randomUUID()
        })).quote;
        const mobile = (await initiate(mobileQuote)).transfer;
        await payoutEvent(mobile, 'confirmed', 'mobile_money');
        assert.equal((await request(transferPath + '/' + mobile.id, { token })).transfer.status, 'paid');

        for (const [method, envKey, outcome] of [
            ['apple_pay', 'CONNECT_SIM_APPLE_KEY', 'confirmed'],
            ['google_pay', 'CONNECT_SIM_GOOGLE_KEY', 'failed']
        ]) {
            const body = { event_id: randomUUID(), intent_id: otherIntents.get(method), amount: '10', currency: 'GBP', outcome };
            const signature = createHmac('sha256', process.env[envKey])
                .update(JSON.stringify([timestamp,method,body.event_id,body.intent_id,body.amount,body.currency,outcome]))
                .digest('hex');
            await request('/connect/simulator/' + method + '/events', {
                method: 'POST', body, headers: { 'X-Connect-Timestamp': timestamp, 'X-Connect-Signature': signature }, status: 204
            });
            const { intent: walletIntent } = await request('/connect/funding-intents/' + body.intent_id, { token });
            assert.equal(walletIntent.status, outcome === 'confirmed' ? 'settled' : 'failed');
        }
        assert.equal((await owner.query('SELECT balance FROM public.accounts WHERE id = $1', [account.id])).rows[0].balance, '86.50');

        await owner.query("SELECT public.assert_remittance_postings(id,'initiation') FROM public.remittance_transfers");
        await owner.query('SELECT public.assert_remittance_postings(transfer_id,outcome) FROM public.remittance_outcomes');
        await assert.rejects(application.query(
            'SELECT public.record_connect_provider_event(NULL,NULL,NULL,NULL,NULL,NULL)'
        ), { code: '42501' });

        const paymentServices = ['MERCHANT_PAYMENT', 'PROTECTED_PAYMENT', 'MERCHANT_SETTLEMENT', 'CARD_ISSUANCE', 'CARD_PAYMENT'];
        await owner.query('UPDATE public.financial_services SET is_active = TRUE WHERE code = ANY($1)', [paymentServices]);
        await owner.query(`
            INSERT INTO public.service_eligibility(country_code,service_code,is_allowed,policy_reference,effective_from)
            SELECT 'GB',code,TRUE,'SIM-ENTRY',now()-interval '1 day' FROM unnest($1::text[]) code
            ON CONFLICT (country_code,service_code) DO NOTHING
        `, [paymentServices]);
        await owner.query(`
            INSERT INTO public.transaction_limit_policies(country_code,service_code,currency,risk_level,
                single_transaction_limit,daily_limit,monthly_limit,policy_reference,is_active,effective_from)
            SELECT 'GB',code,'GBP','low',50,100,200,'SIM-ENTRY',TRUE,now()-interval '1 day'
            FROM unnest($1::text[]) code
            WHERE NOT EXISTS (SELECT 1 FROM public.transaction_limit_policies p WHERE p.service_code=code AND p.currency='GBP')
        `, [paymentServices]);
        const merchantUser = await register();
        await owner.query(`
            UPDATE public.customer_regulatory_profiles f
            SET residence_country_code=s.residence_country_code,nationality_country_code=s.nationality_country_code,
                risk_level=s.risk_level,kyc_status=s.kyc_status,aml_status=s.aml_status,
                kyc_verified_at=s.kyc_verified_at,kyc_expires_at=s.kyc_expires_at,aml_screened_at=s.aml_screened_at
            FROM public.customer_regulatory_profiles s WHERE f.user_id=$1 AND s.user_id=$2
        `, [merchantUser.id, sender.id]);
        const merchantToken = await login(merchantUser);
        const { rows: [merchant] } = await owner.query(
            "INSERT INTO public.pay_merchants(owner_id,name,active) VALUES ($1,'Synthetic Entry Merchant',TRUE) RETURNING id",
            [merchantUser.id]);
        const { beneficiary: raceBeneficiary } = await request('/remittance/beneficiaries', {
            token, method: 'POST', body: { ...draft, simulator_reference: 'SIM-RACE0001' }, status: 201
        });
        await request('/remittance/treasury/funding', { token: adminToken, method: 'POST',
            body: { currency: 'JPY', amount: '100' }, key: randomUUID() });
        await request('/fx/treasury/funding', { token: adminToken, method: 'POST',
            body: { currency: 'JPY', amount: '100' }, key: randomUUID() });
        await owner.query(
            "SELECT public.publish_fx_rate($1,$2,2.5,0.25,'SIM-ENTRY',now()+interval '4 minutes')", [admin.id, pair.id]);

        const post = (path, body, actor = token) => {
            const idempotency = randomUUID();
            return () => request(path, { token: actor, method: 'POST', body, key: idempotency, status: null });
        };

        const participants = [
            ['bank', 'fx'], ['remittance', 'bank'], ['bank', 'pay'], ['card', 'bank'],
            ['fx', 'remittance'], ['pay', 'card'], ['bank', 'fx', 'remittance', 'pay', 'card']
        ];
        let round = 0;
        for (const products of [...participants, participants.at(-1)]) {
            const frozenRound = round++ === participants.length;
            const { account: source } = await request('/accounts', {
                token, method: 'POST', body: { account_type: 'current', currency: 'GBP' }, status: 201
            });
            await request('/transactions/deposit', { token, method: 'POST', key: randomUUID(), status: 201,
                body: { account_id: source.id, amount: '6.25' } });
            const contenders = [];
            for (const product of products) {
                if (product === 'bank') {
                    contenders.push(post('/transactions/withdrawal', { account_id: source.id, amount: '4.25' }));
                } else if (product === 'fx') {
                    const { quote: quoted } = await request('/fx/quotes', { token, method: 'POST', key: randomUUID(),
                        body: { pair_id: pair.id, principal: '4.00' } });
                    assert.equal(Number(quoted.destination_credit), 10);
                    contenders.push(post('/fx/conversions', {
                        quote_id: quoted.id, source_account_id: source.id, destination_account_id: yen.id
                    }));
                } else if (product === 'remittance') {
                    const { quote: quoted } = await request('/remittance/quotes', { token, method: 'POST', key: randomUUID(),
                        body: { ...input, beneficiary_id: raceBeneficiary.id, principal: '3.50' } });
                    assert.equal(quoted.destination_credit, '9');
                    assert.equal(quoted.total_debit, '4.25');
                    contenders.push(post('/remittance/transfers', { quote_id: quoted.id, source_account_id: source.id }));
                } else {
                    const { intent } = await request('/pay/intents', { token: merchantToken, method: 'POST', key: randomUUID(),
                        body: { merchant_id: merchant.id, currency: 'GBP', amount: '4.25', mode: 'protected_purchase' } });
                    let cardId = null;
                    if (product === 'card') {
                        const { card } = await request('/cards', { token, method: 'POST', status: 201,
                            body: { account_id: source.id, label: 'Entry gate', spending_limit: '10' } });
                        cardId = card.id;
                    }
                    contenders.push(post('/pay/intents/' + intent.id + '/capture', { account_id: source.id, card_id: cardId }));
                }
            }
            if (frozenRound) {
                const review = randomUUID();
                // Hold the same account lock as settlement until the restriction commits.
                await owner.query('BEGIN');
                let concurrentDebit;
                try {
                    await operator(source.id, 'fraud', 'impose');
                    concurrentDebit = contenders[0]();
                    let waiting = false;
                    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
                        await owner.query('SELECT pg_stat_clear_snapshot()');
                        const { rows: [activity] } = await owner.query(`
                            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                                WHERE datname=current_database() AND usename='fintrans_app'
                                AND wait_event_type='Lock') AS waiting
                        `);
                        waiting = activity.waiting;
                        if (!waiting) await new Promise(resolve => setTimeout(resolve, 20));
                    }
                    assert.equal(waiting, true, 'Debit reaches the shared ledger lock before freeze commits');
                    await owner.query('COMMIT');
                } catch (error) {
                    await owner.query('ROLLBACK');
                    await concurrentDebit;
                    throw error;
                }
                const contended = await concurrentDebit;
                assert.equal(contended.status, 409);
                assert.equal(contended.data.message, 'Outgoing funds restricted');
                await operator(source.id, 'fraud', 'request_review', review);
                const sameReviewer = await owner.query(
                    'SELECT public.review_account_restriction_lift($1,$2) AS approved', [source.id, review]);
                assert.equal(sameReviewer.rows[0].approved, false);
                await assert.rejects(application.query('SELECT public.review_account_restriction_lift($1,$2)',
                    [source.id, review]), { code: '42501' });

                const attempts = await Promise.all(contenders.map(submit => submit()));
                for (const result of attempts) {
                    assert.equal(result.status, 409);
                    assert.equal(result.data.message, 'Outgoing funds restricted');
                }
                const { account: visible } = await request('/accounts/' + source.id, { token });
                assert.equal(Number(visible.balance), 6.25);
                await request('/transactions/deposit', { token, method: 'POST', key: randomUUID(), status: 201,
                    body: { account_id: source.id, amount: '1.25' } });
                const { account: credited } = await request('/accounts/' + source.id, { token });
                assert.equal(Number(credited.balance), 7.50);
                await owner.query('SET SESSION AUTHORIZATION fintrans_restriction_reviewer');
                try {
                    const { rows: [reviewResult] } = await owner.query(
                        'SELECT public.review_account_restriction_lift($1,$2) AS approved', [source.id, review]);
                    assert.equal(reviewResult.approved, true);
                } finally {
                    await owner.query('RESET SESSION AUTHORIZATION');
                }
                continue;
            }
            const results = await Promise.all(contenders.map(submit => submit()));
            const label = products.join(' + ');
            const winner = results.findIndex(result => [200, 201].includes(result.status));
            assert.notEqual(winner, -1, label);
            for (const [index, result] of results.entries()) {
                if (index === winner) continue;
                assert.equal(result.status, 409, label);
                if (!['pay', 'card'].includes(products[index])) assert.match(result.data.message, /insufficient/i, label);
            }
            const replay = await contenders[winner]();
            const identifier = result => (result.data.transaction ?? result.data.operation ?? result.data.transfer ?? result.data.payment).id;
            assert.equal(identifier(replay), identifier(results[winner]), label);
            const { rows: [state] } = await owner.query(`
                SELECT a.balance,
                    (SELECT count(*) FROM public.transactions t WHERE t.source_account_id=a.id AND t.status='completed')
                    + (SELECT count(*) FROM public.fx_operations f WHERE f.source_account_id=a.id)
                    + (SELECT count(*) FROM public.remittance_transfers r WHERE r.source_account_id=a.id)
                    + (SELECT count(*) FROM public.pay_operations p WHERE p.source_account_id=a.id) AS debits,
                    (SELECT count(*) FROM public.pay_postings q JOIN public.pay_operations p ON p.id=q.operation_id
                        WHERE p.source_account_id=a.id AND q.stage='capture') AS protected_captures
                FROM public.accounts a WHERE a.id=$1
            `, [source.id]);
            assert.equal(Number(state.balance), 2, label);
            assert.equal(Number(state.debits), 1, label);
            assert.equal(Number(state.protected_captures), ['pay', 'card'].includes(products[winner]) ? 1 : 0, label);
            if (Number(state.protected_captures) === 1) {
                const stages = async () => (await owner.query(`
                    SELECT q.stage,q.amount FROM public.pay_postings q JOIN public.pay_operations p ON p.id=q.operation_id
                    WHERE p.source_account_id=$1 ORDER BY q.stage
                `, [source.id])).rows;
                const original = await stages();
                await operator(source.id, 'administrative', 'impose');
                assert.deepEqual(await stages(), original);
                await operator(source.id, 'administrative', 'lift');
            }
            console.log('Mixed ledger verified', label, 'winner', products[winner]);
        }

        const factorUser = await register();
        process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES = 'false';
        const badEmail = `limit-${randomUUID()}@example.invalid`;
        for (let attempt = 0; attempt < 9; attempt++) {
            await request('/auth/login', { method: 'POST', body: { email: badEmail, password: 'invalid' },
                status: attempt < 8 ? 401 : 429 });
        }
        await request('/auth/logout', { token, method: 'POST', status: 204 });
        await request('/auth/me', { token, status: 401 });

        const initial = await login(factorUser);
        await request('/accounts', { token: initial, status: 403 });
        const enrollment = await request('/auth/mfa/enrollment', { token: initial, method: 'POST',
            body: { password: factorUser.credentials.password }, status: 201 });
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        const bits = [...enrollment.secret].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
        const secret = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)));
        const counter = Math.floor(Date.now() / 30_000);
        const otp = step => {
            const message = Buffer.alloc(8);
            message.writeBigUInt64BE(BigInt(step));
            const digest = createHmac('sha1', secret).update(message).digest();
            const offset = digest.at(-1) & 15;
            return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
        };
        await request('/auth/mfa/enrollment/confirm', { token: initial, method: 'POST',
            body: { otp: otp(counter - 1) }, status: 204 });
        await request('/auth/me', { token: initial, status: 401 });
        const { token: verified } = await request('/auth/login', { method: 'POST',
            body: { ...factorUser.credentials, otp: otp(counter) } });
        await request('/auth/login', { method: 'POST',
            body: { ...factorUser.credentials, otp: otp(counter) }, status: 401 });
        await request('/transactions/deposit', { token: verified, method: 'POST', key: randomUUID(), status: 403,
            body: { account_id: account.id, amount: '1' } });
        const pin = '851642';
        await request('/auth/transaction-pin', { token: verified, method: 'POST',
            body: { password: factorUser.credentials.password, pin, otp: otp(counter + 1) }, status: 204 });
        const { account: protectedAccount } = await request('/accounts', {
            token: verified, method: 'POST', body: { account_type: 'current', currency: 'GBP' }, status: 201
        });
        await request('/transactions/deposit', { token: verified, method: 'POST', key: randomUUID(), status: 403,
            body: { account_id: protectedAccount.id, amount: '1' } });
        await request('/transactions/deposit', { token: verified, method: 'POST', key: randomUUID(), status: 403,
            headers: { 'X-Transaction-Pin': '999999' }, body: { account_id: protectedAccount.id, amount: '1' } });
        await owner.query(`
            UPDATE public.customer_regulatory_profiles f
            SET residence_country_code = s.residence_country_code,nationality_country_code = s.nationality_country_code,
                risk_level = s.risk_level,kyc_status = s.kyc_status,aml_status = s.aml_status,
                kyc_verified_at = s.kyc_verified_at,kyc_expires_at = s.kyc_expires_at,aml_screened_at = s.aml_screened_at
            FROM public.customer_regulatory_profiles s WHERE f.user_id = $1 AND s.user_id = $2
        `, [factorUser.id,sender.id]);
        await request('/transactions/deposit', { token: verified, method: 'POST', key: randomUUID(), status: 201,
            headers: { 'X-Transaction-Pin': pin }, body: { account_id: protectedAccount.id, amount: '1' } });

        const { rows: [expiryFixture] } = await owner.query(
            'SELECT id FROM public.auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [factorUser.id]);
        await owner.query("UPDATE public.auth_sessions SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1",
            [expiryFixture.id]);
        await request('/auth/me', { token: verified, status: 401 });
        await owner.query("UPDATE public.auth_sessions SET expires_at = now() + interval '1 minute' WHERE id = $1",
            [expiryFixture.id]);

        await request('/auth/recovery/requests', { method: 'POST', status: 202,
            body: { email: factorUser.credentials.email, kind: 'authenticator' } });
        const { rows: [recoveryCase] } = await owner.query(
            "SELECT id FROM public.account_recovery_requests WHERE user_id = $1 AND kind = 'authenticator'",
            [factorUser.id]);
        const grant = randomBytes(32).toString('hex');
        const digest = createHash('sha256').update(grant).digest('hex');
        const { rows: [approval] } = await owner.query(
            "SELECT public.approve_account_recovery($1,'authenticator',$2,$3) AS accepted",
            [recoveryCase.id, randomUUID(), digest]);
        assert.equal(approval.accepted, true);
        const recover = (password = factorUser.credentials.password, status = 200) =>
            request('/auth/mfa/recover', { method: 'POST', status,
                body: { ...factorUser.credentials, password, recovery_token: grant } });
        await recover('incorrect password', 401);
        const results = await Promise.all([recover(undefined, null), recover(undefined, null)]);
        assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
        const { token: recovered, mfa_enrollment_required: required } = results.find(result => result.status === 200).data;
        assert.equal(required, true);
        await request('/auth/me', { token: verified, status: 401 });
        await request('/accounts', { token: recovered, status: 403 });
        await request('/auth/login', { method: 'POST', body: factorUser.credentials, status: 401 });

        const { secret: replacement } = await request('/auth/mfa/enrollment', { token: recovered, method: 'POST',
            body: { password: factorUser.credentials.password }, status: 201 });
        assert.notEqual(replacement, enrollment.secret);
        const replacementBits = [...replacement].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
        Buffer.from(replacementBits.match(/.{8}/g).map(byte => parseInt(byte, 2))).copy(secret);
        const replacementCounter = Math.floor(Date.now() / 30_000);
        await request('/auth/mfa/enrollment/confirm', { token: recovered, method: 'POST',
            body: { otp: otp(replacementCounter - 1) }, status: 204 });
        await request('/auth/me', { token: recovered, status: 401 });
        const { token: restored } = await request('/auth/login', { method: 'POST',
            body: { ...factorUser.credentials, otp: otp(replacementCounter) } });
        await request('/accounts', { token: restored });
        await operator(protectedAccount.id, 'administrative', 'impose');
        const freezePath = '/security/accounts/' + protectedAccount.id + '/freeze';
        await request(freezePath, { token: restored, method: 'PUT', body: { frozen: true, otp: otp(replacementCounter) },
            status: 403 });
        const frozen = await request(freezePath, { token: restored, method: 'PUT',
            body: { frozen: true, otp: otp(replacementCounter + 1) } });
        assert.deepEqual(frozen, { customer_frozen: true, outgoing_blocked: true });
        await request(freezePath, { token: restored, method: 'PUT',
            body: { frozen: false, otp: otp(replacementCounter + 1) }, status: 403 });
        const claims = jwt.decode(restored);
        const { rows: [unfrozen] } = await application.query(
            'SELECT * FROM public.set_customer_account_freeze($1,$2,$3,FALSE)',
            [factorUser.id, claims.jti, protectedAccount.id]);
        assert.deepEqual(unfrozen, { customer_frozen: false, outgoing_blocked: true });
        await operator(protectedAccount.id, 'administrative', 'lift');
        const { rows: factorEvents } = await owner.query(
            'SELECT action FROM public.audit_logs WHERE user_id = $1 AND resource_id IN ($1,$2) ORDER BY action',
            [factorUser.id, recoveryCase.id]);
        assert.deepEqual(factorEvents.map(row => row.action),
            ['ACCOUNT_RECOVERY_APPROVED', 'ACCOUNT_RECOVERY_REQUESTED', 'AUTHENTICATOR_ACTIVATED',
                'AUTHENTICATOR_ACTIVATED', 'AUTHENTICATOR_RECOVERY_COMPLETED', 'TRANSACTION_PIN_CONFIGURED']);
        await assert.rejects(application.query('SELECT grant_digest FROM public.account_recovery_requests'), { code: '42501' });


    } finally {
        if (server) {
            server.close();
            await once(server, 'close');
        }
        if (application) await application.end();
        await owner.end();
    }
});
