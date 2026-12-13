import bcrypt from 'bcrypt';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import pool from '../config/database.js';

function factorKey(hex = process.env.AUTH_FACTOR_KEY) {
    if (!/^[a-f0-9]{64}$/i.test(hex ?? '')) {
        throw Object.assign(new Error('Authentication factors unavailable'), { statusCode: 503 });
    }
    return Buffer.from(hex, 'hex');
}

export async function readAuthFactors(userId) {
    const { rows: [value] } = await pool.query('SELECT * FROM public.read_auth_factors($1)', [userId]);
    return value ?? {};
}

export function generateTotpEnrollment(userId, key) {
    const secret = randomBytes(20);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', factorKey(key), iv);
    cipher.setAAD(Buffer.from(userId));
    const payload = Buffer.concat([cipher.update(secret), cipher.final()]);
    // Base32 encodes five bits at a time. Twenty bytes require no padding.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits = [...secret].map(byte => byte.toString(2).padStart(8, '0')).join('');
    const printable = bits.match(/.{5}/g).map(chunk => alphabet[parseInt(chunk, 2)]).join('');
    return { secret: printable, encrypted: Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64') };
}

export async function verifyTotp(userId, factors, code, { enrollment = false, session } = {}) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !factors.encrypted_totp
        || Boolean(factors.totp_enabled) === enrollment) return false;

    const counter = matchingTotpCounter(userId, factors.encrypted_totp, code);
    if (counter === null) return false;
    const { rows: [result] } = enrollment
        ? await pool.query('SELECT public.confirm_bound_totp_enrollment($1,$2,$3,$4) AS accepted',
            [userId, session, factors.encrypted_totp, counter])
        : await pool.query('SELECT public.consume_login_totp($1,$2,$3) AS accepted',
            [userId, factors.encrypted_totp, counter]);
    return result.accepted;
}

export function matchingTotpCounter(userId, encrypted, code, key) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
    const stored = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', factorKey(key), stored.subarray(0, 12));
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(stored.subarray(12, 28));
    const secret = Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]);
    const current = Math.floor(Date.now() / 30_000);

    for (const counter of [current, current - 1, current + 1]) {
        const message = Buffer.alloc(8);
        message.writeBigUInt64BE(BigInt(counter));
        const digest = createHmac('sha1', secret).update(message).digest();
        const offset = digest[digest.length - 1] & 15;
        const candidate = String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
        if (!timingSafeEqual(Buffer.from(code), Buffer.from(candidate))) continue;
        return counter;
    }
    return null;
}

const pinInput = (userId, pin) => createHmac('sha256', factorKey()).update(`pin:${userId}:${pin}`).digest('base64');
export const hashTransactionPin = (userId, pin) => bcrypt.hash(pinInput(userId, pin), 12);
export const compareTransactionPin = (userId, pin, hash) => bcrypt.compare(pinInput(userId, pin), hash);

export const recoveryDigest = code => createHash('sha256').update(code).digest('hex');
