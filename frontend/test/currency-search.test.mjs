import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchCurrencyCatalogue } from '../src/currency-search.mjs';

const currencies = [
    { code: 'GBP', name: 'British Pound' },
    { code: 'NGN', name: 'Nigerian Naira' },
    { code: 'USD', name: 'US Dollar' }
];

test('empty search displays all supported currencies', () => {
    assert.deepEqual(
        searchCurrencyCatalogue(currencies, '').visible,
        currencies
    );
});

test('currency code search is case insensitive', () => {
    assert.deepEqual(
        searchCurrencyCatalogue(currencies, 'ngn').matches,
        [currencies[1]]
    );
});

test('currency name search supports trimmed input', () => {
    assert.deepEqual(
        searchCurrencyCatalogue(currencies, '  pound  ').matches,
        [currencies[0]]
    );
});

test('preserves an existing valid selection during search', () => {
    assert.deepEqual(
        searchCurrencyCatalogue(currencies, 'USD', 'GBP').visible,
        [currencies[0], currencies[2]]
    );
});

test('unknown currencies are never added to the catalogue', () => {
    assert.deepEqual(
        searchCurrencyCatalogue(currencies, 'XYZ', 'XYZ').visible,
        []
    );
});

test('handles an empty currency catalogue', () => {
    assert.deepEqual(
        searchCurrencyCatalogue([], 'GBP').visible,
        []
    );
});
