import { readFileSync } from 'node:fs';

export function databaseTlsOptions() {
    const caFile = process.env.DB_TLS_CA_FILE;
    if (process.env.DB_REQUIRE_TLS === 'true' && !caFile) {
        throw new Error('DB_TLS_CA_FILE is required for verified PostgreSQL TLS');
    }
    if (!caFile) return {};
    return { ssl: { ca: readFileSync(caFile), rejectUnauthorized: true } };
}
