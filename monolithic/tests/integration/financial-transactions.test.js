/**
 * FinTrans financial transaction integration tests.
 * Protects the main database from accidental test operations.
 */

// Import Node.js testing and assertion functions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Define the permitted test database.
// Define the only databases permitted for automated testing.
const ALLOWED_TEST_DATABASES = [
    'fintrans_integration_test',
    'fintrans_rollback_test'
];

// Retrieve the explicitly selected test database.
const TEST_DATABASE = process.env.DB_NAME;

// Reject missing or unapproved database configurations.
assert.ok(
    ALLOWED_TEST_DATABASES.includes(TEST_DATABASE),
    'Unsafe database configuration: testing aborted'
);

// Store the database connection pool.
let pool;

/**
 * Verify database isolation before executing tests.
 */
before(async () => {
    // Require an explicit test database environment variable.
    assert.equal(
        process.env.DB_NAME,
        TEST_DATABASE,
        'Unsafe database configuration: testing aborted'
    );

    // Import the connection only after checking configuration.
    const database = await import('../../src/config/database.js');
    pool = database.default;

    // Identify the actual connected database and role.
    const { rows } = await pool.query(`
        SELECT current_database() AS database,
               current_user AS role
    `);

    // Prevent testing against an unintended database.
    assert.equal(rows[0].database, TEST_DATABASE);

    // Verify that the restricted application role is used.
    assert.equal(rows[0].role, 'fintrans_app');

    console.log('Database safety checks passed');

    // Start the server only after database verification.
    await startTestServer();
});

/**
 * Confirm that PostgreSQL is responding correctly.
 */
test('Database connection is healthy', async () => {
    const { rows } = await pool.query('SELECT 1 AS result');

    // Verify the expected database response.
    assert.equal(rows[0].result, 1);
});

/**
 * Release database connections after testing.
 */
// Database cleanup is handled by the combined shutdown hook.

/**
 * Store the temporary HTTP server and its base URL.
 */
let server;
let baseUrl;

/**
 * Start an independent Express server for testing.
 * Port 0 allows the operating system to select
 * an available port automatically.
 */
async function startTestServer() {
    // Import Express only after database safety checks.
    const { default: app } = await import('../../src/app.js');

    // Wait until the temporary server is ready.
    await new Promise((resolve, reject) => {
        server = app.listen(0, '127.0.0.1', resolve);
        server.once('error', reject);
    });

    // Construct the URL using the assigned port.
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    console.log('Temporary HTTP test server started');
}

/**
 * Send HTTP requests to the FinTrans API.
 *
 * @param {string} path - API endpoint.
 * @param {Object} options - HTTP request configuration.
 * @returns {Promise<Object>} HTTP status and response body.
 */
async function request(path, options = {}) {
    // Send the request using Node.js built-in fetch.
    const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...options.headers
        },
        signal: AbortSignal.timeout(10000)
    });

    // Return the status and parsed JSON response.
    return {
        status: response.status,
        body: await response.json()
    };
}

/**
 * Verify that the API health endpoint is available.
 */
test('API health endpoint is operational', async () => {
    const response = await request('/api/health');

    // A healthy API must return HTTP 200.
    assert.equal(response.status, 200);
});

/**
 * Verify that unauthenticated customers cannot
 * access protected banking endpoints.
 */
test('Protected accounts endpoint rejects unauthenticated requests', async () => {
    const response = await request('/api/accounts');

    // HTTP 401 means authentication is required.
    assert.equal(response.status, 401);
});

/**
 * Shut down the temporary HTTP server after testing.
 */
after(async () => {
    try {
        // Stop accepting new HTTP connections.
        if (server) {
            await new Promise((resolve, reject) => {
                server.close(error => {
                    if (error) reject(error);
                    else resolve();
                });

                // Close idle connections without interrupting
                // active requests that may still use the database.
                server.closeIdleConnections();
            });
        }
    } finally {
        // Release database connections even if server cleanup fails.
        if (pool) {
            await pool.end();
        }
    }
});

/**
 * Import secure random generators for unique test identities.
 * This prevents conflicts when tests are executed repeatedly.
 */
import { randomUUID, randomBytes } from 'node:crypto';

/**
 * Create and authenticate a synthetic test customer.
 *
 * @returns {Promise<Object>} Customer ID and JWT token.
 */
async function createTestCustomer() {
    // Generate a unique email and secure temporary password.
    const email = `test-${randomUUID()}@example.com`;
    const password = randomBytes(24).toString('hex');

    // Register the synthetic customer through the API.
    const registration = await request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
            full_name: 'FinTrans Integration Test Customer',
            email,
            password
        })
    });

    // Confirm successful customer registration.
    assert.equal(registration.status, 201);
    assert.ok(registration.body.user.id);

    // Ensure the password hash is not exposed.
    assert.equal(
        registration.body.user.password_hash,
        undefined
    );

    // Authenticate using the registered credentials.
    const login = await request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
    });

    // Confirm successful authentication and JWT issuance.
    assert.equal(login.status, 200);
    assert.equal(typeof login.body.token, 'string');
    assert.ok(login.body.token.length > 0);

    // Return the authenticated customer's identity.
    return {
        id: registration.body.user.id,
        token: login.body.token
    };
}

/**
 * Verify registration, login and authenticated identity.
 */
test('Customer registration and authentication succeed', async () => {
    const customer = await createTestCustomer();

    // Access the protected customer identity endpoint.
    const response = await request('/api/auth/me', {
        headers: {
            Authorization: `Bearer ${customer.token}`
        }
    });

    // Confirm the JWT identifies the correct customer.
    assert.equal(response.status, 200);
    assert.equal(response.body.user.sub, customer.id);
    assert.equal(response.body.user.role, 'customer');
});

/**
 * Create a bank account for an authenticated customer.
 *
 * @param {Object} customer - Authenticated test customer.
 * @param {string} accountType - Current or savings.
 * @returns {Promise<Object>} Newly created bank account.
 */
async function createTestAccount(customer, accountType = 'current') {
    // Submit an authenticated account creation request.
    const response = await request('/api/accounts', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${customer.token}`
        },
        body: JSON.stringify({
            account_type: accountType
        })
    });

    // Verify successful account creation.
    assert.equal(response.status, 201);

    // Extract the newly created account.
    const account = response.body.account;

    // Verify account identity, currency and opening balance.
    assert.ok(account.id);
    assert.equal(account.currency.trim(), 'GBP');
    assert.equal(Number(account.balance), 0);

    return account;
}

/**
 * Verify atomic creation of bank accounts
 * and their corresponding liability ledger accounts.
 */
test('Account creation automatically creates a liability ledger', async () => {
    // Create an independent synthetic customer.
    const customer = await createTestCustomer();

    // Create current and savings accounts.
    const current = await createTestAccount(customer, 'current');
    const savings = await createTestAccount(customer, 'savings');

    // Verify that both accounts have unique identifiers.
    assert.notEqual(current.id, savings.id);

    // Retrieve the corresponding ledger accounts.
    const { rows } = await pool.query(`
        SELECT account_id,
               account_category,
               account_scope,
               normal_balance,
               currency
        FROM public.ledger_accounts
        WHERE account_id IN ($1, $2)
    `, [current.id, savings.id]);

    // Each bank account must have exactly one ledger account.
    assert.equal(rows.length, 2);

    // Verify the financial classification of each ledger.
    for (const ledger of rows) {
        assert.equal(ledger.account_category, 'liability');
        assert.equal(ledger.account_scope, 'customer');
        assert.equal(ledger.normal_balance, 'credit');
        assert.equal(ledger.currency.trim(), 'GBP');
    }

    // Retrieve accounts through the authenticated API.
    const response = await request('/api/accounts', {
        headers: {
            Authorization: `Bearer ${customer.token}`
        }
    });

    // Verify that the customer owns exactly two accounts.
    assert.equal(response.status, 200);
    assert.equal(response.body.count, 2);
});

/**
 * Submit an authenticated financial transaction.
 *
 * @param {Object} customer - Authenticated customer.
 * @param {string} type - Deposit, withdrawal or transfer.
 * @param {Object} data - Transaction request body.
 * @param {string} key - Unique idempotency key.
 * @returns {Promise<Object>} API response.
 */
async function submitTransaction(
    customer,
    type,
    data,
    key = randomUUID()
) {
    // Send the transaction with authentication
    // and duplicate-payment protection.
    return request(`/api/transactions/${type}`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${customer.token}`,
            'Idempotency-Key': key
        },
        body: JSON.stringify(data)
    });
}

/**
 * Retrieve the current balance of a customer account.
 *
 * @param {Object} customer - Authenticated customer.
 * @param {string} accountId - Bank account UUID.
 * @returns {Promise<string>} Exact monetary balance.
 */
async function getBalance(customer, accountId) {
    // Request the balance through the protected API.
    const response = await request(
        `/api/accounts/${accountId}/balance`,
        {
            headers: {
                Authorization: `Bearer ${customer.token}`
            }
        }
    );

    // Confirm successful account balance retrieval.
    assert.equal(response.status, 200);

    return response.body.account.balance;
}

/**
 * Verify deposit processing and double-entry accounting.
 */
test('Deposit updates balance and creates balanced ledger postings', async () => {
    // Create an independent customer and bank account.
    const customer = await createTestCustomer();
    const account = await createTestAccount(customer);

    // Deposit £100 into the synthetic bank account.
    const response = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00',
            description: 'Automated deposit test'
        }
    );

    // Confirm successful transaction processing.
    assert.equal(response.status, 201);

    const transaction = response.body.transaction;

    assert.equal(transaction.status, 'completed');

    // Verify the operational account balance.
    const balance = await getBalance(customer, account.id);

    assert.equal(Number(balance), 100);

    // Retrieve the journal and associated ledger postings.
    const { rows } = await pool.query(`
        SELECT
            j.id AS journal_id,
            p.entry_type,
            p.amount,
            p.currency,
            l.account_id,
            l.account_scope,
            l.system_account_type
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        JOIN public.ledger_accounts l
            ON l.id = p.ledger_account_id
        WHERE j.transaction_id = $1
    `, [transaction.id]);

    // A valid deposit requires exactly two postings.
    assert.equal(rows.length, 2);

    // Identify the debit and credit entries.
    const debit = rows.find(
        row => row.entry_type === 'debit'
    );

    const credit = rows.find(
        row => row.entry_type === 'credit'
    );

    assert.ok(debit);
    assert.ok(credit);

    // Both postings must belong to the same journal.
    assert.equal(debit.journal_id, credit.journal_id);

    // Verify that both entries contain exactly £100.
    assert.equal(Number(debit.amount), 100);
    assert.equal(Number(credit.amount), 100);

    // Verify that both entries use the correct currency.
    assert.equal(debit.currency.trim(), 'GBP');
    assert.equal(credit.currency.trim(), 'GBP');

    // The system clearing account receives the debit.
    assert.equal(debit.account_scope, 'system');
    assert.equal(debit.system_account_type, 'clearing');

    // The customer's liability account receives the credit.
    assert.equal(credit.account_scope, 'customer');
    assert.equal(credit.account_id, account.id);
});

/**
 * Verify successful withdrawals and prevent overdrafts.
 */
test('Withdrawal updates balance and rejects insufficient funds', async () => {
    // Create an independent synthetic customer and account.
    const customer = await createTestCustomer();
    const account = await createTestAccount(customer);

    // Fund the account with £100 in simulated money.
    const deposit = await submitTransaction(customer, 'deposit', {
        account_id: account.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Withdraw £40 from the available balance.
    const withdrawal = await submitTransaction(
        customer,
        'withdrawal',
        {
            account_id: account.id,
            amount: '40.00'
        }
    );

    // Verify successful withdrawal processing.
    assert.equal(withdrawal.status, 201);
    assert.equal(withdrawal.body.transaction.status, 'completed');

    // Verify that the remaining balance is £60.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        60
    );

    // Retrieve the withdrawal's double-entry ledger postings.
    const { rows } = await pool.query(`
        SELECT
            p.entry_type,
            p.amount,
            p.currency,
            l.account_id,
            l.account_scope,
            l.system_account_type
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        JOIN public.ledger_accounts l
            ON l.id = p.ledger_account_id
        WHERE j.transaction_id = $1
    `, [withdrawal.body.transaction.id]);

    // Verify that exactly two ledger postings exist.
    assert.equal(rows.length, 2);

    const debit = rows.find(row => row.entry_type === 'debit');
    const credit = rows.find(row => row.entry_type === 'credit');

    assert.ok(debit);
    assert.ok(credit);

    // Verify that the customer's liability account is debited.
    assert.equal(debit.account_id, account.id);
    assert.equal(debit.account_scope, 'customer');
    assert.equal(Number(debit.amount), 40);

    // Verify that the system clearing account is credited.
    assert.equal(credit.account_scope, 'system');
    assert.equal(credit.system_account_type, 'clearing');
    assert.equal(Number(credit.amount), 40);

    // Confirm currency consistency across both postings.
    assert.equal(debit.currency.trim(), 'GBP');
    assert.equal(credit.currency.trim(), 'GBP');

    // Generate a unique key for an unaffordable withdrawal.
    const rejectedKey = randomUUID();

    // Attempt to withdraw £100 when only £60 is available.
    const rejected = await submitTransaction(
        customer,
        'withdrawal',
        {
            account_id: account.id,
            amount: '100.00'
        },
        rejectedKey
    );

    // Verify that insufficient funds produce HTTP 409.
    assert.equal(rejected.status, 409);

    // Confirm that the rejected withdrawal changes no balance.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        60
    );

    // Verify that no transaction record survived the rejection.
    const result = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE idempotency_key = $1
    `, [rejectedKey]);

    assert.equal(result.rows[0].count, 0);
});

/**
 * Verify transfers between two independent customers,
 * financial integrity and recipient account privacy.
 */
test('Inter-customer transfer preserves balances and privacy', async () => {
    // Create two independent authenticated customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create a separate bank account for each customer.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Transfer £35 from the sender to the recipient.
    const transfer = await submitTransaction(sender, 'transfer', {
        source_account_id: source.id,
        destination_account_id: destination.id,
        amount: '35.00',
        description: 'Automated inter-customer transfer'
    });

    // Verify successful transaction completion.
    assert.equal(transfer.status, 201);
    assert.equal(transfer.body.transaction.status, 'completed');

    // Ensure the recipient's private account details
    // are not exposed to the sender.
    assert.equal(transfer.body.destinationAccount, undefined);

    // Retrieve both balances using their respective owners.
    const senderBalance = await getBalance(sender, source.id);
    const recipientBalance = await getBalance(
        recipient,
        destination.id
    );

    // Verify the correct distribution of funds.
    assert.equal(Number(senderBalance), 65);
    assert.equal(Number(recipientBalance), 35);

    // Confirm that the transfer neither creates nor destroys money.
    assert.equal(
        Number(senderBalance) + Number(recipientBalance),
        100
    );

    // Retrieve the transfer's double-entry ledger postings.
    const { rows } = await pool.query(`
        SELECT
            p.entry_type,
            p.amount,
            p.currency,
            l.account_id,
            l.account_scope
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        JOIN public.ledger_accounts l
            ON l.id = p.ledger_account_id
        WHERE j.transaction_id = $1
    `, [transfer.body.transaction.id]);

    // Verify that exactly two ledger postings exist.
    assert.equal(rows.length, 2);

    // Identify the debit and credit postings.
    const debit = rows.find(row => row.entry_type === 'debit');
    const credit = rows.find(row => row.entry_type === 'credit');

    assert.ok(debit);
    assert.ok(credit);

    // Verify that the sender's liability account is debited.
    assert.equal(debit.account_id, source.id);
    assert.equal(debit.account_scope, 'customer');
    assert.equal(Number(debit.amount), 35);

    // Verify that the recipient's liability account is credited.
    assert.equal(credit.account_id, destination.id);
    assert.equal(credit.account_scope, 'customer');
    assert.equal(Number(credit.amount), 35);

    // Verify currency consistency.
    assert.equal(debit.currency.trim(), 'GBP');
    assert.equal(credit.currency.trim(), 'GBP');

    // Attempt to access the recipient's account as the sender.
    const unauthorized = await request(
        `/api/accounts/${destination.id}`,
        {
            headers: {
                Authorization: `Bearer ${sender.token}`
            }
        }
    );

    // Reject access to another customer's private account.
    assert.equal(unauthorized.status, 404);
});

/**
 * Verify duplicate-payment protection and reject
 * conflicting requests using the same idempotency key.
 */
test('Idempotency prevents duplicate financial transactions', async () => {
    // Create an independent synthetic customer and account.
    const customer = await createTestCustomer();
    const account = await createTestAccount(customer);

    // Generate a unique identifier for the deposit request.
    const key = randomUUID();

    // Define the original transaction request.
    const payload = {
        account_id: account.id,
        amount: '100.00',
        description: 'Automated idempotency test'
    };

    // Submit the original deposit.
    const original = await submitTransaction(
        customer,
        'deposit',
        payload,
        key
    );

    // Verify successful creation of a new transaction.
    assert.equal(original.status, 201);

    const transactionId = original.body.transaction.id;

    // Repeat the identical request using the same key.
    const replay = await submitTransaction(
        customer,
        'deposit',
        payload,
        key
    );

    // A repeated request must return the existing transaction.
    assert.equal(replay.status, 200);
    assert.equal(replay.body.transaction.id, transactionId);

    // Verify that the deposit was applied only once.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Attempt to reuse the key with a different amount.
    const conflict = await submitTransaction(
        customer,
        'deposit',
        {
            ...payload,
            amount: '200.00'
        },
        key
    );

    // Reject conflicting requests using HTTP 409.
    assert.equal(conflict.status, 409);

    // Verify that the conflicting request changes no balance.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Count transaction records, journals and postings
    // associated with the original idempotency key.
    const { rows } = await pool.query(`
        SELECT
            COUNT(DISTINCT t.id)::INTEGER AS transactions,
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(DISTINCT p.id)::INTEGER AS postings
        FROM public.transactions t
        LEFT JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        LEFT JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.idempotency_key = $1
    `, [key]);

    // Verify that no duplicate financial records exist.
    assert.equal(rows[0].transactions, 1);
    assert.equal(rows[0].journals, 1);
    assert.equal(rows[0].postings, 2);
});

/**
 * Verify idempotency protection under concurrent requests.
 * Simulates multiple identical payment submissions.
 */
test('Concurrent duplicate requests create only one transaction', async () => {
    // Create an independent synthetic customer and account.
    const customer = await createTestCustomer();
    const account = await createTestAccount(customer);

    // Use the same idempotency key for all five requests.
    const key = randomUUID();

    // Define the identical deposit request.
    const payload = {
        account_id: account.id,
        amount: '100.00',
        description: 'Concurrent duplicate deposit test'
    };

    // Submit five requests concurrently instead of sequentially.
    const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
            submitTransaction(
                customer,
                'deposit',
                payload,
                key
            )
        )
    );

    // Separate newly created transactions from replayed requests.
    const created = responses.filter(
        response => response.status === 201
    );

    const replayed = responses.filter(
        response => response.status === 200
    );

    // Exactly one request must create a new transaction.
    assert.equal(created.length, 1);

    // The remaining four requests must return the existing transaction.
    assert.equal(replayed.length, 4);

    // Retrieve the original transaction identifier.
    const transactionId = created[0].body.transaction.id;

    // Verify that every response references the same transaction.
    for (const response of responses) {
        assert.equal(
            response.body.transaction.id,
            transactionId
        );
    }

    // Verify that only £100 was credited, rather than £500.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Count the financial records associated with the shared key.
    const { rows } = await pool.query(`
        SELECT
            COUNT(DISTINCT t.id)::INTEGER AS transactions,
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(DISTINCT p.id)::INTEGER AS postings
        FROM public.transactions t
        LEFT JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        LEFT JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.idempotency_key = $1
    `, [key]);

    // Confirm that concurrent requests produced no duplicate records.
    assert.equal(rows[0].transactions, 1);
    assert.equal(rows[0].journals, 1);
    assert.equal(rows[0].postings, 2);
});

/**
 * Verify that concurrent transfers cannot spend
 * more money than the sender's available balance.
 */
test('Concurrent transfers prevent double spending', async () => {
    // Create two independent authenticated customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create separate bank accounts for both customers.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Generate five independent transaction identifiers.
    const keys = Array.from(
        { length: 5 },
        () => randomUUID()
    );

    // Submit five concurrent transfers of £40 each.
    const responses = await Promise.all(
        keys.map(key =>
            submitTransaction(
                sender,
                'transfer',
                {
                    source_account_id: source.id,
                    destination_account_id: destination.id,
                    amount: '40.00',
                    description: 'Concurrent double-spending test'
                },
                key
            )
        )
    );

    // Identify successful and rejected transfers.
    const successful = responses.filter(
        response => response.status === 201
    );

    const rejected = responses.filter(
        response => response.status === 409
    );

    // Only two transfers should succeed.
    assert.equal(successful.length, 2);

    // Three transfers must fail due to insufficient funds.
    assert.equal(rejected.length, 3);

    // Retrieve both customers' final balances.
    const senderBalance = await getBalance(sender, source.id);
    const recipientBalance = await getBalance(
        recipient,
        destination.id
    );

    // Verify that the sender retains £20.
    assert.equal(Number(senderBalance), 20);

    // Verify that the recipient receives exactly £80.
    assert.equal(Number(recipientBalance), 80);

    // Confirm that the total money remains unchanged.
    assert.equal(
        Number(senderBalance) + Number(recipientBalance),
        100
    );

    // Count financial records associated with all five requests.
    const { rows } = await pool.query(`
        SELECT
            COUNT(DISTINCT t.id)::INTEGER AS transactions,
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(DISTINCT p.id)::INTEGER AS postings
        FROM public.transactions t
        LEFT JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        LEFT JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.idempotency_key = ANY($1::UUID[])
    `, [keys]);

    // Only successful transfers should produce financial records.
    assert.equal(rows[0].transactions, 2);
    assert.equal(rows[0].journals, 2);
    assert.equal(rows[0].postings, 4);
});

/**
 * Verify complete financial rollback when ledger creation fails.
 * Run this test only in the dedicated fault-injection database.
 */
test('Ledger failure rolls back the entire financial transaction', {
    skip: TEST_DATABASE !== 'fintrans_rollback_test'
}, async () => {

    // Verify that the controlled failure trigger is installed.
    const trigger = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM pg_trigger
        WHERE tgname = 'test_ledger_rollback'
          AND tgrelid = 'public.ledger_postings'::regclass
          AND tgenabled IN ('O', 'A')
    `);

    assert.equal(trigger.rows[0].count, 1);

    // Create two independent synthetic customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create separate accounts for both customers.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Generate a unique identifier for the failing transfer.
    const key = randomUUID();

    // Submit a transfer that deliberately triggers ledger failure.
    const failed = await submitTransaction(
        sender,
        'transfer',
        {
            source_account_id: source.id,
            destination_account_id: destination.id,
            amount: '40.00',
            description: 'FINTRANS_ROLLBACK_TEST'
        },
        key
    );

    // Verify that the API reports an internal operation failure.
    assert.equal(failed.status, 500);

    // Confirm that the sender's original balance is restored.
    assert.equal(
        Number(await getBalance(sender, source.id)),
        100
    );

    // Confirm that the recipient received no money.
    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        0
    );

    // Check for surviving transaction records.
    const { rows } = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE idempotency_key = $1
    `, [key]);

    assert.equal(rows[0].count, 0);

    // Verify that only the original deposit journal and
    // its two postings remain for these synthetic accounts.
    const ledger = await pool.query(`
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(DISTINCT p.id)::INTEGER AS postings
        FROM public.transactions t
        JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.source_account_id IN ($1, $2)
           OR t.destination_account_id IN ($1, $2)
    `, [source.id, destination.id]);

    assert.equal(ledger.rows[0].journals, 1);
    assert.equal(ledger.rows[0].postings, 2);

    console.log('Financial rollback verified successfully');
});
