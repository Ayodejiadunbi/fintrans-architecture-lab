import { passwordAllowed } from '../services/password-policy.js';
import express from 'express';
import pool from '../config/database.js';
import bcrypt from 'bcrypt';
import { generateTotpEnrollment, hashTransactionPin, readAuthFactors, verifyTotp } from '../services/auth-factors.service.js';
import registrationRouter, { completeRegistration } from './registration.routes.js';
import { authThrottle, privilegedFixturesEnabled } from '../middleware/auth-throttle.js';

import {
    register,
    login,
    recoverMfa,
    resetPassword,
    requestRecovery
} from '../controllers/auth.controller.js';

import {
    authenticate
} from '../middleware/auth.middleware.js';

const router = express.Router();

// Public routes
router.use('/registration', registrationRouter);
router.post('/register', authThrottle({ scope: 'register-ip', key: req => req.ip }), (req,res) =>
    privilegedFixturesEnabled() && !req.body?.challenge ? register(req,res) : completeRegistration(req,res));
const loginThrottle = [
    authThrottle({ scope: 'login-ip', key: req => req.ip }),
    authThrottle({ scope: 'login-account', key: req =>
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 255) : '' })
];
router.post('/login', loginThrottle, login);
router.post('/mfa/recover', loginThrottle, recoverMfa);
router.post('/password/reset', loginThrottle, resetPassword);
router.post('/recovery/requests',
    authThrottle({ scope: 'recovery-request-ip', key: req => req.ip }),
    authThrottle({ scope: 'recovery-request-account', key: req =>
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 255) : '' }),
    requestRecovery);

router.post('/logout', authenticate, async (req, res, next) => {
    try {
        if (req.user.jti) {
            await pool.query('SELECT public.revoke_auth_session($1,$2)', [req.user.sub, req.user.jti]);
        }
        res.sendStatus(204);
    } catch (error) {
        next(error);
    }
});

// Protected route
router.get('/me', authenticate, (req, res) => {
    res.status(200).json({
        message: 'Authenticated successfully',
        user: req.user
    });
});

const factorThrottle = authThrottle({ scope: 'factor-account', key: req => req.user.sub });

async function reauthenticate(req) {
    const { password } = req.body ?? {};
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72) return false;
    const { rows: [user] } = await pool.query('SELECT password_hash FROM public.users WHERE id = $1 AND is_active',
        [req.user.sub]);
    return Boolean(user && await bcrypt.compare(password, user.password_hash));
}

const factorAction = action => async (req, res, next) => {
    try {
        if (!req.user.jti) return res.status(403).json({ message: 'An active customer session is required' });
        await action(req, res);
    } catch (error) {
        if (error.statusCode === 503) return res.status(503).json({ message: 'Authentication factors unavailable' });
        next(error);
    }
};

router.post('/mfa/enrollment', authenticate, factorThrottle, factorAction(async (req, res) => {
    if (!await reauthenticate(req)) return res.status(403).json({ message: 'Reauthentication required' });
    const { secret, encrypted } = generateTotpEnrollment(req.user.sub);
    const { rows: [result] } = await pool.query('SELECT public.begin_bound_totp_enrollment($1,$2,$3) AS accepted',
        [req.user.sub, req.user.jti, encrypted]);
    if (!result.accepted) return res.status(409).json({ message: 'Authenticator already configured' });
    res.set('Cache-Control', 'no-store').status(201).json({ secret, algorithm: 'SHA1', digits: 6, period: 30 });
}));

router.post('/mfa/enrollment/confirm', authenticate, factorThrottle, factorAction(async (req, res) => {
    const factors = await readAuthFactors(req.user.sub);
    if (!await verifyTotp(req.user.sub, factors, req.body?.otp, { enrollment: true, session: req.user.jti })) {
        return res.status(403).json({ message: 'Authenticator verification failed' });
    }
    res.sendStatus(204);
}));

router.post('/password/change', authenticate, factorThrottle, factorAction(async (req,res) => {
    const { password,new_password:replacement,confirm_password:confirmation,otp } = req.body ?? {};
    if (typeof password!=='string' || Buffer.byteLength(password)>72 || replacement!==confirmation) {
        return res.status(400).json({ message:'Review the password fields' });
    }
    const { rows:[user] } = await pool.query('SELECT full_name,email,password_hash FROM public.users WHERE id=$1 AND is_active',
        [req.user.sub]);
    if (!user || !await bcrypt.compare(password,user.password_hash)) {
        return res.status(403).json({ message:'Reauthentication required' });
    }
    const names = user.full_name.trim().split(/\s+/);
    if (replacement===password || !passwordAllowed(replacement,{ first:names[0],last:names.at(-1),email:user.email })) {
        return res.status(400).json({ message:'Replacement password does not meet the password policy' });
    }
    const factors = await readAuthFactors(req.user.sub);
    if (!factors.totp_enabled || !await verifyTotp(req.user.sub,factors,otp)) {
        return res.status(403).json({ message:'Fresh authenticator verification required' });
    }
    const { rows:[result] } = await pool.query('SELECT public.change_authenticated_password($1,$2,$3) AS changed',
        [req.user.sub,user.password_hash,await bcrypt.hash(replacement,12)]);
    if (!result.changed) return res.status(409).json({ message:'Credentials changed. Sign in again.' });
    res.sendStatus(204);
}));

router.post('/transaction-pin', authenticate, factorThrottle, factorAction(async (req, res) => {
    const { pin, otp } = req.body ?? {};
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
        return res.status(400).json({ message: 'A six-digit transaction PIN is required' });
    }
    if (/^(\d)\1+$/.test(pin) || '0123456789012345'.includes(pin) || '9876543210987654'.includes(pin) ||
        ['121212','123123','112233','654321','159753'].includes(pin)) {
        return res.status(400).json({ message: 'Choose a PIN without a common or repeating pattern' });
    }
    if (!await reauthenticate(req)) return res.status(403).json({ message: 'Reauthentication required' });
    const factors = await readAuthFactors(req.user.sub);
    if (factors.totp_enabled && !await verifyTotp(req.user.sub, factors, otp)) {
        return res.status(403).json({ message: 'Authenticator verification required' });
    }
    const hash = await hashTransactionPin(req.user.sub, pin);
    const { rows: [result] } = await pool.query('SELECT public.set_transaction_pin($1,$2) AS accepted', [req.user.sub, hash]);
    if (!result.accepted) return res.status(409).json({ message: 'Transaction PIN already configured' });
    res.sendStatus(204);
}));

router.get('/onboarding', authenticate, async (req, res, next) => {
    try {
        const { rows: [profile] } = await pool.query('SELECT * FROM public.read_customer_onboarding($1)', [req.user.sub]);
        if (!profile) return res.status(404).json({ message: 'Customer onboarding unavailable' });
        const factors = await readAuthFactors(req.user.sub);
        res.set('Cache-Control', 'private, no-store').json({ ...profile, pin_configured: Boolean(factors.pin_hash) });
    } catch (error) { next(error); }
});

router.post('/onboarding', authenticate, factorThrottle, async (req, res, next) => {
    const { residence, nationality, preferred_name: preferred = '', simulated_acknowledged: acknowledged } = req.body ?? {};
    const country = value => typeof value === 'string' && /^[A-Z]{2}$/.test(value);
    if (!country(residence) || !country(nationality) || acknowledged !== true ||
        typeof preferred !== 'string' || [...preferred.trim()].length > 80 ||
        /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(preferred)) {
        return res.status(400).json({ message: 'Valid country codes and simulated-service acknowledgement required' });
    }
    try {
        const { rows: [result] } = await pool.query('SELECT public.submit_customer_onboarding($1,$2,$3,$4) AS accepted',
            [req.user.sub, residence, nationality, preferred.trim()]);
        if (!result.accepted) return res.status(409).json({ message: 'Customer profile already on file or under review' });
        res.sendStatus(204);
    } catch (error) {
        if (error.code === '22023') return res.status(400).json({ message: 'Country or profile unavailable' });
        next(error);
    }
});

export default router;




