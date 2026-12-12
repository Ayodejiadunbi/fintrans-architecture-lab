import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js/max';

export const registrationId = value => typeof value === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const channelValid = value => value === 'email' || value === 'mobile';
const countries = /^[A-Z]{2}$/;
const namePattern = /^[\p{L}\p{M}]+(?:[\p{Zs}'’\p{Pd}][\p{L}\p{M}]+)*$/u;
const postalRules = {
    GB: /^(?:GIR ?0AA|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})$/i,
    US: /^\d{5}(?:-\d{4})?$/,
    CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i
};
function key(label) {
    const root = process.env.REGISTRATION_SECRET;
    if (!/^[0-9a-f]{64}$/i.test(root ?? '')) throw Object.assign(new Error('Registration unavailable'), { statusCode: 503 });
    return createHmac('sha256', Buffer.from(root, 'hex')).update(label).digest();
}

export const codeDigest = (id, channel, code) => createHmac('sha256', key('code-v1'))
    .update(JSON.stringify([id, channel, code])).digest('hex');
export const phoneDigest = phone => createHmac('sha256', key('phone-v1')).update(phone).digest('hex');
export const generateCode = () => String(randomInt(0, 1000000)).padStart(6, '0');

export function sealProfile(id, profile) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key('draft-v1'), iv);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(profile),'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function openProfile(id, sealed) {
    const data = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key('draft-v1'), data.subarray(0,12));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(data.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8'));
}

export function normalizeRegistrationPhone(value, country, dialCode, mobileOnly = false) {
    if (typeof value !== 'string' || !/^(?:\+|00)?[0-9\p{Zs}().-]+$/u.test(value)) return null;
    if (country && !isSupportedCountry(country)) return null;
    const expected = country ? '+' + getCountryCallingCode(country) : dialCode;
    if (!/^\+[1-9]\d{0,2}$/.test(expected ?? '') || (dialCode && expected !== dialCode)) return null;
    const international = value.replace(/^00/, '+');
    const candidate = international.startsWith('+') || country ? international : expected + international;
    const phone = parsePhoneNumberFromString(candidate, { defaultCountry: country || undefined, extract: false });
    if (!phone?.isValid() || '+' + phone.countryCallingCode !== expected || (country && phone.country !== country) ||
        (mobileOnly && !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType()))) return null;
    return phone.number;
}

const registrationGroups = [
    ['first','middle','last','birth_date'],
    ['email','dial_code','phone_country','mobile','additional_country','additional_phone','additional_type','residence','nationality'],
    ['street','unit','city','region','postal'],
    ['employment','source_of_funds','purpose','tax_country']
];

export function validatePersonalProfile(body, now = new Date(), step = null) {
    const fields = {};
    const names = step === null ? registrationGroups.flat() : registrationGroups[step];
    if (!names) return { field: 'step' };
    for (const name of names) {
        const value = body?.[name] ?? '';
        if (typeof value !== 'string' || value.length > 255 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) return { field:name };
        fields[name] = value.trim();
    }
    if (step===0 || step===null) {
        for (const field of ['first','middle','last']) {
            if (field === 'middle' && !fields.middle) continue;
            if (!namePattern.test(fields[field]) || [...fields[field]].length > 60) return { field };
        }
        if ([fields.first, fields.middle, fields.last].filter(Boolean).join(' ').length > 150) return { field: 'last' };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.birth_date)) return { field: 'birth_date' };
        const birth = new Date(fields.birth_date + 'T00:00:00Z');
        if (!Number.isFinite(+birth) || birth.toISOString().slice(0,10) !== fields.birth_date) return { field:'birth_date' };
        const today = now.toISOString().slice(0,10);
        const years = now.getUTCFullYear() - birth.getUTCFullYear();
        const age = years - Number(today.slice(5) < fields.birth_date.slice(5));
        if (age < 18 || age > 120) return { field:'birth_date' };
    }
    if (step===1 || step===null) {
        fields.email = fields.email.toLowerCase();
        if (
            fields.email.length > 254 ||
            !/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(fields.email) ||
            fields.email.split('@')[0].length > 64
        ) {
            return { field: 'email' };
        }
        const mobile = normalizeRegistrationPhone(fields.mobile, fields.phone_country, fields.dial_code, true);
        if (!mobile) return { field:'mobile' };
        fields.mobile = mobile;
        if (fields.additional_type || fields.additional_country || fields.additional_phone) {
            if (!['mobile','home','work','other'].includes(fields.additional_type)) return { field:'additional_type' };
            if (!isSupportedCountry(fields.additional_country)) return { field:'additional_country' };
            const extra = normalizeRegistrationPhone(fields.additional_phone, fields.additional_country, '', fields.additional_type==='mobile');
            if (!extra || extra===mobile) return { field:'additional_phone' };
            fields.additional_phone = extra;
        }
        for (const name of ['residence','nationality']) if (!countries.test(fields[name])) return { field:name };
    }
    if (step===2 || step===null) {
        const residence = body?.residence;
        if (typeof residence!=='string' || !countries.test(residence)) return { field:'residence' };
        for (const name of ['street','city']) if (!fields[name]) return { field:name };
        if (Object.hasOwn(postalRules,residence) && !postalRules[residence].test(fields.postal)) return { field:'postal' };
        if (['US','CA'].includes(residence) && !fields.region) return { field:'region' };
    }
    if (step===3 || step===null) {
        for (const name of ['employment','source_of_funds','purpose']) if (!fields[name]) return { field:name };
        if (!countries.test(fields.tax_country)) return { field:'tax_country' };
    }
    if (step===null && (body?.simulator_acknowledged !== true || body?.account_type !== 'personal')) {
        return { field:'simulator_acknowledged' };
    }
    return { profile: fields };
}

let mailpitTransport;

export async function deliverRegistrationCode(channel, profile, code) {
    const mobileMailbox = process.env.REGISTRATION_SIMULATED_MOBILE_MAILBOX;
    const port = Number(process.env.REGISTRATION_MAILPIT_PORT);
    // The development adapter can connect only to a loopback SMTP listener.
    if (process.env.NODE_ENV === 'production' || !Number.isInteger(port) || port < 1024 || port > 65535 ||
        !/^[a-z0-9._-]+@example\.invalid$/i.test(mobileMailbox ?? '')) {
        throw Object.assign(new Error('Registration delivery unavailable'), { statusCode:503 });
    }
    mailpitTransport ??= nodemailer.createTransport({
    host: '127.0.0.1',
    port,
    secure: false,
    ignoreTLS: true,
    pool: true,
    maxConnections: 1,
    maxRequeues: 0,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true
});
    await mailpitTransport.sendMail({
        from: 'FinTrans Simulator <verification@example.invalid>',
        to: channel === 'mobile' ? mobileMailbox : profile.email,
        subject: channel === 'mobile' ? 'FinTrans simulated mobile verification' : 'FinTrans email verification',
        text: `Your FinTrans verification code is ${code}. It expires in 10 minutes.`
    });
}
