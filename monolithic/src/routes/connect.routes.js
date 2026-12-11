import express from 'express';
import { requireTransactionPin } from '../middleware/transaction-pin.js';
import pg from 'pg';
import { databaseTlsOptions } from '../config/database-tls.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const decimal = /^\d{1,15}(?:\.\d{1,3})?$/;
const valid = (pattern, value) => typeof value === 'string' && pattern.test(value);
const secrets = new Map([
    ['domestic_bank', 'CONNECT_SIM_BANK_KEY'],
    ['apple_pay', 'CONNECT_SIM_APPLE_KEY'],
    ['google_pay', 'CONNECT_SIM_GOOGLE_KEY']
]);
const errors = new Map([
    ['CF001', [403, 'Funding method unavailable']],
    ['CF002', [400, 'Invalid funding request']],
    ['CF003', [404, 'Funding resource unavailable']],
    ['CF004', [409, 'Funding request conflict']],
    ['FT001', [403, 'Funding eligibility denied']],
    ['FT002', [409, 'Funding allowance exceeded']],
    ['FT003', [409, 'Insufficient available funds']],
    ['RM003', [404, 'Remittance provider event unavailable']],
    ['RM004', [409, 'Remittance provider event conflict']],
    ['23514', [400, 'Invalid funding amount']]
]);

let confirmations;
async function recordConfirmation(values, remittance = false) {
    if (!confirmations) {
        const { DB_CONNECT_CONFIRM_USER: user, DB_CONNECT_CONFIRM_PASSWORD: password } = process.env;
        if (!user || !password || user === process.env.DB_USER) return false;
        confirmations = new pg.Pool({
            ...databaseTlsOptions(),
            host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
            database: process.env.DB_NAME, user, password, max: 3, allowExitOnIdle: true,
            connectionTimeoutMillis: 5000
        });
        confirmations.on('error', error => console.error('Connect confirmation connection failed', { code: error.code }));
    }
    const statement = remittance ? 'SELECT public.resolve_remittance($1,$2,$3,$4,$5,$6)'
        : 'SELECT public.record_connect_provider_event($1,$2,$3,$4,$5,$6)';
    await confirmations.query(statement, values);
    return true;
}

const run = handler => async (req, res, next) => {
    try {
        await handler(req, res);
    } catch (error) {
        const match = errors.get(error.code);
        if (!match) return next(error);
        res.status(match[0]).json({ message: match[1] });
    }
};

function simulatorEvent(remittance) {
    return run(async (req, res) => {
        const { method } = req.params;
        const { event_id: event, intent_id: intent, amount, currency, outcome } = req.body ?? {};
        const timestamp = req.get('X-Connect-Timestamp');
        const signature = req.get('X-Connect-Signature');
        const keyName = remittance
            ? (method === 'bank' ? 'REMITTANCE_SIM_BANK_KEY' : method === 'mobile_money' ? 'REMITTANCE_SIM_MOBILE_KEY' : null)
            : secrets.get(method);
        if (!keyName || ![event, intent].every(value => valid(uuid, value))
            || !valid(decimal, amount) || !valid(/^[A-Z]{3}$/, currency) || !['confirmed', 'failed'].includes(outcome)) {
            return res.status(400).json({ message: 'Invalid simulator event' });
        }

        const secret = process.env[keyName];
        if (!secret || Buffer.byteLength(secret) < 32) return res.status(503).json({ message: 'Simulator unavailable' });
        if (!valid(/^\d{10}$/, timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
            || !valid(/^[a-f0-9]{64}$/, signature)) return res.status(401).json({ message: 'Unverified simulator event' });

        const values = [method, event, intent, amount, currency, outcome];
        const message = remittance ? [timestamp, 'remittance', ...values] : [timestamp, ...values];
        const digest = createHmac('sha256', secret).update(JSON.stringify(message)).digest();
        if (!timingSafeEqual(digest, Buffer.from(signature, 'hex'))) {
            return res.status(401).json({ message: 'Unverified simulator event' });
        }
        if (!await recordConfirmation(values, remittance)) return res.status(503).json({ message: 'Simulator unavailable' });
        res.sendStatus(204);
    });
}

router.post('/simulator/:method/events', simulatorEvent(false));
router.post('/simulator/remittance/:method/events', simulatorEvent(true));

router.post('/funding-intents', authenticate, requireTransactionPin, run(async (req, res) => {
    const { account_id: account, source_account_id: source = null, method, amount } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (![account, key].every(value => valid(uuid, value)) || (source !== null && !valid(uuid, source))
        || !(method === 'fintrans_banking' || secrets.has(method)) || !valid(decimal, amount)) {
        return res.status(400).json({ message: 'Invalid funding request' });
    }
    const { rows: [intent] } = await pool.query(
        'SELECT id,method,amount,currency FROM public.create_connect_funding_intent($1,$2,$3,$4,$5,$6)',
        [req.user.sub, account, source, method, amount, key]
    );
    res.json({ intent, simulated: true });
}));

router.get('/funding-intents/:id', authenticate, run(async (req, res) => {
    if (!valid(uuid, req.params.id)) return res.status(404).json({ message: 'Funding intent unavailable' });
    const { rows: [intent] } = await pool.query(
        'SELECT i.*, public.get_connect_funding_transaction($1,i.id) AS transaction_id FROM public.get_connect_funding_intent($1,$2) i',
        [req.user.sub, req.params.id]
    );
    if (!intent) return res.status(404).json({ message: 'Funding intent unavailable' });
    res.json({ intent, simulated: true });
}));

router.post('/funding-intents/:id/execute', authenticate, requireTransactionPin, run(async (req, res) => {
    if (!valid(uuid, req.params.id)) return res.status(404).json({ message: 'Funding intent unavailable' });
    const { rows: [result] } = await pool.query(
        'SELECT public.execute_connect_banking_funding($1,$2) AS transaction_id', [req.user.sub, req.params.id]
    );
    res.json({ ...result, simulated: true });
}));

export default router;
