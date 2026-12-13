
import pool from '../config/database.js';

export const findUserByEmail = async (email) => {
    const result = await pool.query(
        'SELECT * FROM users WHERE email = $1 AND NOT is_staff_actor',
        [email]
    );

    return result.rows[0];
};

export const createUser = async (
    fullName,
    email,
    passwordHash
) => {
    const result = await pool.query(
        `INSERT INTO users
        (full_name, email, password_hash)
        VALUES ($1, $2, $3)
        RETURNING id, full_name, email, role, created_at`,
        [fullName, email, passwordHash]
    );

    return result.rows[0];
};
