import express from 'express';
import { requireTransactionPin } from '../middleware/transaction-pin.js';
import pool from '../config/database.js';
import { adminQuery } from './fx.routes.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const valid = (pattern, value) => typeof value === 'string' && pattern.test(value);
const beneficiaryFields = 'id, display_name, destination_country, destination_currency, channel, created_at';
const quoteFields = `id, corridor_id, beneficiary_id, source_currency, destination_currency, principal,
    fee, total_debit, destination_credit, rate, delivery_minutes, created_at, expires_at`;
const errors = new Map([
    ['RM001', [403, 'Customer unavailable']],
    ['RM002', [400, 'Invalid remittance request']],
    ['RM003', [404, 'Remittance resource unavailable']],
    ['RM004', [409, 'Quote request or allowance conflict']],
    ['RM005', [409, 'Insufficient customer balance']],
    ['RM006', [409, 'Insufficient payout liquidity']],
    ['FX003', [404, 'Exchange rate unavailable']],
    ['FX008', [503, 'Payout administration unavailable']],
    ['23514', [400, 'Invalid remittance input']]
]);
const run = handler => async (req, res, next) => {
    try {
        await handler(req, res);
    } catch (error) {
        const known = errors.get(error.code);
        if (!known) return next(error);
        res.status(known[0]).json({ message: known[1] });
    }
};
const invalid = res => res.status(400).json({ message: 'Invalid remittance request' });

router.use(authenticate);

router.get('/beneficiaries', run(async (req, res) => {
    const { rows } = await pool.query(
        `SELECT ${beneficiaryFields} FROM public.list_remittance_beneficiaries($1)`, [req.user.sub]
    );
    res.json({ beneficiaries: rows });
}));

router.post('/beneficiaries', run(async (req, res) => {
    const { display_name: name, destination_country: country, destination_currency: currency,
        channel, simulator_reference: reference } = req.body ?? {};
    if ((typeof name !== 'string' || !valid(/^.{1,100}$/u, name.trim())) || !valid(/^[A-Z]{2}$/, country)
        || !valid(/^[A-Z]{3}$/, currency) || !['bank', 'mobile_money'].includes(channel)
        || !valid(/^SIM-[A-Z0-9]{8,40}$/, reference)) return invalid(res);

    const { rows: [beneficiary] } = await pool.query(
        `SELECT ${beneficiaryFields} FROM public.add_remittance_beneficiary($1,$2,$3,$4,$5,$6)`,
        [req.user.sub, name, country, currency, channel, reference]
    );
    res.status(201).json({ beneficiary });
}));

router.delete('/beneficiaries/:id', run(async (req, res) => {
    if (!valid(uuid, req.params.id)) return invalid(res);
    const { rows: [result] } = await pool.query('SELECT public.revoke_remittance_beneficiary($1,$2) AS removed',
        [req.user.sub, req.params.id]);
    if (!result.removed) return res.status(404).json({ message: 'Beneficiary unavailable' });
    res.sendStatus(204);
}));

router.get('/corridors', run(async (req, res) => {
    const { rows } = await pool.query(
        `SELECT id, source_country, destination_country, source_currency, destination_currency,
                channel, fee, delivery_minutes, is_simulated FROM public.list_remittance_corridors($1) LIMIT 100`, [req.user.sub]
    );
    res.json({ corridors: rows });
}));

router.post('/quotes', run(async (req, res) => {
    const { corridor_id: corridor, beneficiary_id: beneficiary, principal } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (![corridor, beneficiary, key].every(value => valid(uuid, value))
        || !valid(/^\d{1,15}(?:\.\d{1,3})?$/, principal)) return invalid(res);

    const { rows: [quote] } = await pool.query(
        `SELECT ${quoteFields} FROM public.create_remittance_quote($1,$2,$3,$4,$5)`,
        [req.user.sub, corridor, beneficiary, principal, key]
    );
    res.json({ quote, simulated: true });
}));

router.get('/quotes/:id', run(async (req, res) => {
    if (!valid(uuid, req.params.id)) return invalid(res);
    const { rows: [quote] } = await pool.query(
        `SELECT ${quoteFields} FROM public.get_remittance_quote($1,$2)`, [req.user.sub, req.params.id]
    );
    if (!quote) return res.status(404).json({ message: 'Quote unavailable' });
    res.json({ quote, simulated: true });
}));

router.post('/transfers', requireTransactionPin, run(async (req, res) => {
    const { quote_id: quote, source_account_id: source } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (![quote, source, key].every(value => valid(uuid, value))) return invalid(res);
    const { rows: [transfer] } = await pool.query(
        'SELECT id, quote_id, initiated_at FROM public.initiate_remittance($1,$2,$3,$4)',
        [req.user.sub, quote, source, key]
    );
    res.json({ transfer, simulated: true });
}));

router.get('/transfers', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_remittance_transfer($1)', [req.user.sub]);
    res.json({ transfers: rows, simulated: true });
}));

router.get('/transfers/:id', run(async (req, res) => {
    if (!valid(uuid, req.params.id)) return invalid(res);
    const { rows: [transfer] } = await pool.query('SELECT * FROM public.read_remittance_transfer($1,$2)',
        [req.user.sub, req.params.id]);
    if (!transfer) return res.status(404).json({ message: 'Transfer unavailable' });
    res.json({ transfer, simulated: true });
}));

router.post('/treasury/funding', requireTransactionPin, run(async (req, res) => {
    const { currency, amount } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!valid(/^[A-Z]{3}$/, currency) || !valid(/^\d{1,15}(?:\.\d{1,3})?$/, amount)
        || !valid(uuid, key)) return invalid(res);
    const { rows: [funding] } = await adminQuery(
        'SELECT id,currency,amount,created_at FROM public.fund_remittance_payout($1,$2,$3,$4)',
        [req.user.sub,currency,amount,key]
    );
    res.json({ funding, simulated: true });
}));

export default router;
