import jwt from 'jsonwebtoken';
import pool from '../config/database.js';
import { privilegedFixturesEnabled } from './auth-throttle.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const enrollmentRoutes = new Set([
    'GET /api/auth/me',
    'POST /api/auth/logout',
    'POST /api/auth/mfa/enrollment',
    'POST /api/auth/mfa/enrollment/confirm'
]);
const bearer = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export const authenticate = async (req, res, next) => {
    const match = req.headers.authorization?.match(bearer);
    if (!match) return res.status(401).json({ message: 'Authentication token required' });

    let claims;
    try {
        claims = jwt.verify(match[1], process.env.JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: 'fintrans',
            audience: 'fintrans-api',
            maxAge: '1h'
        });
        const fixtureToken = privilegedFixturesEnabled() && claims.jti === undefined;
        if (typeof claims.sub !== 'string' || !uuid.test(claims.sub) || !Number.isInteger(claims.exp)
            || (!fixtureToken && (typeof claims.jti !== 'string' || !uuid.test(claims.jti)))) {
            return res.status(401).json({ message: 'Invalid or expired token' });
        }
    } catch {
        return res.status(401).json({ message: 'Invalid or expired token' });
    }

    try {
        const { rows } = await pool.query('SELECT role FROM public.read_auth_identity($1,$2)',
            [claims.sub, claims.jti ?? null]);
        if (!rows.length) return res.status(401).json({ message: 'Invalid or expired token' });
        const route = req.method + ' ' + (req.baseUrl + req.path).replace(/\/$/, '');
        if ((!privilegedFixturesEnabled() || process.env.AUTH_REQUIRE_MFA === 'true') && claims.mfa !== true && !enrollmentRoutes.has(route)) {
            return res.status(403).json({ message: 'Multi-factor authentication required' });
        }

        req.user = { ...claims, role: rows[0].role };
        next();
    } catch (error) {
        next(error);
    }
};
