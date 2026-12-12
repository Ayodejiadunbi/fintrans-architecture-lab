import express from 'express';
import pool from '../config/database.js';
import { authThrottle } from '../middleware/auth-throttle.js';
import { readAuthFactors, verifyTotp } from '../services/auth-factors.service.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
router.use(authenticate);
router.get('/login-history', async (req,res) => {
    const { rows } = await pool.query('SELECT * FROM public.list_security_login_history($1)',[req.user.sub]);
    res.set('Cache-Control','private, no-store').json({ events:rows });
});
router.get('/sessions', async (req, res, next) => {
    try {
        const { rows } = await pool.query('SELECT * FROM public.list_security_sessions($1)', [req.user.sub]);
        res.set('Cache-Control', 'no-store').json({
            sessions: rows.map(row => ({ ...row, current: row.id === req.user.jti }))
        });
    } catch (error) {
        next(error);
    }
});
router.delete('/sessions/:id', async (req, res, next) => {
    try {
        if (!uuid.test(req.params.id) && req.params.id !== 'all') {
            return res.status(404).json({ message: 'Session unavailable' });
        }
        await pool.query('SELECT public.revoke_security_sessions($1,$2)',
            [req.user.sub, req.params.id === 'all' ? null : req.params.id]);
        res.sendStatus(204);
    } catch (error) {
        next(error);
    }
});
const freezeThrottle = authThrottle({ scope: 'factor-account', key: req => req.user.sub });

router.put('/accounts/:id/freeze', freezeThrottle, async (req, res, next) => {
    const { frozen, otp } = req.body ?? {};
    if (!uuid.test(req.params.id) || typeof frozen !== 'boolean' || typeof otp !== 'string') {
        return res.status(400).json({ message: 'Invalid account freeze request' });
    }
    if (!req.user.jti || req.user.mfa !== true) {
        return res.status(403).json({ message: 'Fresh multi-factor authentication required' });
    }
    try {
        const factors = await readAuthFactors(req.user.sub);
        if (!await verifyTotp(req.user.sub, factors, otp)) {
            return res.status(403).json({ message: 'Fresh multi-factor authentication required' });
        }
        const { rows: [state] } = await pool.query(
            'SELECT * FROM public.set_customer_account_freeze($1,$2,$3,$4)',
            [req.user.sub, req.user.jti, req.params.id, frozen]);
        res.set('Cache-Control', 'no-store').json(state);
    } catch (error) {
        if (error.code === 'AF002') return res.status(404).json({ message: 'Account unavailable' });
        if (error.statusCode === 503) return res.status(503).json({ message: 'Authentication factors unavailable' });
        next(error);
    }
});
export default router;
