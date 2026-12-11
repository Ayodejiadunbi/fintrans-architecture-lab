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
    assert.ok(value.booked_total == null || /^\d+(?:\.\d+)?$/.test(value.booked_total));
});
