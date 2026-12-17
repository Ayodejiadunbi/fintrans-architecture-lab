import { getCountryCallingCode, isSupportedCountry } from 'libphonenumber-js/max';
import { lookupRegistrationAddress } from '../services/registration-address.js';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import pool from '../config/database.js';
import { authThrottle } from '../middleware/auth-throttle.js';
import { channelValid, codeDigest, deliverRegistrationCode, generateCode, openProfile,
    phoneDigest, registrationId, sealProfile, validatePersonalProfile } from '../services/personal-registration.js';
import { passwordAllowed } from '../services/password-policy.js';

const router = Router();
const rateLimit = authThrottle({ scope: 'register-ip', key: req => req.ip });
router.use((_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
const invalid = (res, field) => res.status(400).json({ field, message: 'Review the highlighted registration detail' });

router.get('/countries', rateLimit, async (_req,res) => {
    const { rows } = await pool.query('SELECT code,name FROM public.countries WHERE is_active ORDER BY name');
    res.json({ countries: rows.map(row => ({...row,
        dial_code: isSupportedCountry(row.code) ? '+' + getCountryCallingCode(row.code) : null })) });
});

router.post('/validate-step', rateLimit, (req,res) => {
    const step = req.body?.step;
    if (!Number.isInteger(step) || step<0 || step>3) return invalid(res,'step');
    const { field } = validatePersonalProfile(req.body,new Date(),step);
    if (field) return invalid(res,field);
    res.sendStatus(204);
});

router.post('/address-lookup', rateLimit, (req,res) => {
    const { country, postcode } = req.body ?? {};
    if (typeof country!=='string' || !/^[A-Z]{2}$/.test(country) ||
        typeof postcode!=='string' || !/^[a-z0-9 -]{2,12}$/i.test(postcode.trim())) return invalid(res,'postal');
    res.json(lookupRegistrationAddress(country,postcode));
});

router.post('/drafts', rateLimit, async (req,res) => {
    const { field, profile } = validatePersonalProfile(req.body);
    if (field) return invalid(res,field);
    const checked = await pool.query('SELECT code FROM public.countries WHERE code=ANY($1::text[]) AND is_active',
        [[profile.residence,profile.nationality,profile.tax_country]]);
    const available = new Set(checked.rows.map(row => row.code));
    const unknown = ['residence','nationality','tax_country'].find(name => !available.has(profile[name]));
    if (unknown) return invalid(res,unknown);
    const id = randomUUID();
    try {
        await pool.query('SELECT public.start_personal_registration($1,$2,$3,$4)',
            [id,profile.email,phoneDigest(profile.mobile),sealProfile(id,profile)]);
        res.status(201).json({ id });
    } catch (error) {
        if (error.statusCode===503) return res.status(503).json({ message:'Registration unavailable' });
        throw error;
    }
});

async function storedDraft(id) {
    const { rows:[draft] } = await pool.query('SELECT * FROM public.read_personal_registration($1)',[id]);
    return draft;
}

router.get('/drafts/:id', rateLimit, async (req,res) => {
    if (!registrationId(req.params.id)) return res.sendStatus(404);
    const draft = await storedDraft(req.params.id);
    if (!draft) return res.sendStatus(404);
    res.json({ email_verified:draft.email_verified, mobile_verified:draft.mobile_verified });
});

router.post('/drafts/:id/:channel/send', rateLimit, async (req,res) => {
    const { id,channel } = req.params;
    if (!registrationId(id) || !channelValid(channel)) return invalid(res,'code');
    const draft = await storedDraft(id);
    if (!draft) return res.sendStatus(404);
    if (process.env.NODE_ENV==='production') return res.status(503).json({ message:'Development verification delivery is unavailable' });
    const code = generateCode();
    const { rows:[result] } = await pool.query('SELECT public.issue_registration_challenge($1,$2,$3) AS issued',
        [id,channel,codeDigest(id,channel,code)]);
    if (!result.issued) {
        console.warn('Registration challenge issuance declined', {
            channel,
            status: 429
        });
        return res.status(429).set('Retry-After','60').json({
            message:'Verification send is temporarily unavailable'
        });
    }
    try {
        await deliverRegistrationCode(channel,openProfile(id,draft.envelope),code);
    } catch (error) {
        console.warn('Registration delivery failed', { channel, code: error.code ?? 'UNAVAILABLE' });
        return res.status(503).json({ message:'Verification delivery unavailable. Please retry after the cooldown.' });
    }
    res.status(202).json({ message:'Verification requested' });
});

router.post('/drafts/:id/:channel/verify', rateLimit, async (req,res) => {
    const { id,channel } = req.params;
    const { code } = req.body ?? {};
    if (!registrationId(id) || !channelValid(channel) || typeof code!=='string' || !/^\d{6}$/.test(code)) {
        return invalid(res,'code');
    }
    const { rows:[result] } = await pool.query('SELECT public.check_registration_challenge($1,$2,$3) AS accepted',
        [id,channel,codeDigest(id,channel,code)]);
    if (!result.accepted) return res.status(400).json({ message:'Code is invalid, expired or exhausted' });
    res.sendStatus(204);
});

export async function completeRegistration(req,res) {
    const { challenge:id,password,confirm_password:confirmation } = req.body ?? {};
    if (!registrationId(id)) return res.status(403).json({ message:'Verified contacts are required' });
    const draft = await storedDraft(id);
    if (!draft?.email_verified || !draft.mobile_verified) return res.status(403).json({ message:'Verified contacts are required' });
    const profile = openProfile(id,draft.envelope);
    if (password!==confirmation || !passwordAllowed(password,profile)) return invalid(res,'password');
    const name = [profile.first,profile.middle,profile.last].filter(Boolean).join(' ');
    const hash = await bcrypt.hash(password,12);
    // A valid verification finishes generically even if the email already belongs to an account.
    await pool.query('SELECT public.complete_personal_registration($1,$2,$3,$4,$5)',
        [id,name,hash,profile.residence,profile.nationality]);
    res.status(202).json({ message:'You can proceed to sign in or request supervised recovery' });
}
export default router;
