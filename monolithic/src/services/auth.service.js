
import bcrypt from 'bcrypt';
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

// Customer login
export const loginUser = async (email, password) => {

    const user = await findUserByEmail(email);

    if (!user || !user.is_active) {
        const error = new Error('Invalid email or password');
        error.statusCode = 401;
        throw error;
    }

    const isPasswordValid = await bcrypt.compare(
        password,
        user.password_hash
    );

    if (!isPasswordValid) {
        const error = new Error('Invalid email or password');
        error.statusCode = 401;
        throw error;
    }

    const token = jwt.sign(
        {
            sub: user.id,
            role: user.role
        },
        process.env.JWT_SECRET,
        {
            algorithm: 'HS256',
            expiresIn: process.env.JWT_EXPIRES_IN || '1h',
            issuer: 'fintrans',
            audience: 'fintrans-api'
        }
    );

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
