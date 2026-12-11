
import {
    registerUser,
    loginUser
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

        return res.status(200).json({
            message: 'Login successful',
            token: result.token,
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
