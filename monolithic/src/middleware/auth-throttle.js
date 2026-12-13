import { createHmac } from 'node:crypto';
import pool from '../config/database.js';

export const privilegedFixturesEnabled = () => process.env.NODE_ENV !== 'production'
    && process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES === 'true'
    && ['fintrans_integration_test', 'fintrans_rollback_test'].includes(process.env.DB_NAME);

export function authThrottle({
    scope, key,
    limitMessage = 'Too many authentication attempts',
    unavailableMessage = 'Security verification unavailable'
}) {
    return async (req, res, next) => {
        if (privilegedFixturesEnabled()) return next();

        try {
            const digest = createHmac('sha256', process.env.SECURITY_THROTTLE_KEY ?? process.env.JWT_SECRET)
                .update(scope).update('\0').update(String(key(req))).digest('hex');
            const { rows: [result] } = await pool.query(
                'SELECT public.consume_security_budget($1,$2) AS retry_after', [scope, digest]
            );
            if (result.retry_after > 0) {
                return res.set('Retry-After', String(result.retry_after))
                    .status(429).json({ message: limitMessage });
            }
            next();
        } catch {
            // Sensitive operations fail closed if shared enforcement is unavailable.
            return res.status(503).json({ message: unavailableMessage });
        }
    };
}
