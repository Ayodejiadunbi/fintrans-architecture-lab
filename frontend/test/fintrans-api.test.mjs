import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFinTransApi, FinTransApiError } from '../src/fintrans-api.mjs';

test('uses verified routes, keeps the token private, and forgets it after revocation', async () => {
    const requests = [];
    const api = createFinTransApi(async (path, options) => {
        requests.push([path, options]);
        if (path === '/api/auth/login') {
            return Response.json({ token: 'fake-test-session', user: { id: 'test' }, mfa_enrollment_required: false });
        }
        if (path === '/api/accounts') return Response.json({ accounts: [{ currency: 'GBP', balance: '10.20' }] });
        return Response.json({}, { status: 401 });
    });
    const identity = await api.login({ email: 'customer@example.invalid', password: 'synthetic-test' });
    assert.deepEqual(identity, { user: { id: 'test' }, mfaEnrollmentRequired: false });
    assert.equal((await api.accounts()).accounts[0].balance, '10.20');
    await assert.rejects(api.transactions(), error => error instanceof FinTransApiError && error.status === 401);
    await api.accounts();
    assert.equal(requests[1][1].headers.Authorization, 'Bearer fake-test-session');
    assert.equal(requests[3][1].headers.Authorization, undefined);
    assert.equal(requests[1][1].redirect, 'error');
    assert.throws(() => api.spending('2026-13'), RangeError);
});

test('completing enrolment invalidates the local session', async () => {
    const calls = [];
    const api = createFinTransApi(async (path, options) => {
        calls.push([path, options.headers.Authorization]);
        if (path === '/api/auth/login') return Response.json({ token: 'synthetic-enrolment' });
        return new Response(null, { status: 204 });
    });
    await api.login({ email: 'customer@example.invalid' });
    await api.confirmMfaEnrollment('123456');
    await api.me();
    assert.deepEqual(calls.at(-1), ['/api/auth/me', undefined]);
});

test('discards an account response that completes after logout', async () => {
    let release;
    const delayedResponse = new Promise(resolve => { release = resolve; });
    const api = createFinTransApi(async path => {
        if (path === '/api/auth/login') return Response.json({ token: 'synthetic-old-session' });
        if (path === '/api/auth/logout') return new Response(null, { status: 204 });
        return delayedResponse;
    });
    await api.login({});
    const pending = api.accounts();
    await api.logout();
    release(Response.json({ accounts: [{ id: 'previous-customer' }] }));
    await assert.rejects(pending, { name: 'AbortError' });
});

test('portfolio preference and payment requests preserve the API contract', async () => {
    const calls = [];
    const api = createFinTransApi(async (path, options) => {
        calls.push({ path, ...options });
        return Response.json({});
    });
    await api.setReportingCurrency('KES');
    await api.payment('deposit', { amount: '1.10' }, '123456', 'synthetic-retry-key');
    assert.equal(calls[0].method, 'PUT');
    assert.deepEqual(JSON.parse(calls[0].body), { reporting_currency: 'KES' });
    assert.equal(calls[1].headers['Idempotency-Key'], 'synthetic-retry-key');
    assert.equal(calls[1].headers['X-Transaction-Pin'], '123456');
    assert.deepEqual(JSON.parse(calls[1].body), { amount: '1.10' });
});

test('registration and supervised recovery are anonymous and onboarding stays session-scoped', async () => {
    const calls = [];
    const api = createFinTransApi(async (path, options) => {
        calls.push([path, options]);
        if (path.endsWith('/login')) return Response.json({ token: 'synthetic-session', user: { id: 'x' } });
        if (path.endsWith('/mfa/recover')) return Response.json({ token: 'synthetic-enrollment', mfa_enrollment_required: true });
        return new Response(null, { status: 204 });
    });
    await api.login({});
    await api.register({ full_name: 'Example' });
    await api.requestRecovery('example@example.invalid', 'authenticator');
    await api.resetPassword('example@example.invalid', 'test-code', 'test-password');
    for (const [, options] of calls.slice(1)) assert.equal(options.headers.Authorization, undefined);
    await api.submitOnboarding({ residence: 'GB', nationality: 'FR' });
    assert.equal(calls.at(-1)[1].headers.Authorization, 'Bearer synthetic-session');
    await api.recoverAuthenticator('example@example.invalid', 'test-password', 'test-code');
    assert.equal(calls.at(-1)[1].headers.Authorization, undefined);
    await api.beginMfaEnrollment('test-password');
    assert.equal(calls.at(-1)[1].headers.Authorization, 'Bearer synthetic-enrollment');
});

test('fetches supported currency metadata without attaching the customer session', async () => {
    const requests = [];
    const currencies = [{ code: 'XOF', name: 'West African CFA Franc', decimal_places: 0 }];
    const api = createFinTransApi(async (path, options) => {
        requests.push({ path, ...options });
        if (path === '/api/auth/login') return Response.json({ token: 'synthetic-test-session' });
        return Response.json({ currencies });
    });

    await api.login({});
    const { signal } = new AbortController();
    assert.deepEqual(await api.publicCurrencies(signal), { currencies });
    assert.equal(requests[1].path, '/api/public/currencies');
    assert.equal(requests[1].method, 'GET');
    assert.equal(requests[1].signal, signal);
    assert.equal(requests[1].headers.Authorization, undefined);
});
