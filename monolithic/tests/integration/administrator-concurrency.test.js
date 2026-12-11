/**
 * FinTrans administrator concurrency regression.
 *
 * TEST ONLY: Requires explicit privileged fixture authorisation.
 * All attempted role and activation changes are rolled back.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const { Client } = pg;

const ALLOWED_DATABASES = new Set([
    'fintrans_integration_test',
    'fintrans_rollback_test'
]);

const database = process.env.DB_NAME;
const privilegedUser = process.env.TEST_ADMIN_DB_USER;

function createConnection(user, password) {
    return new Client({
        host: '127.0.0.1',
        port: Number(process.env.TEST_ADMIN_DB_PORT ?? 5433),
        database,
        user,
        password,
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
        application_name: 'fintrans-administrator-concurrency'
    });
}

async function verifyIdentity(client, expectedRole, owner) {
    const result = await client.query(`
        SELECT
            current_database() AS database,
            current_user AS role,
            session_user AS session_role,
            inet_server_port() AS port,
            pg_get_userbyid(c.relowner) AS table_owner
        FROM pg_class c
        JOIN pg_namespace n
          ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'users'
    `);

    assert.equal(result.rowCount, 1);

    const identity = result.rows[0];

    assert.equal(identity.database, database);
    assert.equal(identity.role, expectedRole);
    assert.equal(identity.session_role, expectedRole);
    assert.equal(identity.port, 5433);
    assert.equal(identity.table_owner, owner);
}

async function lockAdministrator(client, userId) {
    return client.query(
        `
        SELECT id, role, is_active
        FROM public.lock_active_administrator($1::UUID)
        `,
        [userId]
    );
}

test(
    'Administrator verification prevents concurrent demotion and deactivation',
    { timeout: 60000 },
    async () => {
        assert.ok(
            ALLOWED_DATABASES.has(database),
            'Unsafe test database'
        );

        assert.equal(
            process.env.FINTRANS_ALLOW_PRIVILEGED_FIXTURES,
            'true',
            'Explicit privileged fixture authorisation required'
        );

        assert.ok(
            privilegedUser &&
            privilegedUser !== 'fintrans_app',
            'Explicit privileged database owner required'
        );

        const app = createConnection(
            'fintrans_app',
            process.env.DB_PASSWORD
        );

        const owner = createConnection(
            privilegedUser,
            process.env.TEST_ADMIN_DB_PASSWORD
        );

        let appConnected = false;
        let ownerConnected = false;

        try {
            await app.connect();
            appConnected = true;

            await owner.connect();
            ownerConnected = true;

            // 01. Confirm both database identities.
            await verifyIdentity(
                app,
                'fintrans_app',
                privilegedUser
            );

            await verifyIdentity(
                owner,
                privilegedUser,
                privilegedUser
            );

            console.log(
                'PASS: 01. Both database identities verified'
            );

            // 02. Select an existing synthetic administrator.
            const fixture = await owner.query(`
                SELECT id, email
                FROM public.users
                WHERE full_name = 'FinTrans Test Administrator'
                  AND email ~
                    '^admin-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}@example[.]com$'
                  AND role = 'admin'
                  AND is_active = TRUE
                ORDER BY id
                LIMIT 1
            `);

            assert.equal(
                fixture.rowCount,
                1,
                'An existing synthetic administrator is required'
            );

            const { id, email } = fixture.rows[0];

            console.log(
                'PASS: 02. Synthetic administrator verified'
            );

            // 03. Acquire the controlled administrator lock.
            await app.query('BEGIN');

            const locked = await lockAdministrator(app, id);

            assert.equal(locked.rowCount, 1);
            assert.equal(locked.rows[0].id, id);
            assert.equal(locked.rows[0].role, 'admin');
            assert.equal(locked.rows[0].is_active, true);

            console.log(
                'PASS: 03. Administrator verification lock acquired'
            );

            // 04. Concurrent demotion must encounter a lock timeout.
            await owner.query('BEGIN');

            await owner.query(
                "SET LOCAL lock_timeout = '1000ms'"
            );

            await assert.rejects(
                owner.query(
                    `
                    UPDATE public.users
                    SET role = 'customer'
                    WHERE id = $1
                      AND email = $2
                      AND role = 'admin'
                    `,
                    [id, email]
                ),
                { code: '55P03' }
            );

            await owner.query('ROLLBACK');

            console.log(
                'PASS: 04. Concurrent demotion blocked'
            );

            // 05. Concurrent deactivation must also be blocked.
            await owner.query('BEGIN');

            await owner.query(
                "SET LOCAL lock_timeout = '1000ms'"
            );

            await assert.rejects(
                owner.query(
                    `
                    UPDATE public.users
                    SET is_active = FALSE
                    WHERE id = $1
                      AND email = $2
                      AND is_active = TRUE
                    `,
                    [id, email]
                ),
                { code: '55P03' }
            );

            await owner.query('ROLLBACK');

            console.log(
                'PASS: 05. Concurrent deactivation blocked'
            );

            // 06. Release the administrator verification lock.
            await app.query('ROLLBACK');

            console.log(
                'PASS: 06. Administrator lock transaction ended'
            );

            // 07. Verify that demotion can proceed after release.
            await owner.query('BEGIN');

            await owner.query(
                "SET LOCAL lock_timeout = '2000ms'"
            );

            const demoted = await owner.query(
                `
                UPDATE public.users
                SET role = 'customer'
                WHERE id = $1
                  AND email = $2
                  AND role = 'admin'
                RETURNING role
                `,
                [id, email]
            );

            assert.equal(demoted.rowCount, 1);
            assert.equal(demoted.rows[0].role, 'customer');

            console.log(
                'PASS: 07. Demotion permitted after lock release'
            );

            // 08. A demoted user must fail administrator verification.
            // This check uses the owner's uncommitted transaction.
            const rejected = await lockAdministrator(owner, id);

            assert.equal(rejected.rowCount, 0);

            await owner.query('ROLLBACK');

            console.log(
                'PASS: 08. Demoted administrator rejected'
            );

            // 09. Confirm rollback restored the administrator.
            await app.query('BEGIN');

            const restored = await lockAdministrator(app, id);

            assert.equal(restored.rowCount, 1);
            assert.equal(restored.rows[0].id, id);
            assert.equal(restored.rows[0].role, 'admin');
            assert.equal(restored.rows[0].is_active, true);

            await app.query('ROLLBACK');

            console.log(
                'PASS: 09. Administrator baseline restored'
            );

            console.log(
                'SUCCESS: ALL 9 ADMINISTRATOR CONCURRENCY CHECKS PASSED.'
            );
        } finally {
            const clients = [
                ...(appConnected ? [app] : []),
                ...(ownerConnected ? [owner] : [])
            ];

            // Roll back any unfinished transactions.
            const rollbacks = await Promise.allSettled(
                clients.map(client => client.query('ROLLBACK'))
            );

            // Always close both independent connections.
            const closures = await Promise.allSettled([
                app.end(),
                owner.end()
            ]);

            const failures = [...rollbacks, ...closures]
                .filter(result => result.status === 'rejected');

            assert.equal(
                failures.length,
                0,
                'Database cleanup failed'
            );
        }
    }
);
