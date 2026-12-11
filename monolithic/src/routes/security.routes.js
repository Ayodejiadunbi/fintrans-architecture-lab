import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
router.use(authenticate);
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
export default router;
