import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const validId = value => typeof value === 'string' && uuid.test(value);
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const categories = ['general', 'payment', 'complaint', 'fraud', 'escalation'];
const guidance = new Map([
    ['accounts', 'Use the account view to check balances and manage your accounts.'],
    ['transactions', 'Open your transaction history and select the transaction for its recorded status.'],
    ['transfers', 'Open your remittance history for the latest recorded transfer status.'],
    ['rates', 'Request a fresh FX quotation to see the published exchange rate, fee and expiry.'],
    ['receipts', 'Open a completed transaction to view its receipt reference.'],
    ['cards', 'Use the card controls for your own simulated cards.'],
    ['security', 'Use the Security Centre to review or revoke active sessions.'],
    ['support', 'Open a support case for a human review.']
]);

const run = handler => async (req, res, next) => {
    try {
        await handler(req, res);
    } catch (error) {
        if (error.code === 'SP003') return res.status(404).json({ message: 'Support resource unavailable' });
        next(error);
    }
};
const invalid = res => res.status(400).json({ message: 'Invalid support request' });
const contacts = {
    email: 'SUPPORT_EMAIL', telephone: 'SUPPORT_TELEPHONE', website: 'SUPPORT_WEBSITE'
};
router.use(authenticate);
router.get('/channels', (_req, res) => res.json({
    delivery: 'simulated',
    channels: Object.fromEntries(Object.entries(contacts).map(([name, key]) => [name, process.env[key] || null]))
}));
router.post('/assistant', (req, res) => {
    const { topic } = req.body ?? {};
    const answer = typeof topic === 'string' ? guidance.get(topic) : undefined;
    // This simulator uses curated, read-only guidance and has no access to
    // customer data, free-form prompts, external tools or payment actions.
    res.json({ simulated: true, answer: answer ?? 'Open a support case for a human review.',
        source: 'curated_support_guidance', humanEscalation: !answer });
});
router.get('/cases', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_support_cases($1)', [req.user.sub]);
    res.json({ cases: rows });
}));
router.get('/queue', run(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM public.read_support_cases($1,NULL,TRUE)', [req.user.sub]);
    res.json({ cases: rows });
}));
router.post('/cases', run(async (req, res) => {
    const { category, subject, message, transaction_id: transaction = null } = req.body ?? {};
    if (!categories.includes(category) || !text(subject, 120) || !text(message, 2000)
        || (transaction !== null && !validId(transaction))) return invalid(res);
    const { rows: [result] } = await pool.query('SELECT public.open_support_case($1,$2,$3,$4,$5) AS id',
        [req.user.sub, category, subject, message, transaction]);
    res.status(201).json({ case: result });
}));
router.get('/cases/:id', run(async (req, res) => {
    if (!validId(req.params.id)) return invalid(res);
    const values = [req.user.sub, req.params.id];
    const { rows: [owned] } = await pool.query('SELECT * FROM public.read_support_cases($1,$2)', values);
    const visible = owned ?? (await pool.query('SELECT * FROM public.read_support_cases($1,$2,TRUE)', values)).rows[0];
    if (!visible) return res.status(404).json({ message: 'Support resource unavailable' });
    const { rows: messages } = await pool.query('SELECT * FROM public.read_support_messages($1,$2)', values);
    res.json({ case: visible, messages });
}));
router.post('/cases/:id/actions', run(async (req, res) => {
    const { action, message = null } = req.body ?? {};
    if (!validId(req.params.id) || !['claim', 'resolve', 'reopen', 'reply', 'note'].includes(action)
        || (['reply', 'note'].includes(action) && !text(message, 2000))) return invalid(res);
    await pool.query('SELECT public.update_support_case($1,$2,$3,$4)', [req.user.sub, req.params.id, action, message]);
    res.sendStatus(204);
}));
export default router;
