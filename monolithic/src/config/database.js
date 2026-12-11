
import 'dotenv/config';
import pg from 'pg';
import { databaseTlsOptions } from './database-tls.js';

const { Pool } = pg;

const pool = new Pool({
    ...databaseTlsOptions(),
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,

    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000
});

pool.on('error', (error) => {
    console.error('Unexpected database error:', { code: error.code });
});

export default pool;
