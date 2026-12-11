import assert from 'node:assert/strict';
import { test } from 'node:test';

const origin = process.env.FINTRANS_PARITY_ORIGIN;
const token = process.env.FINTRANS_PARITY_TOKEN;

test('gateway preserves protected dashboard read contracts', {
    skip: origin && token ? false : 'Requires a gateway origin and a synthetic MFA session'
}, async () => {
    const get = (path, authenticated = true) => fetch(new URL('/api' + path, origin), {
        headers: authenticated ? { Authorization: `Bearer ${token}` } : {},
        redirect: 'error'
    });
    assert.equal((await get('/accounts', false)).status, 401);
    const accountResponse = await get('/accounts');
    assert.equal(accountResponse.status, 200);
    const { accounts } = await accountResponse.json();
    assert.ok(Array.isArray(accounts));
    for (const row of accounts) assert.match(row.balance, /^\d+(?:\.\d+)?$/);

    const portfolio = await get('/dashboard/portfolio');
    assert.equal(portfolio.status, 200);
    const value = await portfolio.json();
    assert.match(value.reporting_currency, /^[A-Z]{3}$/);
    assert.ok(Number.isFinite(Date.parse(value.valued_at)));
    assert.ok(Array.isArray(value.holdings));
    for (const holding of value.holdings) {
        assert.match(holding.restricted, /^\d+(?:\.\d+)?$/);
    }
    for (const field of ['booked_total', 'available_total', 'protected_total',
        'merchant_payable_total', 'pending_merchant_total', 'attributable_total']) {
        assert.ok(Object.hasOwn(value, field), field);
        assert.ok(value[field] === null || /^\d+(?:\.\d+)?$/.test(value[field]), field);
    }
});

test('gateway preserves the authenticated welcome contract', {
    skip: origin && token ? false : 'Requires a gateway origin and a synthetic MFA session'
}, async () => {
    const url = new URL('/api/welcome/profile', origin);
    assert.equal((await fetch(url, { redirect: 'error' })).status, 401);
    const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }, redirect: 'error'
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const data = await response.json();
    assert.equal(typeof data, 'object');
    assert.ok(data.membershipDate === null || /^\d{4}-\d{2}-\d{2}$/.test(data.membershipDate));
    const calendar = new URL('/api/welcome/calendar', origin);
    assert.equal((await fetch(calendar, { redirect: 'error' })).status, 401);
    const release = await fetch(calendar, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
    assert.ok([200, 204].includes(release.status));
    assert.match(release.headers.get('cache-control') ?? '', /no-store/);
    if (release.status === 200) {
        const body = await release.json();
        assert.equal(typeof body.version, 'string');
        assert.ok(Array.isArray(body.events));
    } else {
        assert.equal(await release.text(), '');
    }
});
