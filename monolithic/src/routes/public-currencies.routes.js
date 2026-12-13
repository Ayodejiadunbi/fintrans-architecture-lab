import { Router } from 'express';
import pool from '../config/database.js';
import { authThrottle } from '../middleware/auth-throttle.js';

const router = Router();
const unavailableMessage = 'Currency catalogue unavailable';
const throttle = authThrottle({
    scope: 'public-currencies-ip',
    key: req => req.ip,
    limitMessage: 'Too many requests',
    unavailableMessage
});

router.get('/', throttle, async (req, res) => {
    if (Object.keys(req.query).length || req.get('Transfer-Encoding') ||
        (req.get('Content-Length') ?? '0') !== '0') {
        return res.status(400).json({ message: 'This endpoint accepts no query parameters or request body' });
    }

    try {
        const { rows } = await pool.query(
            `SELECT code, name, decimal_places
             FROM public.currencies
             WHERE is_active
             ORDER BY code`
        );
        return res.json({ currencies: rows });
    } catch (error) {
        console.error('Currency catalogue read failed', { code: error.code });
        return res.status(503).json({ message: unavailableMessage });
    }
});

router.all('/', (_req, res) => {
    res.set('Allow', 'GET, HEAD').status(405).json({ message: 'Method not allowed' });
});

export default router;
