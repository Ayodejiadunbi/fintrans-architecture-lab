import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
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
            assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
            return data;
        };
        const register = async () => {
            const credentials = { email: `day7-${randomUUID()}@example.invalid`, password: randomUUID() };
            const result = await request('/auth/register', {
                method: 'POST', body: { ...credentials, full_name: 'Synthetic Day 7 Customer' }, status: 201
            });
            return { id: result.user.id, credentials };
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
        const unfundedQuote = (await request('/remittance/quotes', {
            token, method: 'POST', body: { ...input, principal: '35' }, key: randomUUID()
        })).quote;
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
        await payoutEvent(refunded, 'failed');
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

        process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES = 'false';
        const badEmail = `limit-${randomUUID()}@example.invalid`;
        for (let attempt = 0; attempt < 9; attempt++) {
            await request('/auth/login', { method: 'POST', body: { email: badEmail, password: 'invalid' },
                status: attempt < 8 ? 401 : 429 });
        }
        await request('/auth/logout', { token, method: 'POST', status: 204 });
        await request('/auth/me', { token, status: 401 });

        const factorUser = await register();
        const initial = await login(factorUser);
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
        await request('/auth/login', { method: 'POST', body: factorUser.credentials, status: 401 });
        const { token: verified } = await request('/auth/login', { method: 'POST',
            body: { ...factorUser.credentials, otp: otp(counter) } });
        await request('/auth/login', { method: 'POST',
            body: { ...factorUser.credentials, otp: otp(counter) }, status: 401 });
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


    } finally {
        if (server) {
            server.close();
            await once(server, 'close');
        }
        if (application) await application.end();
        await owner.end();
    }
});
