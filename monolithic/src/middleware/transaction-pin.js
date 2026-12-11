import { authThrottle, privilegedFixturesEnabled } from './auth-throttle.js';
import { compareTransactionPin, readAuthFactors } from '../services/auth-factors.service.js';

const financialRate = authThrottle({ scope: 'financial-account', key: req => req.user.sub });
const attempt = authThrottle({ scope: 'pin-account', key: req => req.user.sub });

const verifyPin = async (req, res, next) => {
    try {
        const { pin_hash: hash } = await readAuthFactors(req.user.sub);
        if (!hash) {
            if (!privilegedFixturesEnabled() || process.env.AUTH_REQUIRE_TRANSACTION_PIN === 'true') {
                return res.status(403).json({ message: 'Transaction PIN enrollment required' });
            }
            return next();
        }
        attempt(req, res, async () => {
            try {
                const pin = req.get('X-Transaction-Pin');
                if (!/^\d{6}$/.test(pin ?? '') || !await compareTransactionPin(req.user.sub, pin, hash)) {
                    return res.status(403).json({ message: 'Transaction verification required' });
                }
                next();
            } catch (error) {
                next(error);
            }
        });
    } catch (error) {
        next(error);
    }
};

export const requireTransactionPin = [financialRate, verifyPin];
