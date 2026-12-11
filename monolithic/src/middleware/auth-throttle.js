import { createHash } from 'node:crypto';

export function authThrottle({ windowMs, limit, key }) {
    const attempts = new Map();
    let cleanAfter = 0;

    return (req, res, next) => {
        if (process.env.NODE_ENV !== 'production'
            && process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES === 'true'
            && ['fintrans_integration_test', 'fintrans_rollback_test'].includes(process.env.DB_NAME)) return next();

        const now = Date.now();
        if (now >= cleanAfter) {
            for (const [entry, record] of attempts) {
                if (record.reset <= now) attempts.delete(entry);
            }
            cleanAfter = now + windowMs;
        }

        const id = createHash('sha256').update(String(key(req))).digest('hex');
        let attempt = attempts.get(id);
        if (!attempt || attempt.reset <= now) {
            if (attempts.size >= 10_000 && !attempt) {
                return res.set('Retry-After', String(Math.ceil(windowMs / 1000)))
                    .status(429).json({ message: 'Too many authentication attempts' });
            }
            attempt = { count: 0, reset: now + windowMs };
            attempts.set(id, attempt);
        }

        attempt.count++;
        if (attempt.count > limit) {
            return res.set('Retry-After', String(Math.max(1, Math.ceil((attempt.reset - now) / 1000))))
                .status(429).json({ message: 'Too many authentication attempts' });
        }
        next();
    };
}
