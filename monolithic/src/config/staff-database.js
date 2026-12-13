import pg from 'pg';
import { databaseTlsOptions } from './database-tls.js';

export function createStaffPool() {
    const { STAFF_DB_USER, STAFF_DB_PASSWORD, STAFF_FACTOR_KEY } = process.env;
    if (!STAFF_DB_USER || !STAFF_DB_PASSWORD || !/^[a-f0-9]{64}$/i.test(STAFF_FACTOR_KEY ?? '') ||
        STAFF_FACTOR_KEY.toLowerCase() === process.env.AUTH_FACTOR_KEY?.toLowerCase() || STAFF_DB_USER === process.env.DB_USER) return null;
    const pool = new pg.Pool({
        ...databaseTlsOptions(),
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        database: process.env.DB_NAME,
        user: STAFF_DB_USER,
        password: STAFF_DB_PASSWORD,
        max: 5,
        connectionTimeoutMillis: 3000,
        statement_timeout: 5000
    });
    pool.on('error', error => console.error('Staff database connection failed', { code: error.code }));
    return pool;
}
