
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import pool from '../config/database.js';
import { readAuthFactors, verifyTotp } from './auth-factors.service.js';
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

// Customer login
export const loginUser = async (email, password, otp) => {

    const user = await findUserByEmail(email);

    const isPasswordValid = await bcrypt.compare(password, user?.password_hash ?? dummyHash);

    if (!user?.is_active || !isPasswordValid) {
        const error = new Error('Invalid email or password');
        error.statusCode = 401;
        throw error;
    }

    const factors = await readAuthFactors(user.id);
    const verified = Boolean(factors.totp_enabled && await verifyTotp(user.id, factors, otp));
    if (factors.totp_enabled && !verified) {
        throw Object.assign(new Error('Authentication factor required'), { statusCode: 401 });
    }

    const session = randomUUID();
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiry = issuedAt + 3600;

    const token = jwt.sign(
        {
            sub: user.id,
            role: user.role,
            mfa: verified,
            iat: issuedAt,
            exp: expiry
        },
        process.env.JWT_SECRET,
        {
            algorithm: 'HS256',
            jwtid: session,
            issuer: 'fintrans',
            audience: 'fintrans-api'
        }
    );

    await pool.query('SELECT public.create_auth_session_with_factor($1,$2,$3,$4)',
        [user.id, session, new Date(expiry * 1000), verified]);
    return {
        token,
        user: {
            id: user.id,
            full_name: user.full_name,
            email: user.email,
            role: user.role
        }
    };
};
