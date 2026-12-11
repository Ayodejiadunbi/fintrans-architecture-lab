import express from 'express';
import { requireTransactionPin } from '../middleware/transaction-pin.js';
import pg from 'pg';
import { databaseTlsOptions } from '../config/database-tls.js';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const decimal = /^[0-9]{1,16}(?:\.[0-9]{1,18})?$/;
const currency = /^[A-Z]{3}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const is = (pattern, value) => typeof value === 'string' && pattern.test(value);

const expectedErrors = new Map([
    ['AF001', [409, 'Outgoing funds restricted']],
    ['FX001', [403, 'Operation is not permitted']],
    ['FX002', [400, 'Invalid FX input']],
    ['FX003', [404, 'Pair, rate or quote unavailable']],
    ['FX004', [409, 'FX request conflicts with an existing operation']],
    ['FX005', [409, 'Insufficient customer balance']],
    ['FX006', [409, 'Insufficient treasury liquidity']],
    ['FX007', [409, 'FX allowance exceeded']],
    ['FX008', [503, 'FX administration unavailable']],
    ['22003', [409, 'FX amount exceeds supported balance range']],
    ['23503', [400, 'Unknown currency']],
    ['23514', [400, 'Invalid FX amount or currency']],
    ['22007', [400, 'Invalid timestamp']],
    ['22008', [400, 'Invalid timestamp']]
]);

const execute = handler => async (req, res) => {
    try {
        await handler(req, res);
    } catch (error) {
        const known = expectedErrors.get(error.code);
        if (!known) {
            console.error('FX request failed', { code: error.code });
            return res.status(500).json({ message: 'FX request failed' });
        }

        const [status, message] = known;
        res.status(status).json({ message });
    }
};

const badInput = res => res.status(400).json({ message: 'Invalid FX input' });
const quoteFields = `id, source_currency, destination_currency, principal, fee,
    total_debit, rate, rate_version_id, destination_precision, unrounded_credit,
    destination_credit, rounding_difference, created_at, expires_at`;

const operationFields = `id, 'FX-' || id::TEXT AS reference, kind, quote_id, reversal_of,
    source_account_id, destination_account_id,
    source_currency, destination_currency, principal, fee, total_debit, destination_credit, rate, completed_at`;

let adminPool;
export const adminQuery = (statement, params) => {
    if (!adminPool) {
        const { DB_FX_ADMIN_USER: user, DB_FX_ADMIN_PASSWORD: password } = process.env;
        if (!user || !password || user === process.env.DB_USER) {
            throw Object.assign(new Error('FX administrative connection unavailable'), { code: 'FX008' });
        }
        adminPool = new pg.Pool({
            ...databaseTlsOptions(),
            host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
            database: process.env.DB_NAME, user, password,
            max: 5, connectionTimeoutMillis: 5000, allowExitOnIdle: true
        });
        adminPool.on('error', error => console.error('FX administration connection failed', { code: error.code }));
    }
    return adminPool.query(statement, params);
};

router.use(authenticate);
router.use((req, res, next) => {
    if (!is(uuid, req.user.sub)) return res.status(401).json({ message: 'Invalid token subject' });
    next();
});

router.get('/pairs', execute(async (_req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.list_active_fx_pairs()');
    res.json({ pairs: rows });
}));

router.put('/pairs', requireTransactionPin, execute(async (req, res) => {
    const { source_currency: source, destination_currency: destination, is_active: active } = req.body ?? {};
    if (!is(currency, source) || !is(currency, destination) || typeof active !== 'boolean') {
        return badInput(res);
    }

    const { rows } = await adminQuery(
        'SELECT id, source_currency, destination_currency, is_active FROM public.configure_fx_pair($1, $2, $3, $4)',
        [req.user.sub, source, destination, active]
    );
    res.json({ pair: rows[0] });
}));

router.post('/pairs/:id/rates', requireTransactionPin, execute(async (req, res) => {
    const { rate, fee, source_reference: reference, valid_until: until } = req.body ?? {};
    if (!is(uuid, req.params.id) || !is(decimal, rate) || !is(decimal, fee)
        || typeof reference !== 'string' || reference.trim().length < 1 || reference.length > 120
        || !is(timestamp, until)) {
        return badInput(res);
    }

    const { rows } = await adminQuery(
        `SELECT id, pair_id, version, rate, source_fee, source_reference, published_at, valid_until
         FROM public.publish_fx_rate($1, $2, $3, $4, $5, $6)`,
        [req.user.sub, req.params.id, rate, fee, reference, until]
    );
    res.status(201).json({ rate: rows[0] });
}));

router.post('/quotes', execute(async (req, res) => {
    const { pair_id: pair, principal } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!is(uuid, pair) || !is(decimal, principal) || !is(uuid, key)) return badInput(res);

    const { rows } = await pool.query(
        `SELECT ${quoteFields} FROM public.create_fx_quote($1, $2, $3, $4)`,
        [req.user.sub, pair, principal, key]
    );
    res.json({ quote: rows[0] });
}));

router.get('/quotes/:id', execute(async (req, res) => {
    if (!is(uuid, req.params.id)) return badInput(res);

    const { rows } = await pool.query(
        `SELECT ${quoteFields} FROM public.get_fx_quote($1, $2)`,
        [req.user.sub, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'Quote unavailable' });
    res.json({ quote: rows[0] });
}));

router.get('/treasury', execute(async (req, res) => {
    const { rows } = await adminQuery('SELECT * FROM public.read_fx_treasury($1)', [req.user.sub]);
    res.json({ treasury: rows });
}));

router.post('/treasury/funding', requireTransactionPin, execute(async (req, res) => {
    const { currency: code, amount } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!is(currency, code) || !is(decimal, amount) || !is(uuid, key)) return badInput(res);

    const { rows } = await adminQuery(
        `SELECT id, kind, source_currency, principal, completed_at FROM public.fund_fx_treasury($1, $2, $3, $4)`,
        [req.user.sub, code, amount, key]
    );
    res.json({ operation: rows[0], simulated: true });
}));

router.post('/conversions', requireTransactionPin, execute(async (req, res) => {
    const { quote_id: quote, source_account_id: source, destination_account_id: destination } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (![quote, source, destination, key].every(value => is(uuid, value))) return badInput(res);

    const { rows } = await pool.query(
        `SELECT ${operationFields} FROM public.convert_fx_quote($1, $2, $3, $4, $5)`,
        [req.user.sub, quote, source, destination, key]
    );
    res.json({ operation: rows[0] });
}));

router.post('/conversions/:id/reversals', requireTransactionPin, execute(async (req, res) => {
    const { reason } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!is(uuid, req.params.id) || !is(uuid, key) || typeof reason !== 'string'
        || !reason.trim() || reason.length > 200) return badInput(res);

    const { rows } = await adminQuery(
        `SELECT ${operationFields} FROM public.reverse_fx_conversion($1, $2, $3, $4)`,
        [req.user.sub, req.params.id, key, reason]
    );
    if (!rows[0]?.id) return res.status(409).json({ message: 'FX reversal requires controlled resolution' });
    res.json({ operation: rows[0] });
}));

router.get('/operations', execute(async (req, res) => {
    const { rows } = await pool.query(
        `SELECT ${operationFields} FROM public.get_fx_operations($1)`, [req.user.sub]
    );
    res.json({ operations: rows });
}));

router.get('/operations/:id', execute(async (req, res) => {
    if (!is(uuid, req.params.id)) return badInput(res);
    const { rows } = await pool.query(
        `SELECT ${operationFields} FROM public.get_fx_operations($1, $2)`, [req.user.sub, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'FX operation unavailable' });
    res.json({ operation: rows[0] });
}));

export default router;
