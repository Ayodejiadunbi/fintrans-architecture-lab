import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
router.use(authenticate);
const valid = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const preference = async (user, currency = null) => (await pool.query(
    'SELECT public.dashboard_currency($1,$2) AS reporting_currency', [user, currency]
)).rows[0].reporting_currency;

const handle = fn => async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store').json(await fn(req));
    } catch (error) {
        if (error.code === '22023') return res.status(400).json({ message: 'Unsupported reporting currency' });
        next(error);
    }
};
router.get('/preferences', handle(async req => ({ reporting_currency: await preference(req.user.sub) })));
router.put('/preferences', handle(async req => {
    const currency = req.body?.reporting_currency;
    if (!valid(currency)) throw Object.assign(new Error('Invalid currency'), { code: '22023' });
    return { reporting_currency: await preference(req.user.sub, currency) };
}));
router.get('/portfolio', handle(async req => {
    const currency = req.query.reporting_currency ?? await preference(req.user.sub);
    if (!valid(currency)) throw Object.assign(new Error('Invalid currency'), { code: '22023' });
    return (await pool.query('SELECT public.dashboard_portfolio($1,$2) AS portfolio', [req.user.sub, currency])).rows[0].portfolio;
}));
export default router;
