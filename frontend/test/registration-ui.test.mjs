import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSixDigitCode, resendGuidance, matchingTransactionPins } from '../src/registration-ui.mjs';

test('accepts exactly six numerical digits', () => {
    assert.equal(isSixDigitCode('012345'), true);
});

test('rejects incomplete or malformed verification input', () => {
    for (const input of ['', '12345', '1234567', '12345a', ' 123456', null]) {
        assert.equal(isSixDigitCode(input), false);
    }
});

test('respects the server-provided waiting period', () => {
    const result = resendGuidance('120', 0, true);
    assert.equal(result.delay, 120000);
    assert.equal(result.timingUnknown, false);
});

test('identifies an unknown server waiting period', () => {
    const result = resendGuidance(undefined, 0, true);
    assert.equal(result.timingUnknown, true);
});

test('supports a server-provided HTTP date', () => {
    const now = Date.parse('2026-12-17T00:00:00Z');
    const future = new Date(now + 180000).toUTCString();
    assert.equal(resendGuidance(future, now, true).delay, 180000);
});

test('accepts matching six-digit PIN fields', () => {
    assert.equal(matchingTransactionPins('246801', '246801'), true);
});

test('rejects mismatched transaction PIN fields', () => {
    assert.equal(matchingTransactionPins('246801', '246802'), false);
});

test('rejects matching but malformed PIN fields', () => {
    for (const value of ['', '12345', '1234567', 'abcdef', null]) {
        assert.equal(matchingTransactionPins(value, value), false);
    }
});
