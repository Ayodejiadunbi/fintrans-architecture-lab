import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcileExports } from '../scripts/reconcile-portfolio-close.mjs';

const first = { source: 'ledger-export', boundary: '2026-12-01T00:00:00Z', customers: [{
    user_id: '1076dcd7-d5a0-4fd3-88ad-fe2a197af223',
    positions: [{ currency:'GBP', booked:'500.01', restricted:'50.000', protected:'2.30', merchant_payable:'0.00' }]
}] };
test('close reconciliation uses canonical decimal strings and an exclusive UTC boundary', () => {
    const second = structuredClone(first);
    second.source = 'independent-controls';
    second.customers[0].positions[0].protected = '2.3';
    const result = reconcileExports(first, second);
    assert.match(result.digest, /^[a-f0-9]{64}$/);
    assert.equal(result.customers[0].positions[0].restricted, '50');
    assert.deepEqual(reconcileExports(second, first), result);
    assert.throws(() => reconcileExports(first, first), /independently/);
    assert.throws(() => reconcileExports(first, { ...second, boundary: '2026-12-01T00:01:00Z' }), /month boundary/);
    second.customers[0].positions[0].protected = '2.31';
    assert.throws(() => reconcileExports(first, second), /failed reconciliation/);
});

test('synthetic commit cut reconciles all supported currencies against an independent closing control', () => {
    const boundary = '2026-12-01T00:00:00Z';
    const currencies = 'AOA AUD BWP CAD CHF EGP ETB EUR GBP GHS GMD JPY KES MAD NGN RWF SLE TZS UGX USD XAF XOF ZAR ZMW'.split(' ');
    const commits = [
        { committedAt: '2026-11-30T23:59:59.999Z', delta: [-10n, 10n, 0n, 0n] },
        { committedAt: '2026-12-01T00:00:00.000Z', delta: [0n, -10n, 10n, 0n] },
        { committedAt: '2026-12-01T00:00:00.001Z', delta: [0n, 0n, -10n, 10n] }
    ];
    assert.equal(currencies.length, 24);
    const amounts = [100n, 0n, 0n, 0n];
    for (const event of commits) {
        assert.equal(event.delta.reduce((sum, change) => sum + change, 0n), 0n);
        if (Date.parse(event.committedAt) < Date.parse(boundary)) {
            event.delta.forEach((change, index) => { amounts[index] += change; });
        }
    }
    const [buyerCash, buyerHold, merchantPayable, merchantCash] = amounts.map(String);
    const buyer = '1076dcd7-d5a0-4fd3-88ad-fe2a197af223';
    const merchant = 'dbdf372c-aabd-4410-b615-5a2742b6f547';
    const primary = {
        source: 'synthetic-posting-replay', boundary,
        customers: [
            { user_id: buyer, positions: currencies.map(currency => ({
                currency,
                booked: buyerCash, restricted: '20', protected: buyerHold, merchant_payable: '0'
            })) },
            { user_id: merchant, positions: currencies.map(currency => ({
                currency, booked: merchantCash, restricted: '0', protected: '0', merchant_payable: merchantPayable
            })) }
        ]
    };
    const control = {
        source: 'synthetic-closing-trial-balance', boundary,
        customers: [
            { user_id: buyer, positions: currencies.map(currency => ({
                currency, booked: '90', restricted: '20', protected: '10', merchant_payable: '0'
            })) },
            { user_id: merchant, positions: currencies.map(currency => ({
                currency, booked: '0', restricted: '0', protected: '0', merchant_payable: '0'
            })) }
        ]
    };
    assert.equal(reconcileExports(primary, control).customers.length, 2);
    const incomplete = structuredClone(primary);
    incomplete.customers[0].positions.pop();
    assert.throws(() => reconcileExports(incomplete, control), /failed reconciliation/);
});
