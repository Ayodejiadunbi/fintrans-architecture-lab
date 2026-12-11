import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const [requestId, kind, reviewId] = process.argv.slice(2);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const connectionString = process.env.FINTRANS_RECOVERY_OPERATOR_DATABASE_URL;

if (!uuid.test(requestId ?? '') || !uuid.test(reviewId ?? '') ||
    !['password', 'authenticator'].includes(kind) || !connectionString) {
    console.error('Provide the request ID, recovery type, synthetic review ID and operator database connection.');
    process.exitCode = 2;
} else {
    const operator = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
    try {
        await operator.connect();
        const { rows: [identity] } = await operator.query(`
            SELECT current_database() AS database, rolsuper AS superuser,
                   pg_has_role(current_user, 'fintrans_password_recovery_operator', 'USAGE') AS approved_role
            FROM pg_roles WHERE rolname = current_user
        `);
        if (!['fintrans_integration_test', 'fintrans_rollback_test'].includes(identity.database) ||
            identity.superuser || !identity.approved_role) {
            throw new Error('Unapproved recovery operator or database');
        }
        const token = randomBytes(32).toString('hex');
        const digest = createHash('sha256').update(token).digest('hex');
        const { rows: [result] } = await operator.query(
            'SELECT public.approve_account_recovery($1,$2,$3,$4) AS approved', [requestId, kind, reviewId, digest]
        );
        if (!result.approved) {
            console.error('Request unavailable for approval');
            process.exitCode = 1;
        } else {
            process.stdout.write(token + '\n');
        }
    } catch (error) {
        console.error('Recovery approval failed', { code: error.code ?? 'RECOVERY_APPROVAL' });
        process.exitCode = 1;
    } finally {
        await operator.end();
    }
}
