
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import pool from '../config/database.js';
import { readAuthFactors, recoveryDigest, verifyTotp } from './auth-factors.service.js';
import jwt from 'jsonwebtoken';

import {
    findUserByEmail,
    createUser
} from '../models/user.model.js';

// Customer registration
export const registerUser = async (fullName, email, password) => {

    const existingUser = await findUserByEmail(email);

    if (existingUser) {
        const error = new Error('Email already registered');
        error.statusCode = 409;
        throw error;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    return await createUser(
        fullName,
        email,
        passwordHash
    );
};

// Equalise the expensive password check for missing and disabled accounts.
const dummyHash = await bcrypt.hash(randomUUID(), 12);

const invalidCredentials = () => Object.assign(new Error('Invalid credentials'), { statusCode: 401 });

async function verifyPassword(email, password) {
    const user = await findUserByEmail(email);
    const valid = await bcrypt.compare(password, user?.password_hash ?? dummyHash);
    if (!user?.is_active || !valid) throw invalidCredentials();
    return user;
}

async function issueSession(user, verified, persist, durationSeconds = 3600) {
    const session = randomUUID();
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiry = issuedAt + durationSeconds;
    const token = jwt.sign(
        { sub: user.id, role: user.role, mfa: verified, iat: issuedAt, exp: expiry },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', jwtid: session, issuer: 'fintrans', audience: 'fintrans-api' }
    );

    const { rows: [result] } = await persist(session, new Date(expiry * 1000));
    if (!result.accepted) throw invalidCredentials();

    return {
        token,
        mfa_enrollment_required: !verified,
        user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role }
    };
}

export async function loginUser(email, password, otp) {
    const user = await verifyPassword(email, password);
    const factors = await readAuthFactors(user.id);
    const verified = Boolean(factors.totp_enabled && await verifyTotp(user.id, factors, otp));
    if (factors.totp_enabled && !verified) throw invalidCredentials();

    return issueSession(user, verified, (session, expiry) =>
        pool.query('SELECT public.issue_bound_auth_session($1,$2,$3,$4,$5) AS accepted',
            [user.id, session, expiry, verified ? factors.encrypted_totp : null, user.password_hash]),
    verified ? 3600 : 600);
}

export async function recoverAuthenticator(email, password, code) {
    const user = await verifyPassword(email, password);
    return issueSession(user, false, (session, expiry) =>
        pool.query('SELECT public.recover_totp($1,$2,$3,$4,$5) AS accepted',
            [user.id, recoveryDigest(code), session, expiry, user.password_hash]), 600);
}

export async function resetReviewedPassword(email, code, password) {
    const user = await findUserByEmail(email);
    // Perform the same expensive work whether or not the account exists.
    const hash = await bcrypt.hash(password, 12);
    if (!user?.is_active) return false;
    const { rows: [result] } = await pool.query('SELECT public.apply_reviewed_password_reset($1,$2,$3) AS accepted',
        [user.id, recoveryDigest(code), hash]);
    return result.accepted;
}
