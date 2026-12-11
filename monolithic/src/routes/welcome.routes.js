import { loadCalendarRelease } from '../services/welcome-calendar.mjs';
import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = express.Router();
router.use(authenticate);

function validZone(zone) {
    if (zone === null) return true;
    if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{0,99}$/.test(zone)) return false;
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; }
    catch { return false; }
}

function validBirthday(value) {
    if (typeof value !== 'string' || !/^\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date('2000-' + value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(5, 10) === value;
}

const cleanName = value => typeof value === 'string' && value === value.trim() &&
    [...value].length <= 80 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);

router.get('/calendar', async (_req, res, next) => {
    try {
        const calendar = await loadCalendarRelease(process.env.FINTRANS_WELCOME_CALENDAR_FILE);
        res.set('Cache-Control', 'private, no-store');
        if (!calendar) return res.sendStatus(204);
        res.json(calendar);
    } catch (error) { next(error); }
});
router.get('/profile', async (req, res, next) => {
    try {
        const { rows: [row] } = await pool.query('SELECT public.read_welcome_profile($1) AS profile', [req.user.sub]);
        res.set('Cache-Control', 'private, no-store').json(row.profile ?? {});
    } catch (error) { next(error); }
});
router.get('/countries', async (_req, res, next) => {
    try {
        const { rows } = await pool.query('SELECT code,name FROM public.countries WHERE is_active ORDER BY name');
        res.json({ countries: rows });
    } catch (error) { next(error); }
});
router.put('/preferences', async (req, res, next) => {
    const { preferredName = '', firstName = '', locale = 'en', country = null, region = null,
        zone = null, publicHolidays = true, cultural = false, religious = false, birthday = false,
        birthdayDate = null, anniversary = false } = req.body ?? {};
    if (!cleanName(preferredName) || !cleanName(firstName) || !['en','fr','es'].includes(locale) ||
        !validZone(zone) || (country !== null && (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country))) ||
        (region !== null && (!country || typeof region !== 'string' ||
            !/^[A-Z]{2}-[A-Z0-9]{1,6}$/.test(region) || !region.startsWith(country + '-'))) ||
        ![publicHolidays,cultural,religious,birthday,anniversary].every(value => typeof value === 'boolean') ||
        (birthday && !validBirthday(birthdayDate))) {
        return res.status(400).json({ message: 'Invalid welcome preferences' });
    }
    try {
        const settings = { preferredName, firstName, locale, region, zone, publicHolidays, cultural, religious,
            birthday, birthdayDate: birthday ? birthdayDate : null, anniversary };
        const { rows: [row] } = await pool.query(
            'SELECT public.save_welcome_preferences($1,$2,$3) AS saved', [req.user.sub, country, settings]);
        if (!row.saved) return res.status(400).json({ message: 'Welcome preferences unavailable' });
        res.sendStatus(204);
    } catch (error) { next(error); }
});
export default router;
