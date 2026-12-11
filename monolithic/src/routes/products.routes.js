import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { requireTransactionPin } from '../middleware/transaction-pin.js';

const router = express.Router();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const id = value => typeof value === 'string' && uuid.test(value);
const money = value => typeof value === 'string' && /^\d{1,15}(?:\.\d{1,3})?$/.test(value);
const currency = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const month = value => typeof value === 'string' && /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(value);
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const categories = ['uncategorised', 'food', 'transport', 'housing', 'other'];
const modes = ['checkout', 'link', 'qr', 'invoice', 'protected_purchase', 'protected_milestone'];
const invalid = res => res.status(400).json({ message: 'Invalid product request' });
const missing = res => res.status(404).json({ message: 'Product resource unavailable' });

const run = handler => async (req, res, next) => {
    try {
        await handler(req, res);
    } catch (error) {
        if (error.code === 'PD003') return missing(res);
        if (error.code === 'PD004') return res.status(409).json({ message: 'Payment unavailable or limit exceeded' });
        if (error.code === '23514' || error.code === '22023') return invalid(res);
        next(error);
    }
};
router.use(['/insights', '/cards', '/pay'], authenticate);

router.get('/insights/monthly/:month', run(async (req, res) => {
    if (!month(req.params.month)) return invalid(res);
    const { rows } = await pool.query('SELECT * FROM public.read_insights($1,$2)',
        [req.user.sub, req.params.month + '-01']);
    res.json({ month: req.params.month, scope: 'banking_outflows', groups: rows });
}));
router.put('/insights/categories/:transaction', run(async (req, res) => {
    const { category } = req.body ?? {};
    if (!id(req.params.transaction) || !categories.includes(category)) return invalid(res);
    const { rows: [result] } = await pool.query('SELECT public.set_insights_category($1,$2,$3) AS changed',
        [req.user.sub, req.params.transaction, category]);
    if (!result.changed) return missing(res);
    res.sendStatus(204);
}));
router.put('/insights/budgets', run(async (req, res) => {
    const { period, currency: code, category, amount } = req.body ?? {};
    if (!month(period) || !currency(code) || !money(amount)
        || ![...categories, 'cash', 'transfer'].includes(category)) return invalid(res);
    await pool.query('SELECT public.set_insights_budget($1,$2,$3,$4,$5)',
        [req.user.sub, period + '-01', code, category, amount]);
    res.sendStatus(204);
}));

router.get('/cards', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.list_simulated_cards($1)', [req.user.sub]);
    res.json({ cards: rows, simulated: true });
}));
router.post('/cards', requireTransactionPin, run(async (req, res) => {
    const { account_id: account, label, spending_limit: limit } = req.body ?? {};
    if (!id(account) || !text(label, 60) || !money(limit)) return invalid(res);
    const { rows: [card] } = await pool.query('SELECT public.create_simulated_card($1,$2,$3,$4) AS id',
        [req.user.sub, account, label, limit]);
    res.status(201).json({ card, simulated: true });
}));
router.patch('/cards/:id', requireTransactionPin, run(async (req, res) => {
    const { status = null, spending_limit: limit = null } = req.body ?? {};
    if (!id(req.params.id) || (status === null && limit === null)
        || (status !== null && !['active', 'frozen', 'closed'].includes(status))
        || (limit !== null && !money(limit))) return invalid(res);
    const { rows: [result] } = await pool.query('SELECT public.update_simulated_card($1,$2,$3,$4) AS changed',
        [req.user.sub, req.params.id, status, limit]);
    if (!result.changed) return missing(res);
    res.sendStatus(204);
}));

const checkoutFields = 'id, merchant_id, currency, amount, mode, created_at, expires_at';
router.get('/pay/intents', run(async (req, res) => {
    const { rows } = await pool.query(`SELECT ${checkoutFields} FROM public.list_pay_checkout_intents($1)`,
        [req.user.sub]);
    res.json({ intents: rows, simulated: true });
}));
router.post('/pay/intents', run(async (req, res) => {
    const { merchant_id: merchant, currency: code, amount, mode } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!id(merchant) || !id(key) || !currency(code) || !money(amount) || !modes.includes(mode)) return invalid(res);
    const { rows: [intent] } = await pool.query(
        `SELECT ${checkoutFields} FROM public.create_pay_checkout_intent($1,$2,$3,$4,$5,$6)`,
        [req.user.sub, merchant, key, code, amount, mode]
    );
    res.json({ intent, simulated: true });
}));
router.get('/pay/intents/:id', run(async (req, res) => {
    if (!id(req.params.id)) return invalid(res);
    const { rows: [intent] } = await pool.query('SELECT * FROM public.read_pay_checkout($1,$2)',
        [req.user.sub, req.params.id]);
    if (!intent) return missing(res);
    res.json({ intent, simulated: true });
}));
router.post('/pay/intents/:id/capture', requireTransactionPin, run(async (req, res) => {
    const { account_id: account, card_id: card = null } = req.body ?? {};
    const key = req.get('Idempotency-Key');
    if (!id(req.params.id) || !id(account) || !id(key) || (card !== null && !id(card))) return invalid(res);
    const { rows: [payment] } = await pool.query('SELECT public.capture_pay_checkout($1,$2,$3,$4,$5) AS id',
        [req.user.sub, req.params.id, account, card, key]);
    res.json({ payment, simulated: true });
}));
router.get('/pay/workspace', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_pay_workspace_with_disputes($1)', [req.user.sub]);
    res.json({ payments: rows, simulated: true });
}));
router.get('/pay/operations', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_pay_operations($1)', [req.user.sub]);
    res.json({ payments: rows, simulated: true });
}));
router.post('/pay/operations/:id/actions', requireTransactionPin, run(async (req, res) => {
    const { action, payout_account_id: account = null, decision_reference: reference = null } = req.body ?? {};
    if (!id(req.params.id) || !['release', 'refund', 'settle'].includes(action)
        || (action === 'settle' ? !id(account) : account !== null)
        || (action === 'release' ? !text(reference, 100) : reference !== null)) return invalid(res);
    const { rows: [result] } = await pool.query('SELECT public.apply_pay_action($1,$2,$3,$4,$5) AS id',
        [req.user.sub, req.params.id, action, account, reference]);
    res.json({ action: result, simulated: true });
}));

const disputeStep = step => run(async (req, res) => {
    const { outcome = null, refund_amount: refund = null } = req.body ?? {};
    if (!id(req.params.id)
        || (step === 'review' ? !['release', 'refund', 'split'].includes(outcome) : outcome !== null)
        || (outcome === 'split' ? !money(refund) : refund !== null)) return invalid(res);
    await pool.query('SELECT public.process_pay_dispute($1,$2,$3,$4,$5)',
        [req.user.sub, req.params.id, step, outcome, refund]);
    res.sendStatus(204);
});
router.post('/pay/operations/:id/dispute/open', disputeStep('open'));
router.post('/pay/operations/:id/dispute/review', disputeStep('review'));
router.post('/pay/operations/:id/dispute/approve', requireTransactionPin, disputeStep('approve'));

router.post('/pay/operations/:id/shipment-evidence', run(async (req, res) => {
    const { reference } = req.body ?? {};
    if (!id(req.params.id) || typeof reference !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(reference)) return invalid(res);
    await pool.query('SELECT public.submit_pay_shipment_evidence($1,$2,$3)', [req.user.sub, req.params.id, reference]);
    res.sendStatus(204);
}));

router.get('/pay/disputes/queue', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_pay_dispute_queue($1)', [req.user.sub]);
    res.set('Cache-Control', 'private, no-store').json({ cases: rows });
}));

router.post('/pay/operations/:id/settled-case', run(async (req, res) => {
    if (!id(req.params.id)) return invalid(res);
    await pool.query('SELECT public.open_settled_pay_case($1,$2)', [req.user.sub, req.params.id]);
    res.sendStatus(204);
}));

const settledRefundStep = step => run(async (req, res) => {
    if (!id(req.params.id)) return invalid(res);
    const { rows: [refund] } = await pool.query('SELECT public.process_settled_pay_refund($1,$2,$3) AS status',
        [req.user.sub, req.params.id, step]);
    res.json(refund);
});
router.post('/pay/operations/:id/settled-refund/authorise', requireTransactionPin, settledRefundStep('authorise'));
router.post('/pay/operations/:id/settled-refund/review', settledRefundStep('review'));
router.post('/pay/operations/:id/settled-refund/approve', requireTransactionPin, settledRefundStep('approve'));

export default router;
