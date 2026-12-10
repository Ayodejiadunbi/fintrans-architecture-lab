/**
 * Privileged synthetic-user fixtures.
 *
 * TEST ONLY: Never import this module into application code.
 * Administrative credentials must not be stored in source control.
 */

import assert from 'node:assert/strict';
import pg from 'pg';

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

    const privilegedUser = process.env.TEST_ADMIN_DB_USER;

    assert.ok(
        privilegedUser && privilegedUser !== 'fintrans_app',
        'Explicit privileged test database role required'
    );

    const client = new Client({
        host: '127.0.0.1',
        port: 5433,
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

        const result = await client.query(
            `
            UPDATE public.users
            SET role = $1
            WHERE id = $2
              AND email = $3
              AND role = $4
              AND full_name = 'FinTrans Test Administrator'
            RETURNING id, role
            `,
            [newRole, userId, email, expectedRole]
        );

        assert.equal(result.rowCount, 1);
        assert.equal(result.rows[0].id, userId);
        assert.equal(result.rows[0].role, newRole);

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
