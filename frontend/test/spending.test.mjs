import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spendingChart } from '../src/spending.mjs';

test('spending chart keeps exact decimal arithmetic and refuses mixed currencies', () => {
    const groups = [{ currency: 'GBP', gross: '0.10' }, { currency: 'GBP', gross: '0.20' }];
    assert.deepEqual(spendingChart(groups), { currency: 'GBP', amount: '0.30', stops: [[0, 33.33], [33.33, 100]] });
    assert.equal(spendingChart([groups[0], { currency: 'USD', gross: '1' }]), null);
    assert.equal(spendingChart([{ currency: 'GBP', gross: '0.00' }]), null);
});
