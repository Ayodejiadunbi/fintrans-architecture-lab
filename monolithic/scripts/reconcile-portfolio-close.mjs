import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const fields = ['booked', 'restricted', 'protected', 'merchant_payable'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function amount(value) {
    if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,3})?$/.test(value)) {
        throw new Error('Expected a nonnegative exact decimal');
    }
    return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

function positions(exported) {
    if (!Array.isArray(exported.customers)) throw new Error('Missing customer position list');
    const customers = new Set();
    return exported.customers.map(customer => {
        if (typeof customer?.user_id !== 'string' || !uuid.test(customer.user_id) ||
            customers.has(customer.user_id) || !Array.isArray(customer.positions)) {
            throw new Error('Invalid or duplicate customer position');
        }
        customers.add(customer.user_id);
        const currencies = new Set();
        const normalized = customer.positions.map(row => {
            if (typeof row?.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency) || currencies.has(row.currency)) {
                throw new Error('Invalid or duplicate position currency');
            }
            currencies.add(row.currency);
            return { currency: row.currency, ...Object.fromEntries(fields.map(field => [field, amount(row[field])])) };
        }).sort((a, b) => a.currency.localeCompare(b.currency, 'en'));
        return { user_id: customer.user_id, positions: normalized };
    }).sort((a, b) => a.user_id.localeCompare(b.user_id, 'en'));
}

export function reconcileExports(primary, independent) {
    const boundary = primary?.boundary;
    if (typeof boundary !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-01T00:00:00Z$/.test(boundary) ||
        boundary !== independent?.boundary) throw new Error('Exports require the same exclusive UTC month boundary');
    const sourceIds = [primary.source, independent.source];
    if (sourceIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id)) ||
        new Set(sourceIds).size !== 2) throw new Error('Two independently identified exports are required');
    const customers = positions(primary);
    if (JSON.stringify(customers) !== JSON.stringify(positions(independent))) {
        throw new Error('Independent portfolio export failed reconciliation');
    }
    const normalizedEvidence = JSON.stringify({ boundary, sourceIds: sourceIds.sort(), customers });
    const digest = createHash('sha256').update(normalizedEvidence).digest('hex');
    return { boundary, customers, digest };
}

export async function sealReconciledExport(client, close) {
    await client.query('BEGIN');
    try {
        const { rows: [identity] } = await client.query(`
            SELECT current_database() AS database, current_user=pg_get_userbyid(relowner) AS owner
            FROM pg_class WHERE oid='public.portfolio_closes'::regclass
        `);
        if (identity.database !== 'fintrans_integration_test' || !identity.owner) {
            throw new Error('Monthly close rehearsal requires the isolated database owner');
        }
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [close.boundary]);
        const { rows: policy } = await client.query('SELECT code,decimal_places FROM public.currencies');
        const precision = new Map(policy.map(row => [row.code, Number(row.decimal_places)]));
        let sealed = 0;
        let previouslySealed = 0;
        for (const customer of close.customers) {
            if (customer.positions.some(row => !precision.has(row.currency) ||
                fields.some(field => (row[field].split('.')[1]?.length ?? 0) > precision.get(row.currency)))) {
                throw new Error('Position currency or precision is unsupported');
            }
            const { rows: [existing] } = await client.query(`
                SELECT ledger_evidence_sha256 AS digest FROM public.portfolio_closes WHERE user_id=$1 AND boundary=$2
            `, [customer.user_id, close.boundary]);
            if (existing) {
                if (existing.digest !== close.digest) throw new Error('Closing evidence conflicts with an existing seal');
                previouslySealed++;
                continue;
            }
            await client.query('SELECT public.seal_portfolio_close($1,$2,$3,$4)',
                [customer.user_id, close.boundary, close.digest, JSON.stringify(customer.positions)]);
            sealed++;
        }
        await client.query('COMMIT');
        return { sealed, previouslySealed };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
}

async function main() {
    const paths = process.argv.slice(2);
    if (paths.length !== 2 || process.env.DB_NAME !== 'fintrans_integration_test') {
        throw new Error('Supply two reconciled export paths for the isolated integration database');
    }
    const exports = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
    const close = reconcileExports(...exports);
    const client = new pg.Client({ host: '127.0.0.1', port: Number(process.env.TEST_ADMIN_DB_PORT ?? process.env.DB_PORT),
        database: process.env.DB_NAME, user: process.env.TEST_ADMIN_DB_USER, password: process.env.TEST_ADMIN_DB_PASSWORD });
    await client.connect();
    try {
        console.log(JSON.stringify(await sealReconciledExport(client, close)));
    } finally {
        await client.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main().catch(error => {
        // Never log export rows, database diagnostics or credentials.
        console.error('Closing rehearsal rejected', { code: error.code ?? 'VALIDATION' });
        process.exitCode = 1;
    });
}
