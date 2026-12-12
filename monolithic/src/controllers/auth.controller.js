import { passwordAllowed } from '../services/password-policy.js';
import { findUserByEmail } from '../models/user.model.js';
import pool from '../config/database.js';

import {
    registerUser,
    loginUser,
    recoverAuthenticator,
    resetReviewedPassword
} from '../services/auth.service.js';


// CUSTOMER REGISTRATION

export const register = async (req, res) => {
    try {
        const {
            full_name,
            email,
            password
        } = req.body ?? {};

        // Validate required fields
        if (
            typeof full_name !== 'string' ||
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !full_name.trim() ||
            !email.trim()
        ) {
            return res.status(400).json({
                message: 'All fields are required'
            });
        }

        const fullName = full_name.trim();
        const normalizedEmail = email.trim().toLowerCase();

        // Validate name and email
        if (
            fullName.length > 150 ||
            normalizedEmail.length > 255 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
        ) {
            return res.status(400).json({
                message: 'Invalid name or email address'
            });
        }

        // Validate password
        if (
            password.length < 12 ||
            Buffer.byteLength(password, 'utf8') > 72
        ) {
            return res.status(400).json({
                message: 'Password must have at least 12 characters and no more than 72 bytes'
            });
        }

        // Register customer
        const user = await registerUser(
            fullName,
            normalizedEmail,
            password
        );

        return res.status(201).json({
            message: 'User registered successfully',
            user
        });

    } catch (error) {

        if (
            error.statusCode === 409 ||
            error.code === '23505'
        ) {
            return res.status(409).json({
                message: 'Email already registered'
            });
        }

        console.error('Registration error:', { code: error.code });

        return res.status(500).json({
            message: 'Internal server error'
        });
    }
};


// CUSTOMER LOGIN

export const login = async (req, res) => {
    try {
        const { email, password, otp } = req.body ?? {};

        // Validate login credentials
        if (
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !email.trim() ||
            !password ||
            Buffer.byteLength(password, 'utf8') > 72
        ) {
            return res.status(400).json({
                message: 'Valid email and password are required'
            });
        }

        // Authenticate customer
        const result = await loginUser(
            email.trim().toLowerCase(),
            password,
            otp
        );

        return res.set('Cache-Control', 'no-store').status(200).json({
            message: 'Login successful',
            token: result.token,
            mfa_enrollment_required: result.mfa_enrollment_required,
            user: result.user
        });

    } catch (error) {

        if (error.statusCode === 401) {
            return res.status(401).json({
                message: 'Invalid email or password'
            });
        }

        console.error('Login error:', { code: error.code });

        return res.status(500).json({
            message: 'Internal server error'
        });
    }
};

export const recoverMfa = async (req, res, next) => {
    const { email, password, recovery_token: code } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim() || email.length > 255 ||
        typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 ||
        typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) {
        return res.status(400).json({ message: 'Email, password and recovery token are required' });
    }

    try {
        const result = await recoverAuthenticator(email.trim().toLowerCase(), password, code);
        res.set('Cache-Control', 'no-store').json(result);
    } catch (error) {
        if (error.statusCode === 401) return res.status(401).json({ message: 'Recovery verification failed' });
        next(error);
    }
};

export const resetPassword = async (req, res, next) => {
    const { email, reset_code: code, new_password: password, confirm_password: confirmation } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim() || email.length > 255 ||
        typeof password !== 'string' || password!==confirmation || password.length < 12 || Buffer.byteLength(password) > 72 ||
        typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) {
        return res.status(400).json({ message: 'Email, reset code and a valid replacement password are required' });
    }

    try {
        const normalizedEmail = email.trim().toLowerCase();
        if (!passwordAllowed(password,{ email:normalizedEmail })) {
            return res.status(400).json({ message: 'Replacement password does not meet the password policy' });
        }
        const customer = await findUserByEmail(normalizedEmail);
        const names = customer?.full_name?.trim().split(/\s+/) ?? [];
        // Preserve the generic verification rejection for a name-based mismatch.
        if (!passwordAllowed(password,{ email:normalizedEmail, first:names[0], last:names.at(-1) }) ||
            !await resetReviewedPassword(normalizedEmail, code, password)) {
            return res.status(401).json({ message: 'Password recovery verification failed' });
        }
        res.set('Cache-Control', 'no-store').sendStatus(204);
    } catch (error) {
        next(error);
    }
};

export const requestRecovery = async (req, res, next) => {
    const { email, kind } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim() || email.length > 255 ||
        !['password', 'authenticator'].includes(kind)) {
        return res.status(400).json({ message: 'Email and recovery type are required' });
    }
    try {
        await pool.query('SELECT public.request_account_recovery($1,$2)', [email.trim().toLowerCase(), kind]);
        res.status(202).json({ message: 'Recovery request received' });
    } catch (error) {
        next(error);
    }
};
