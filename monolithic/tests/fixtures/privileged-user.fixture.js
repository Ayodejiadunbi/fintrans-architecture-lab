/**
 * Privileged synthetic-user fixtures.
 *
 * TEST ONLY: Never import this module into application code.
 * Administrative credentials must not be stored in source control.
 */

import assert from 'node:assert/strict';
import pg from 'pg';
import bcrypt from 'bcrypt';

const { Client } = pg;

const ALLOWED_DATABASES = new Set([
    'fintrans_integration_test',
    'fintrans_rollback_test'
]);

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function changeSyntheticUserRole({
    database,
    userId,
    email,
    expectedRole,
    newRole
}) {
    assert.equal(
        process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES,
        'true',
        'Privileged test fixtures require explicit authorisation'
    );

    assert.ok(
        ALLOWED_DATABASES.has(database),
        'Unsafe privileged fixture database'
    );

    assert.equal(database, process.env.DB_NAME);

    assert.ok(
        typeof userId === 'string' && UUID_PATTERN.test(userId),
        'Invalid synthetic user identifier'
    );

    assert.ok(
        typeof email === 'string' &&
        email.startsWith('admin-') &&
        email.endsWith('@example.com') &&
        UUID_PATTERN.test(email.slice(6, -12)),
        'Only synthetic administrator identities are permitted'
    );

    assert.ok(
        (expectedRole === 'customer' && newRole === 'admin') ||
        (expectedRole === 'admin' && newRole === 'customer'),
        'Unsupported test role transition'
    );

    return withPrivilegedTestClient(database, async client => {
        const result = await client.query(
            `UPDATE public.users
             SET role = $1
             WHERE id = $2 AND email = $3 AND role = $4
               AND full_name = 'FinTrans Test Administrator'
             RETURNING id, role`,
            [newRole, userId, email, expectedRole]
        );

        assert.equal(result.rowCount, 1);
        assert.equal(result.rows[0].id, userId);
        assert.equal(result.rows[0].role, newRole);
        return result;
    });
}

export async function verifySyntheticCustomer(database, userId, email, riskLevel) {
    assert.ok(UUID_PATTERN.test(userId));
    const prefix = email.startsWith('test-account-ledger-') ? 'test-account-ledger-' : 'test-';
    assert.ok(email.startsWith(prefix) && email.endsWith('@example.com'));
    assert.ok(UUID_PATTERN.test(email.slice(prefix.length, -12)));
    assert.ok(['low', 'medium'].includes(riskLevel));

    return withPrivilegedTestClient(database, async client => {
        const result = await client.query(
            `UPDATE public.customer_regulatory_profiles AS customer
             SET residence_country_code = 'GB',
                 nationality_country_code = 'GB',
                 kyc_status = 'verified',
                 aml_status = 'cleared',
                 risk_level = $3,
                 kyc_verified_at = clock_timestamp() - interval '1 day',
                 kyc_expires_at = clock_timestamp() + interval '30 days',
                 aml_screened_at = clock_timestamp() - interval '1 day'
             FROM public.users AS u
             WHERE customer.user_id = u.id AND u.id = $1 AND u.email = $2
               AND customer.kyc_status = 'pending' AND u.role = 'customer'
               AND u.full_name = 'FinTrans Integration Test Customer'
             RETURNING customer.user_id`,
            [userId, email, riskLevel]
        );

        assert.equal(result.rowCount, 1);
    });
}

export async function createSyntheticUser(database, { full_name, email, password }) {
    assert.match(email, /^(?:(?:test(?:-account-ledger)?-|admin-)[0-9a-f-]+@example\.com|(?:acceptance|onboarding|day7)-[0-9a-f-]+@example\.invalid)$/);
    assert.ok([
        'FinTrans Integration Test Customer', 'FinTrans Test Administrator', 'Synthetic Day 7 Customer',
        'Synthetic Acceptance Customer', 'Synthetic onboarding fixture'
    ].includes(full_name));
    assert.ok(typeof password === 'string' && Buffer.byteLength(password) <= 72 && password.length >= 12);

    return withPrivilegedTestClient(database, async client => {
        const { rows:[user] } = await client.query(
            'INSERT INTO public.users(full_name,email,password_hash) VALUES ($1,$2,$3) RETURNING id,full_name,email,role',
            [full_name, email, await bcrypt.hash(password,12)]);
        return user;
    });
}

async function withPrivilegedTestClient(database, operation) {
    assert.equal(process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES, 'true');
    assert.ok(ALLOWED_DATABASES.has(database));
    assert.equal(database, process.env.DB_NAME);

    const privilegedUser = process.env.TEST_ADMIN_DB_USER;

    assert.ok(
        privilegedUser && privilegedUser !== 'fintrans_app',
        'Explicit privileged test database role required'
    );

    const client = new Client({
        host: '127.0.0.1',
        port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433),
        database,
        user: privilegedUser,
        password: process.env.TEST_ADMIN_DB_PASSWORD,
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
        application_name: 'fintrans-privileged-test-fixture'
    });

    let transactionStarted = false;

    try {
        await client.connect();

        await client.query('BEGIN');
        transactionStarted = true;

        await client.query(
            'SET LOCAL search_path = pg_catalog, public, pg_temp'
        );

        const identity = await client.query(`
            SELECT
                current_database() AS database,
                current_user AS role,
                session_user AS session_role,
                inet_server_port() AS port,
                pg_get_userbyid(c.relowner) AS table_owner
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = 'users'
        `);

        assert.equal(identity.rowCount, 1);

        const connected = identity.rows[0];

        assert.equal(connected.database, database);
        assert.equal(connected.role, privilegedUser);
        assert.equal(connected.session_role, privilegedUser);
        assert.equal(connected.port, 5433);
        assert.equal(connected.table_owner, privilegedUser);

        const result = await operation(client);

        await client.query('COMMIT');
        transactionStarted = false;

        return result;
    } catch (error) {
        if (transactionStarted) {
            await client.query('ROLLBACK');
        }

        throw error;
    } finally {
        await client.end();
    }
}
