import { Router } from 'express';
import bcrypt from 'bcrypt';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createStaffPool } from '../config/staff-database.js';
import { matchingTotpCounter } from '../services/auth-factors.service.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const emailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tokenFormat = /^Bearer (fta_[A-Za-z0-9_-]{43})$/;
const tokenDigest = token => createHash('sha256').update(token).digest('hex');
const reasons = new Set(['security_incident', 'employment_status', 'access_review']);
const dummyHash = () => bcrypt.hash(randomBytes(32).toString('hex'), 12);
const denied = { message: 'Staff access denied' };

const views = {
    '/customers': ['customers.read', 'customers', 'created_at'],
    '/transactions': ['transactions.read', 'transactions', 'created_at'],
    '/compliance': ['compliance.read', 'customers', 'created_at', "WHERE kyc_status='pending'"],
    '/audit': ['audit.read', 'audit', 'occurred_at'],
    '/staff': ['staff.read', 'staff_directory', 'id'],
    '/remittance': ['connect.read', 'remittance', 'initiated_at'],
    '/fx': ['fx.read', 'fx', 'completed_at'],
    '/payments': ['payments.read', 'payments', 'completed_at'],
    '/cards': ['cards.read', 'cards', 'created_at'],
    '/disputes': ['disputes.read', 'disputes', 'opened_at'],
    '/support': ['support.read', 'support', 'created_at'],
    '/treasury': ['treasury.read', 'treasury', 'id'],
    '/merchants': ['payments.read', 'merchants', 'id'],
    '/fraud-intake': ['fraud.read', 'fraud_intake', 'created_at'],
    '/pay-reconciliation': ['treasury.read', 'pay_reconciliation', 'id'],
    '/onboarding-queue': ['onboarding.propose', 'onboarding_queue', 'submitted_at'],
    '/suspensions': ['staff.read', 'suspension_requests', 'created_at']
};

export function createAdminRouter(pool = createStaffPool()) {
    const router = Router();
    let fallback;
    router.use((_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });

    function run(handler, permission, publicRoute = false) {
        return async (req, res) => {
            const token = req.get('Authorization')?.match(tokenFormat)?.[1];
            if (!publicRoute && !token) return res.status(401).json(denied);
            if (!pool) return res.status(503).json({ message: 'Staff services unavailable' });
            const correlation = randomUUID();
            res.set('X-Correlation-ID', correlation);
            let client;
            try {
                client = await pool.connect();
                await client.query('BEGIN');
                const { rows: [role] } = await client.query(`
                    SELECT pg_has_role(current_user,'fintrans_staff_runtime','MEMBER')
                       AND NOT pg_has_role(current_user,'fintrans_app','MEMBER')
                       AND NOT rolsuper AND NOT rolcreaterole AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolreplication
                       AND current_user <> pg_get_userbyid((SELECT nspowner FROM pg_namespace WHERE nspname='administration'))
                       AS safe FROM pg_roles WHERE rolname=current_user
                `);
                if (!role?.safe) throw new Error('Unsafe staff database role');
                const audit = (actor, event, resource = null) => client.query(
                    'INSERT INTO administration.audit(actor,event,resource,correlation_id) VALUES ($1,$2,$3,$4)',
                    [actor, event, resource, correlation]);
                const digest = token && tokenDigest(token);
                let staff;
                if (!publicRoute) {
                    const { rows: [identity] } = await client.query(`
                        UPDATE administration.sessions AS x SET last_seen_at=clock_timestamp()
                        FROM administration.staff AS s, administration.roles AS r
                        WHERE x.digest=$1 AND s.id=x.staff_id AND r.code=s.role AND x.revoked_at IS NULL
                          AND s.suspended_at IS NULL AND x.created_at > clock_timestamp()-interval '30 minutes'
                          AND x.last_seen_at > clock_timestamp()-interval '10 minutes'
                        RETURNING s.id, s.display_name, s.role, r.title,
                            ARRAY(SELECT permission FROM administration.role_permissions WHERE role=s.role ORDER BY permission) AS permissions
                    `, [digest]);
                    staff = identity;
                }

                let result;
                if (!publicRoute && !staff) result = [401, denied];
                else if (permission && !staff.permissions.includes(permission)) {
                    await audit(staff.id, 'denied');
                    result = [403, denied];
                } else result = await handler({ req, client, staff, token, digest, correlation, audit });
                await client.query('COMMIT');
                const [status, data, retryAfter] = result;
                if (retryAfter) res.set('Retry-After', String(retryAfter));
                return res.status(status).json(data);
            } catch (error) {
                if (client) await client.query('ROLLBACK').catch(() => {});
                const status = { '42501': 403, P0002: 404, '23505': 409, '40P01': 409 }[error.code] ?? 503;
                if (status === 503) console.error('Staff request failed', { code: error.code, correlation });
                return res.status(status).json(status === 503 ? { message: 'Staff services unavailable' } : denied);
            } finally {
                client?.release();
            }
        };
    }

    async function throttle(client, scope, subject, namespace) {
        const digest = createHmac('sha256', process.env.STAFF_FACTOR_KEY)
            .update('staff\0' + namespace + '\0' + scope + '\0' + subject).digest('hex');
        const { rows: [result] } = await client.query('SELECT public.consume_security_budget($1,$2) AS retry', [scope, digest]);
        return result.retry;
    }

    async function consumeFactor(client, staff, otp) {
        const counter = matchingTotpCounter(staff.id, staff.encrypted_totp, otp, process.env.STAFF_FACTOR_KEY);
        if (counter === null) return false;
        const { rowCount } = await client.query(`
            UPDATE administration.staff SET last_counter=$3
            WHERE id=$1 AND encrypted_totp=$2 AND suspended_at IS NULL AND last_counter<$3
        `, [staff.id, staff.encrypted_totp, counter]);
        return rowCount === 1;
    }

    router.post('/session', run(async ({ req, client, audit }) => {
        const { email, password, otp } = req.body ?? {};
        if (typeof email !== 'string' || email.length > 255 || !emailFormat.test(email.trim()) ||
            typeof password !== 'string' || Buffer.byteLength(password) > 72 || !/^\d{6}$/.test(typeof otp === 'string' ? otp : '')) {
            return [400, { message: 'Enter staff email, password and authenticator code' }];
        }
        const address = email.trim().toLowerCase();
        const ipRetry = await throttle(client, 'login-ip', req.ip, 'login');
        const retry = ipRetry || await throttle(client, 'login-account', address, 'login');
        if (retry) return [429, { message: 'Wait before retrying' }, retry];
        const { rows: [record] } = await client.query(
            'SELECT id,password_hash,encrypted_totp,suspended_at FROM administration.staff WHERE email=$1', [address]);
        const passwordOK = await bcrypt.compare(password, record?.password_hash ?? await (fallback ??= dummyHash()));
        if (!passwordOK || !record || record.suspended_at || !await consumeFactor(client, record, otp)) {
            await audit(record?.id ?? null, 'login_failed');
            return [401, denied];
        }
        const token = 'fta_' + randomBytes(32).toString('base64url');
        await client.query('INSERT INTO administration.sessions(digest,staff_id) VALUES ($1,$2)', [tokenDigest(token), record.id]);
        await audit(record.id, 'login');
        return [201, { token }];
    }, undefined, true));

    router.get('/session', run(async ({ staff }) => [200, { staff }]));
    router.delete('/session', run(async ({ client, staff, digest, audit }) => {
        await client.query('UPDATE administration.sessions SET revoked_at=clock_timestamp() WHERE digest=$1', [digest]);
        await audit(staff.id, 'logout');
        return [204];
    }));
    router.post('/session/step-up', run(async ({ req, client, staff, digest, audit }) => {
        const retry = await throttle(client, 'factor-account', staff.id, 'step-up');
        if (retry) return [429, { message: 'Wait before retrying' }, retry];
        const { rows: [record] } = await client.query('SELECT id,encrypted_totp FROM administration.staff WHERE id=$1', [staff.id]);
        if (!await consumeFactor(client, record, req.body?.otp)) {
            await audit(staff.id, 'step_up_failed');
            return [403, denied];
        }
        await client.query('UPDATE administration.sessions SET step_up_at=clock_timestamp() WHERE digest=$1', [digest]);
        await audit(staff.id, 'step_up');
        return [204];
    }));

    router.get('/metrics', run(async ({ client }) => {
        const { rows: totals } = await client.query('SELECT * FROM administration.executive_metrics ORDER BY metric');
        const { rows: daily } = await client.query('SELECT day::text,completed FROM administration.banking_daily_metrics ORDER BY day');
        return [200, { totals, daily }];
    }, 'metrics.read'));
    router.get('/health', run(async () => [200, { api: 'available', database: 'available' }], 'health.read'));
    for (const [path, [permission, relation, order, filter = '']] of Object.entries(views)) {
        router.get(path, run(async ({ req, client }) => {
            const { page = '1' } = req.query;
            if (typeof page !== 'string' || !/^[1-9][0-9]{0,2}$/.test(page) ||
                Object.keys(req.query).some(key => key !== 'page')) return [400, { message: 'Invalid page' }];
            const { rows } = await client.query(
                `SELECT * FROM administration.${relation} ${filter} ORDER BY ${order} DESC, id DESC LIMIT 26 OFFSET $1`,
                [(Number(page) - 1) * 25]);
            return [200, { items: rows.slice(0, 25), more: rows.length > 25 }];
        }, permission));
    }
    for (const [relation, permission] of [['customers', 'customers.read'], ['transactions', 'transactions.read']]) {
        router.get('/' + relation + '/:id', run(async ({ req, client }) => {
            if (!uuid.test(req.params.id)) return [400, { message: 'Invalid record reference' }];
            const { rows: [record] } = await client.query(
                `SELECT * FROM administration.${relation} WHERE id=$1`, [req.params.id]);
            return record ? [200, { record }] : [404, denied];
        }, permission));
    }

    router.get('/search', run(async ({ req, client, staff }) => {
        const { q } = req.query;
        if (typeof q !== 'string' || q.trim().length < 2 || q.length > 80) return [400, { message: 'Enter 2–80 characters' }];
        const results = [];
        if (staff.permissions.includes('customers.read')) {
            const { rows } = await client.query(
                "SELECT id,display_name AS label FROM administration.customers WHERE strpos(lower(display_name),lower($1))>0 ORDER BY display_name,id LIMIT 10", [q.trim()]);
            results.push(...rows.map(row => ({ ...row, section: 'customers' })));
        }
        if (staff.permissions.includes('transactions.read')) {
            const { rows } = await client.query(
                'SELECT id,reference AS label FROM administration.transactions WHERE reference=$1 LIMIT 10', [q.trim()]);
            results.push(...rows.map(row => ({ ...row, section: 'transactions' })));
        }
        return [200, { results }];
    }));

    // Fixed SQL projections and predicate selection. No role receives underlying payment tables.
    for (const [collection, permission, filter] of [
        ['payments', 'payments.read', ''],
        ['disputes', 'disputes.read', ' AND (protected_status IS NOT NULL OR settled_refund_status IS NOT NULL)']
    ]) {
        router.get('/' + collection + '/:id', run(async ({ req, client }) => {
            if (!uuid.test(req.params.id)) return [400, { message: 'Invalid payment reference' }];
            const { rows: [record] } = await client.query(
                `SELECT * FROM administration.pay_investigation WHERE id=$1${filter}`, [req.params.id]);
            return record ? [200, { record }] : [404, denied];
        }, permission));
    }

    // Recover expected policy failures without discarding the security audit.
    async function operationalDecision({ client, staff, audit }, reference, perform) {
        await client.query('SAVEPOINT operational_decision');
        try {
            return [200, await perform()];
        } catch (error) {
            const status = { '42501': 403, P0002: 404, PD003: 404, '23505': 409, PD004: 409,
                '22023': 400, '22003': 400, '23514': 400 }[error.code];
            if (!status) throw error;
            await client.query('ROLLBACK TO SAVEPOINT operational_decision');
            await audit(staff.id, 'denied', reference);
            return [status, denied];
        }
    }

    for (const workflow of ['protected', 'settled']) {
        for (const step of ['review', 'approve']) {
            router.post('/disputes/:id/' + workflow + '/' + step, run(async context => {
                const { req, client, token, correlation } = context;
                const { outcome = null, refund_amount: refund = null } = req.body ?? {};
                const protectedReview = workflow === 'protected' && step === 'review';
                if (!uuid.test(req.params.id) || (protectedReview &&
                    (!['release', 'refund', 'split'].includes(outcome) ||
                     (outcome === 'split' ? typeof refund !== 'string' || !/^\d{1,16}(?:\.\d{1,3})?$/.test(refund) : refund !== null))) ||
                    (!protectedReview && (outcome !== null || refund !== null))) {
                    return [400, { message: 'Invalid Pay decision' }];
                }
                return operationalDecision(context, req.params.id, async () => {
                    const { rows: [result] } = await client.query(
                        'SELECT administration.pay_staff_decision($1,$2,$3,$4,$5,$6,$7) AS status',
                        [token, req.params.id, workflow, step, outcome, refund, correlation]);
                    return result;
                });
            }, 'pay.dispute.' + step));
        }
    }

    for (const [kind, maker, checker] of [
        ['onboarding', 'onboarding.propose', 'onboarding.approve'],
        ['reversal', 'reversal.request', 'reversal.review']
    ]) {
        const path = '/reviews/' + kind;
        router.get(path, run(async ({ staff, client }) => {
            if (!staff.permissions.some(permission => permission === maker || permission === checker)) return [403, denied];
            const { rows } = await client.query(
                'SELECT * FROM administration.review_history WHERE kind=$1 ORDER BY created_at DESC,id DESC LIMIT 50', [kind]);
            return [200, { items: rows }];
        }));
        for (const deciding of [false, true]) {
            router.post(path + (deciding ? '/:id/decision' : ''), run(async context => {
                const { req, client, token, correlation } = context;
                const { target, answer, evidence = null } = req.body ?? {};
                const reference = deciding ? req.params.id : target;
                if (typeof reference !== 'string' || !uuid.test(reference) || typeof answer !== 'string' ||
                    (deciding ? evidence !== null : typeof evidence !== 'string' || !uuid.test(evidence))) {
                    return [400, { message: 'Invalid review input' }];
                }
                return operationalDecision(context, reference, async () => {
                    const { rows: [result] } = await client.query(
                        'SELECT administration.record_review($1,$2,$3,$4,$5,$6) AS id',
                        [token, kind, reference, answer, evidence, correlation]);
                    return result;
                });
            }, deciding ? checker : maker));
        }
    }

    const changeSuspension = approve => run(async ({ req, client, digest, correlation, audit, staff }) => {
        const reference = approve ? req.params.id : req.body?.target;
        const reason = approve ? null : req.body?.reason;
        if (typeof reference !== 'string' || !uuid.test(reference) || (!approve && !reasons.has(reason)))
            return [400, { message: 'Invalid suspension request' }];
        await client.query('SAVEPOINT staff_approval');
        try {
            const { rows: [result] } = await client.query(
                'SELECT administration.suspend_staff($1,$2,$3,$4) AS id', [digest, reference, reason, correlation]);
            return [approve ? 200 : 201, result];
        } catch (error) {
            const status = { '42501': 403, P0002: 404, '23505': 409 }[error.code];
            if (!status) throw error;
            await client.query('ROLLBACK TO SAVEPOINT staff_approval');
            await audit(staff.id, 'denied', reference);
            return [status, denied];
        }
    }, approve ? 'staff.suspension.approve' : 'staff.suspension.request');
    router.post('/suspensions', changeSuspension(false));
    router.post('/suspensions/:id/approve', changeSuspension(true));

    return router;
}

export const adminPool = createStaffPool();
export default createAdminRouter(adminPool);
