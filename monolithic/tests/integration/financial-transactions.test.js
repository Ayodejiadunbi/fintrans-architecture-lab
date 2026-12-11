/**
 * FinTrans financial transaction integration tests.
 * Protects the main database from accidental test operations.
 */

// Import Node.js testing and assertion functions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { changeSyntheticUserRole, verifySyntheticCustomer } from '../fixtures/privileged-user.fixture.js';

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
async function createTestCustomer({
    eligible = true,
    riskLevel = 'low',
    accountLedgerFailure = false
} = {}) {
    // Generate a unique email and secure temporary password.
    const prefix = accountLedgerFailure ? 'test-account-ledger-' : 'test-';
    const email = `${prefix}${randomUUID()}@example.com`;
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

    if (eligible) {
        await verifySyntheticCustomer(TEST_DATABASE, registration.body.user.id, email, riskLevel);
    }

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
 * @param {string} [currency] - Optional requested currency.
 * @returns {Promise<Object>} Newly created bank account.
 */
async function createTestAccount(
    customer,
    accountType = 'current',
    currency
) {
    // Submit an authenticated account creation request.
    const response = await request('/api/accounts', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${customer.token}`
        },
        body: JSON.stringify({
            account_type: accountType,
            // Undefined currency is omitted from the JSON request.
            currency
        })
    });

    // Verify successful account creation.
    assert.equal(response.status, 201);

    // Extract the newly created account.
    const account = response.body.account;

    // Verify account identity, currency and opening balance.
    assert.ok(account.id);
    // Expect GBP when no currency is supplied.
    // Otherwise, expect the normalised requested currency.
    const expectedCurrency =
        currency === undefined
            ? 'GBP'
            : currency.trim().toUpperCase();

    assert.equal(account.currency.trim(), expectedCurrency);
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

test('Ineligible customer cannot move funds or leave a transaction behind', async () => {
    const customer = await createTestCustomer({ eligible: false });
    const account = await createTestAccount(customer);
    const key = randomUUID();

    const result = await submitTransaction(customer, 'deposit', {
        account_id: account.id,
        amount: '10.00'
    }, key);

    assert.equal(result.status, 403);
    assert.equal(Number(await getBalance(customer, account.id)), 0);
    const transaction = await pool.query(
        'SELECT id FROM public.transactions WHERE idempotency_key = $1',
        [key]
    );
    assert.equal(transaction.rowCount, 0);
});

test('Concurrent deposits on separate accounts share one daily allowance', async () => {
    const customer = await createTestCustomer({ riskLevel: 'medium' });
    const accounts = [await createTestAccount(customer), await createTestAccount(customer, 'savings')];
    const keys = [randomUUID(), randomUUID()];
    const payloads = accounts.map(account => ({ account_id: account.id, amount: '60.00' }));

    const results = await Promise.all(payloads.map((payload, index) =>
        submitTransaction(customer, 'deposit', payload, keys[index])
    ));

    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    assert.equal(results.find(result => result.status === 409).body.message, 'Transaction limit exceeded');

    const winner = results.findIndex(result => result.status === 201);
    const replay = await submitTransaction(customer, 'deposit', payloads[winner], keys[winner]);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.transaction.id, results[winner].body.transaction.id);

    const balanceAmounts = await Promise.all(accounts.map(account => getBalance(customer, account.id)));
    assert.deepEqual(balanceAmounts.map(Number).sort((a, b) => a - b), [0, 60]);
});

test('Application role cannot change balances or completion timestamps directly', async () => {
    const statements = [
        'UPDATE public.accounts SET balance = 1 WHERE false',
        'INSERT INTO public.accounts (balance) VALUES (1)',
        'UPDATE public.transactions SET completed_at = now() WHERE false',
        "UPDATE public.transactions SET status = 'completed' WHERE false"
    ];

    for (const statement of statements) {
        await assert.rejects(pool.query(statement), { code: '42501' });
    }
});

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

    // Retrieve notifications generated by the concurrent requests.
    const { rows: notifications } = await pool.query(`
        SELECT user_id,
               title,
               notification_type,
               is_read
        FROM public.notifications
        WHERE transaction_id = $1
    `, [transactionId]);

    // Five identical requests must generate only one notification.
    assert.equal(notifications.length, 1);

    // Verify that the notification belongs to the correct customer.
    assert.equal(notifications[0].user_id, customer.id);

    // Verify the notification title and classification.
    assert.equal(notifications[0].title, 'Money credited');
    assert.equal(notifications[0].notification_type, 'transaction');

    // Confirm that the new notification is unread.
    assert.equal(notifications[0].is_read, false);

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

    // Retrieve notifications associated with all five transfer requests.
    const { rows: notifications } = await pool.query(`
        SELECT n.transaction_id,
               n.user_id,
               n.title,
               n.notification_type
        FROM public.notifications n
        INNER JOIN public.transactions t
            ON t.id = n.transaction_id
        WHERE t.idempotency_key = ANY($1::UUID[])
    `, [keys]);

    // Two successful transfers must generate four notifications.
    assert.equal(notifications.length, 4);

    // Retrieve the identifiers of the successful transactions.
    const successfulIds = successful.map(
        response => response.body.transaction.id
    );

    // Verify notification integrity for each successful transfer.
    for (const transactionId of successfulIds) {

        // Retrieve notifications belonging to this transaction.
        const transactionNotifications = notifications.filter(
            notification => notification.transaction_id === transactionId
        );

        // Each successful transfer must notify both participants.
        assert.equal(transactionNotifications.length, 2);

        // Identify the sender's notification.
        const senderNotification = transactionNotifications.find(
            notification => notification.user_id === sender.id
        );

        // Identify the recipient's notification.
        const recipientNotification = transactionNotifications.find(
            notification => notification.user_id === recipient.id
        );

        // Confirm that both participants received notifications.
        assert.ok(senderNotification);
        assert.ok(recipientNotification);

        // Verify that the notification reflects the movement of funds.
        assert.equal(senderNotification.title, 'Money debited');
        assert.equal(recipientNotification.title, 'Money credited');

        // Verify the financial notification classification.
        assert.equal(senderNotification.notification_type, 'transaction');
        assert.equal(recipientNotification.notification_type, 'transaction');
    }

    // Confirm that every notification references a successful transfer.
    for (const notification of notifications) {
        assert.ok(
            successfulIds.includes(notification.transaction_id)
        );
    }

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


/**
 * FUNCTION: createTestAdministrator
 *
 * PURPOSE:
 * Creates and authenticates a synthetic administrator
 * exclusively for automated integration testing.
 *
 * @returns {Promise<Object>} Administrator ID and JWT.
 */
async function createTestAdministrator() {

    // Restrict administrator creation to approved test databases.
    const database = await pool.query(
        'SELECT current_database() AS name'
    );

    assert.ok(
        ALLOWED_TEST_DATABASES.includes(database.rows[0].name),
        'Unsafe database: administrator creation aborted'
    );

    // Generate unique synthetic administrator credentials.
    const email = `admin-${randomUUID()}@example.com`;
    const password = randomBytes(24).toString('hex');

    // Register the test user through the existing API.
    const registration = await request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
            full_name: 'FinTrans Test Administrator',
            email,
            password
        })
    });

    // Confirm successful registration.
    assert.equal(registration.status, 201);

    const userId = registration.body.user.id;

    // Promote the synthetic user directly in the test database.
    // This operation must never become a public API endpoint.
    const promotion = await changeSyntheticUserRole({
        database: TEST_DATABASE,
        userId,
        email,
        expectedRole: 'customer',
        newRole: 'admin'
    });

    // Confirm that exactly one test user was promoted.
    assert.equal(promotion.rowCount, 1);
    assert.equal(promotion.rows[0].role, 'admin');

    // Authenticate again to obtain a fresh administrator JWT.
    const login = await request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
    });

    // Verify successful authentication.
    assert.equal(login.status, 200);
    assert.ok(login.body.token);

    // Verify the authenticated administrator identity.
    const identity = await request('/api/auth/me', {
        headers: {
            Authorization: `Bearer ${login.body.token}`
        }
    });

    assert.equal(identity.status, 200);
    assert.equal(identity.body.user.sub, userId);
    assert.equal(identity.body.user.role, 'admin');

    // Return credentials for protected reversal tests.
    return {
        id: userId,
        email,
        token: login.body.token
    };
}


/**
 * FUNCTION: submitReversal
 *
 * PURPOSE:
 * Sends an authenticated financial reversal request.
 *
 * @param {Object} administrator - Authenticated user.
 * @param {string} transactionId - Original transaction UUID.
 * @param {string} reason - Reversal justification.
 * @param {string} key - Unique idempotency key.
 * @returns {Promise<Object>} HTTP response.
 */
async function submitReversal(
    administrator,
    transactionId,
    reason,
    key = randomUUID()
) {

    // Submit the reversal request to the protected endpoint.
    return request(
        `/api/transactions/${transactionId}/reverse`,
        {
            method: 'POST',

            // Supply authentication and idempotency headers.
            headers: {
                Authorization: `Bearer ${administrator.token}`,
                'Idempotency-Key': key
            },

            // Supply the reason without controlling the amount.
            body: JSON.stringify({ reason })
        }
    );
}


/**
 * Verify that a deposit reversal restores the original
 * balance while preserving financial and audit records.
 */
test('Deposit reversal preserves ledger and audit integrity', async () => {

    // Create independent synthetic customer and administrator.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account with a zero opening balance.
    const account = await createTestAccount(customer);

    // Deposit simulated funds into the account.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Verify successful deposit processing.
    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;

    // Confirm the customer received the deposited funds.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Define the administrator's reversal justification.
    const reason = 'Correction of erroneous test deposit';

    // Reverse the original deposit.
    const response = await submitReversal(
        administrator,
        original.id,
        reason
    );

    // Verify that a new reversal was created.
    assert.equal(
        response.status,
        201,
        JSON.stringify(response.body)
    );

    assert.equal(response.body.replayed, false);

    const reversal = response.body.transaction;

    // Confirm the reversal has its own unique identity.
    assert.notEqual(reversal.id, original.id);
    assert.ok(reversal.reference.startsWith('FTX-REV-'));

    // Verify the relationship with the original deposit.
    assert.equal(
        reversal.reversal_of_transaction_id,
        original.id
    );

    // A deposit reversal must behave as a withdrawal.
    assert.equal(reversal.transaction_type, 'withdrawal');
    assert.equal(reversal.source_account_id, account.id);
    assert.equal(reversal.destination_account_id, null);

    // Verify the exact financial details.
    assert.equal(reversal.amount, original.amount);
    assert.equal(reversal.currency, original.currency);
    assert.equal(reversal.status, 'completed');

    // Confirm the balance returned to its original value.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        0
    );

    // Verify that the original deposit remains completed.
    const originalRecord = await pool.query(
        `
        SELECT status, amount, reversal_of_transaction_id
        FROM public.transactions
        WHERE id = $1
        `,
        [original.id]
    );

    assert.equal(originalRecord.rows[0].status, 'completed');
    assert.equal(originalRecord.rows[0].amount, original.amount);
    assert.equal(
        originalRecord.rows[0].reversal_of_transaction_id,
        null
    );

    // Verify both transactions have balanced ledger journals.
    const ledger = await pool.query(
        `
        SELECT
            j.transaction_id,
            COUNT(p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id IN ($1, $2)
        GROUP BY j.transaction_id
        `,
        [original.id, reversal.id]
    );

    // Require one journal for each financial transaction.
    assert.equal(ledger.rowCount, 2);

    // Require two balanced postings in each journal.
    for (const journal of ledger.rows) {
        assert.equal(journal.postings, 2);
        assert.equal(journal.balanced, true);
    }

    // Verify the administrator's audit record.
    const audit = await pool.query(
        `
        SELECT user_id, action, details, status
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
        `,
        [reversal.id]
    );

    // Require exactly one successful audit record.
    assert.equal(audit.rowCount, 1);
    assert.equal(audit.rows[0].user_id, administrator.id);
    assert.equal(audit.rows[0].status, 'success');
    assert.equal(audit.rows[0].details.reason, reason);

    // Confirm the audit record identifies the original deposit.
    assert.equal(
        audit.rows[0].details.original_transaction_id,
        original.id
    );
});


/**
 * Verify that reversing a completed withdrawal
 * restores customer funds without modifying
 * the original financial transaction.
 */
test('Withdrawal reversal restores customer funds', async () => {

    // Create independent customer and administrator identities.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account.
    const account = await createTestAccount(customer);

    // Fund the account with a simulated deposit of £100.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Confirm successful funding.
    assert.equal(deposit.status, 201);

    // Withdraw £40 from the customer account.
    const withdrawal = await submitTransaction(
        customer,
        'withdrawal',
        {
            account_id: account.id,
            amount: '40.00'
        }
    );

    // Confirm successful withdrawal.
    assert.equal(withdrawal.status, 201);

    const original = withdrawal.body.transaction;

    // Verify that £60 remains in the account.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        60
    );

    // Reverse the withdrawal through the administrator API.
    const response = await submitReversal(
        administrator,
        original.id,
        'Correction of erroneous test withdrawal'
    );

    // Verify successful reversal creation.
    assert.equal(
        response.status,
        201,
        JSON.stringify(response.body)
    );

    assert.equal(response.body.replayed, false);

    const reversal = response.body.transaction;

    // A withdrawal reversal must behave as a deposit.
    assert.equal(reversal.transaction_type, 'deposit');

    // Confirm the correct direction of funds.
    assert.equal(reversal.source_account_id, null);
    assert.equal(reversal.destination_account_id, account.id);

    // Verify the original transaction relationship.
    assert.equal(
        reversal.reversal_of_transaction_id,
        original.id
    );

    // Preserve the original amount and currency.
    assert.equal(reversal.amount, original.amount);
    assert.equal(reversal.currency, original.currency);
    assert.equal(reversal.status, 'completed');

    // Confirm the original £100 balance is restored.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Verify that the original withdrawal remains completed.
    const originalRecord = await pool.query(
        `
        SELECT status
        FROM public.transactions
        WHERE id = $1
        `,
        [original.id]
    );

    assert.equal(originalRecord.rows[0].status, 'completed');

    // Verify that the reversal has balanced ledger postings.
    const ledger = await pool.query(
        `
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id = $1
        `,
        [reversal.id]
    );

    // Require one journal and two balanced postings.
    assert.equal(ledger.rows[0].journals, 1);
    assert.equal(ledger.rows[0].postings, 2);
    assert.equal(ledger.rows[0].balanced, true);

    // Verify administrator accountability.
    const audit = await pool.query(
        `
        SELECT user_id, status
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
        `,
        [reversal.id]
    );

    // Require exactly one successful reversal audit record.
    assert.equal(audit.rowCount, 1);
    assert.equal(audit.rows[0].user_id, administrator.id);
    assert.equal(audit.rows[0].status, 'success');
});


/**
 * Verify that reversing an inter-customer transfer
 * restores both customer balances while preserving
 * the original transaction and accounting records.
 */
test('Transfer reversal restores both customer balances', async () => {

    // Create two independent customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create an authorised administrator.
    const administrator = await createTestAdministrator();

    // Create separate accounts for both customers.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(
        sender,
        'deposit',
        {
            account_id: source.id,
            amount: '100.00'
        }
    );

    // Confirm successful deposit processing.
    assert.equal(deposit.status, 201);

    // Transfer £40 from the sender to the recipient.
    const transfer = await submitTransaction(
        sender,
        'transfer',
        {
            source_account_id: source.id,
            destination_account_id: destination.id,
            amount: '40.00'
        }
    );

    // Confirm successful transfer processing.
    assert.equal(transfer.status, 201);

    const original = transfer.body.transaction;

    // Verify both balances after the original transfer.
    assert.equal(
        Number(await getBalance(sender, source.id)),
        60
    );

    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        40
    );

    // Reverse the transfer through the administrator API.
    const response = await submitReversal(
        administrator,
        original.id,
        'Correction of erroneous inter-customer transfer'
    );

    // Verify successful reversal creation.
    assert.equal(
        response.status,
        201,
        JSON.stringify(response.body)
    );

    assert.equal(response.body.replayed, false);

    const reversal = response.body.transaction;

    // Verify the reversal has a separate identity.
    assert.notEqual(reversal.id, original.id);
    assert.ok(reversal.reference.startsWith('FTX-REV-'));

    // A transfer reversal remains a transfer.
    assert.equal(reversal.transaction_type, 'transfer');

    // Confirm the direction of funds has been reversed.
    assert.equal(
        reversal.source_account_id,
        destination.id
    );

    assert.equal(
        reversal.destination_account_id,
        source.id
    );

    // Verify the relationship with the original transfer.
    assert.equal(
        reversal.reversal_of_transaction_id,
        original.id
    );

    // Preserve the original financial amount and currency.
    assert.equal(reversal.amount, original.amount);
    assert.equal(reversal.currency, original.currency);
    assert.equal(reversal.status, 'completed');

    // Verify that the sender's £100 balance is restored.
    assert.equal(
        Number(await getBalance(sender, source.id)),
        100
    );

    // Verify that the recipient's balance returns to zero.
    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        0
    );

    // Verify that the original transfer remains completed.
    const originalRecord = await pool.query(
        `
        SELECT status, source_account_id,
               destination_account_id, amount
        FROM public.transactions
        WHERE id = $1
        `,
        [original.id]
    );

    assert.equal(originalRecord.rows[0].status, 'completed');
    assert.equal(originalRecord.rows[0].source_account_id, source.id);
    assert.equal(originalRecord.rows[0].destination_account_id, destination.id);
    assert.equal(originalRecord.rows[0].amount, original.amount);

    // Verify balanced journals for both financial transactions.
    const ledger = await pool.query(
        `
        SELECT
            j.transaction_id,
            COUNT(p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id IN ($1, $2)
        GROUP BY j.transaction_id
        `,
        [original.id, reversal.id]
    );

    // Require two independent balanced journals.
    assert.equal(ledger.rowCount, 2);

    for (const journal of ledger.rows) {
        assert.equal(journal.postings, 2);
        assert.equal(journal.balanced, true);
    }

    // Verify that each reversal posting compensates
    // for the corresponding original ledger posting.
    const compensation = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS matched_postings
        FROM public.ledger_postings original_posting
        JOIN public.ledger_journals original_journal
            ON original_journal.id = original_posting.journal_id
        JOIN public.ledger_postings reversal_posting
            ON reversal_posting.ledger_account_id =
               original_posting.ledger_account_id
           AND reversal_posting.amount = original_posting.amount
           AND reversal_posting.currency = original_posting.currency
           AND reversal_posting.entry_type <> original_posting.entry_type
        JOIN public.ledger_journals reversal_journal
            ON reversal_journal.id = reversal_posting.journal_id
        WHERE original_journal.transaction_id = $1
          AND reversal_journal.transaction_id = $2
        `,
        [original.id, reversal.id]
    );

    // Require both original postings to be compensated.
    assert.equal(
        compensation.rows[0].matched_postings,
        2
    );

    // Verify administrator accountability.
    const audit = await pool.query(
        `
        SELECT user_id, status, details
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
        `,
        [reversal.id]
    );

    // Require exactly one successful administrator audit record.
    assert.equal(audit.rowCount, 1);
    assert.equal(audit.rows[0].user_id, administrator.id);
    assert.equal(audit.rows[0].status, 'success');

    // Confirm the audit record identifies the original transfer.
    assert.equal(
        audit.rows[0].details.original_transaction_id,
        original.id
    );
});


/**
 * Verify that financial reversals require authentication
 * and current administrator privileges.
 */
test('Reversal endpoint enforces administrator privileges', async () => {

    // Create a customer and an authorised administrator.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create and fund a customer account.
    const account = await createTestAccount(customer);

    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Confirm successful deposit processing.
    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;
    const reason = 'Correction of erroneous test deposit';

    // Attempt reversal without an authentication token.
    const unauthenticated = await request(
        `/api/transactions/${original.id}/reverse`,
        {
            method: 'POST',
            headers: {
                'Idempotency-Key': randomUUID()
            },
            body: JSON.stringify({ reason })
        }
    );

    // Unauthenticated requests must be rejected.
    assert.equal(unauthenticated.status, 401);

    // Attempt reversal using an ordinary customer token.
    const forbidden = await submitReversal(
        customer,
        original.id,
        reason
    );

    // Customers must not have reversal privileges.
    assert.equal(forbidden.status, 403);

    // Attempt to impersonate an administrator through
    // malicious properties supplied in the request body.
    const impersonation = await request(
        `/api/transactions/${original.id}/reverse`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${customer.token}`,
                'Idempotency-Key': randomUUID()
            },
            body: JSON.stringify({
                reason,
                userId: administrator.id,
                role: 'admin'
            })
        }
    );

    // Client-supplied identity and role must be ignored.
    assert.equal(impersonation.status, 403);

    // Remove the administrator's privileges in the
    // isolated testing database.
    const demotion = await changeSyntheticUserRole({
        database: TEST_DATABASE,
        userId: administrator.id,
        email: administrator.email,
        expectedRole: 'admin',
        newRole: 'customer'
    });

    // Confirm the administrator was successfully demoted.
    assert.equal(demotion.rowCount, 1);

    // Attempt reversal using the previously issued admin JWT.
    const staleToken = await submitReversal(
        administrator,
        original.id,
        reason
    );

    // Outdated JWT privileges must not grant access.
    assert.equal(staleToken.status, 403);

    // Verify that no unauthorised request moved money.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        100
    );

    // Verify that no reversal transaction was created.
    const reversals = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
        `,
        [original.id]
    );

    assert.equal(reversals.rows[0].count, 0);
});


/**
 * Verify that repeated reversal requests cannot
 * create duplicate financial compensation.
 */
test('Reversal idempotency prevents duplicate compensation', async () => {

    // Create synthetic customer and administrator identities.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account.
    const account = await createTestAccount(customer);

    // Fund the account with £100.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Confirm successful deposit processing.
    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;

    // Generate a unique identifier for the reversal request.
    const key = randomUUID();

    // Define the original reversal justification.
    const reason = 'Correction of erroneous test deposit';

    // Submit the first reversal request.
    const first = await submitReversal(
        administrator,
        original.id,
        reason,
        key
    );

    // Confirm that a new reversal was created.
    assert.equal(first.status, 201);
    assert.equal(first.body.replayed, false);

    const reversal = first.body.transaction;

    // Repeat the identical request using the same key.
    const replay = await submitReversal(
        administrator,
        original.id,
        reason,
        key
    );

    // The existing reversal must be returned.
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);

    // Confirm that no new transaction identity was generated.
    assert.equal(
        replay.body.transaction.id,
        reversal.id
    );

    // Attempt to reuse the same key with a different reason.
    const modifiedRequest = await submitReversal(
        administrator,
        original.id,
        'Different reversal justification',
        key
    );

    // Reject changes to an existing idempotent request.
    assert.equal(modifiedRequest.status, 409);

    // Attempt another reversal using a completely new key.
    const duplicateReversal = await submitReversal(
        administrator,
        original.id,
        reason,
        randomUUID()
    );

    // An original transaction cannot be reversed twice.
    assert.equal(duplicateReversal.status, 409);

    // Attempt to reverse the reversal itself.
    const reverseReversal = await submitReversal(
        administrator,
        reversal.id,
        'Attempt to reverse an existing reversal',
        randomUUID()
    );

    // Reversing an existing reversal must be prohibited.
    assert.equal(reverseReversal.status, 409);

    // Confirm that the customer balance remains zero.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        0
    );

    // Count all reversals linked to the original transaction.
    const transactions = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
        `,
        [original.id]
    );

    // Require exactly one reversal transaction.
    assert.equal(transactions.rows[0].count, 1);

    // Count the financial records created by the reversal.
    const ledger = await pool.query(
        `
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(p.id)::INTEGER AS postings
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id = $1
        `,
        [reversal.id]
    );

    // Repeated requests must not duplicate accounting entries.
    assert.equal(ledger.rows[0].journals, 1);
    assert.equal(ledger.rows[0].postings, 2);

    // Count successful administrator audit records.
    const audit = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
          AND status = 'success'
        `,
        [reversal.id]
    );

    // Require exactly one successful reversal audit record.
    assert.equal(audit.rows[0].count, 1);
});


/**
 * Verify that concurrent reversal requests using
 * the same idempotency key create only one reversal.
 */
test('Concurrent reversal requests create only one reversal', async () => {

    // Create synthetic customer and administrator identities.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account.
    const account = await createTestAccount(customer);

    // Fund the account with £100.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Confirm successful deposit processing.
    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;

    // Generate one shared idempotency key.
    const key = randomUUID();

    // Define one shared reversal justification.
    const reason = 'Concurrent reversal integrity test';

    // Submit five concurrent HTTP reversal requests.
    const responses = await Promise.all(
        Array.from(
            { length: 5 },
            () => submitReversal(
                administrator,
                original.id,
                reason,
                key
            )
        )
    );

    // Identify the request that created the reversal.
    const created = responses.filter(
        response => response.status === 201
    );

    // Identify requests that returned the existing reversal.
    const replayed = responses.filter(
        response => response.status === 200
    );

    // Exactly one request must create a reversal.
    assert.equal(
        created.length,
        1,
        JSON.stringify(responses)
    );

    // The remaining four requests must be replays.
    assert.equal(replayed.length, 4);

    const reversal = created[0].body.transaction;

    // Verify that the original successful request
    // is not classified as a replay.
    assert.equal(created[0].body.replayed, false);

    // Verify that every response identifies the same reversal.
    for (const response of responses) {
        assert.equal(
            response.body.transaction.id,
            reversal.id
        );
    }

    // Confirm that all replay responses are correctly labelled.
    for (const response of replayed) {
        assert.equal(response.body.replayed, true);
    }

    // Confirm that the customer balance was reduced only once.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        0
    );

    // Count all reversal transactions linked to the deposit.
    const transactions = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
        `,
        [original.id]
    );

    // Require exactly one reversal transaction.
    assert.equal(transactions.rows[0].count, 1);

    // Verify that concurrent requests did not duplicate
    // the financial journal or its ledger postings.
    const ledger = await pool.query(
        `
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id = $1
        `,
        [reversal.id]
    );

    // Require one journal and two balanced postings.
    assert.equal(ledger.rows[0].journals, 1);
    assert.equal(ledger.rows[0].postings, 2);
    assert.equal(ledger.rows[0].balanced, true);

    // Count successful administrator audit records.
    const audit = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
          AND status = 'success'
        `,
        [reversal.id]
    );

    // Require exactly one successful reversal audit record.
    assert.equal(audit.rows[0].count, 1);
});


/**
 * Verify that concurrent reversal requests with different
 * idempotency keys cannot reverse one transaction twice.
 */
test('Concurrent distinct reversal requests prevent duplicate compensation', async () => {

    // Create synthetic customer and administrator identities.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account.
    const account = await createTestAccount(customer);

    // Deposit £200 into the customer account.
    const funding = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '200.00'
        }
    );

    assert.equal(funding.status, 201);

    // Create a separate £100 deposit to be reversed.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;

    // Confirm that the account contains £300.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        300
    );

    // Generate five different idempotency keys.
    const keys = Array.from(
        { length: 5 },
        () => randomUUID()
    );

    // Submit five concurrent requests for the same transaction.
    const responses = await Promise.all(
        keys.map(
            key => submitReversal(
                administrator,
                original.id,
                'Concurrent distinct reversal integrity test',
                key
            )
        )
    );

    // Identify successfully created reversals.
    const created = responses.filter(
        response => response.status === 201
    );

    // Identify rejected duplicate reversal requests.
    const rejected = responses.filter(
        response => response.status === 409
    );

    // Only one request must create a reversal.
    assert.equal(
        created.length,
        1,
        JSON.stringify(responses)
    );

    // All four remaining requests must be rejected.
    assert.equal(rejected.length, 4);

    const reversal = created[0].body.transaction;

    // Confirm that the successful request is not a replay.
    assert.equal(created[0].body.replayed, false);

    // Verify that only £100 was removed from the account.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        200
    );

    // Count all reversals linked to the original deposit.
    const transactions = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
        `,
        [original.id]
    );

    // Require exactly one reversal transaction.
    assert.equal(transactions.rows[0].count, 1);

    // Verify the financial journal and its ledger postings.
    const ledger = await pool.query(
        `
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE j.transaction_id = $1
        `,
        [reversal.id]
    );

    // Require one journal and two balanced postings.
    assert.equal(ledger.rows[0].journals, 1);
    assert.equal(ledger.rows[0].postings, 2);
    assert.equal(ledger.rows[0].balanced, true);

    // Count successful administrator audit records.
    const audit = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.audit_logs
        WHERE resource_id = $1
          AND action = 'TRANSACTION_REVERSAL'
          AND status = 'success'
        `,
        [reversal.id]
    );

    // Require exactly one successful reversal audit record.
    assert.equal(audit.rows[0].count, 1);
});


/**
 * Verify that a reversal cannot create a negative
 * customer balance or incomplete accounting records.
 */
test('Reversal rejects insufficient funds without financial changes', async () => {

    // Create synthetic customer and administrator identities.
    const customer = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create a customer account.
    const account = await createTestAccount(customer);

    // Deposit £100 into the customer account.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    // Confirm successful deposit processing.
    assert.equal(deposit.status, 201);

    const original = deposit.body.transaction;

    // Withdraw £80 from the account.
    const withdrawal = await submitTransaction(
        customer,
        'withdrawal',
        {
            account_id: account.id,
            amount: '80.00'
        }
    );

    // Confirm successful withdrawal.
    assert.equal(withdrawal.status, 201);

    // Verify that only £20 remains available.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        20
    );

    // Generate an idempotency key for the reversal.
    const key = randomUUID();

    // Attempt to reverse the original £100 deposit.
    const response = await submitReversal(
        administrator,
        original.id,
        'Insufficient funds reversal integrity test',
        key
    );

    // Reject the reversal because available funds are insufficient.
    assert.equal(
        response.status,
        409,
        JSON.stringify(response.body)
    );

    // Verify the specific reason for rejection.
    assert.equal(
        response.body.message,
        'Insufficient funds for reversal'
    );

    // Confirm that the remaining £20 has not been modified.
    assert.equal(
        Number(await getBalance(customer, account.id)),
        20
    );

    // Verify that no reversal transaction remains in the database.
    const transactions = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
           OR idempotency_key = $2
        `,
        [original.id, key]
    );

    // Require complete removal of the unsuccessful reversal.
    assert.equal(transactions.rows[0].count, 0);

    // Verify that the original deposit remains completed.
    const originalRecord = await pool.query(
        `
        SELECT status, amount
        FROM public.transactions
        WHERE id = $1
        `,
        [original.id]
    );

    assert.equal(originalRecord.rows[0].status, 'completed');
    assert.equal(originalRecord.rows[0].amount, original.amount);

    // Verify that only the original deposit and withdrawal
    // have financial journals associated with this account.
    const ledger = await pool.query(
        `
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(p.id)::INTEGER AS postings
        FROM public.transactions t
        JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.source_account_id = $1
           OR t.destination_account_id = $1
        `,
        [account.id]
    );

    // Require two original journals and four postings.
    assert.equal(ledger.rows[0].journals, 2);
    assert.equal(ledger.rows[0].postings, 4);

    // Verify that no successful reversal audit was recorded.
    const audit = await pool.query(
        `
        SELECT COUNT(*)::INTEGER AS count
        FROM public.audit_logs
        WHERE action = 'TRANSACTION_REVERSAL'
          AND status = 'success'
          AND details->>'original_transaction_id' = $1
        `,
        [original.id]
    );

    assert.equal(audit.rows[0].count, 0);
});


/**
 * Verify that a simulated ledger failure during a reversal
 * rolls back every financial change.
 *
 * This test runs exclusively against the rollback database.
 */
test(
    'Ledger failure rolls back the entire reversal',
    {
        skip: TEST_DATABASE !== 'fintrans_rollback_test'
    },
    async () => {

        // Confirm that the fault-injection trigger is enabled.
        const trigger = await pool.query(
            `
            SELECT tgname, tgenabled
            FROM pg_trigger
            WHERE tgname = 'test_ledger_rollback'
              AND tgrelid = 'public.ledger_postings'::regclass
              AND tgenabled = 'O'
            `
        );

        assert.equal(
            trigger.rowCount,
            1,
            'Ledger failure trigger must be enabled'
        );

        // Create independent customer and administrator identities.
        const customer = await createTestCustomer();
        const administrator = await createTestAdministrator();

        // Create a customer account.
        const account = await createTestAccount(customer);

        // Deposit £100 and mark the transaction for reversal testing.
        // The original deposit must succeed normally.
        const deposit = await submitTransaction(
            customer,
            'deposit',
            {
                account_id: account.id,
                amount: '100.00',
                description: 'FINTRANS_REVERSAL_ROLLBACK_TEST'
            }
        );

        assert.equal(deposit.status, 201);

        const original = deposit.body.transaction;

        // Confirm the original transaction contains the test marker.
        assert.equal(
            original.description,
            'FINTRANS_REVERSAL_ROLLBACK_TEST'
        );

        // Verify the account balance before attempting reversal.
        assert.equal(
            Number(await getBalance(customer, account.id)),
            100
        );

        // Generate a unique reversal idempotency key.
        const key = randomUUID();

        // Attempt reversal of the marked deposit.
        // The database trigger will deliberately reject ledger creation.
        const response = await submitReversal(
            administrator,
            original.id,
            'Simulated reversal ledger failure test',
            key
        );

        // Require an internal server error.
        assert.equal(
            response.status,
            500,
            JSON.stringify(response.body)
        );

        // Verify that PostgreSQL restored the customer balance.
        assert.equal(
            Number(await getBalance(customer, account.id)),
            100
        );

        // Verify that the failed reversal transaction was removed.
        const transactions = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM public.transactions
            WHERE reversal_of_transaction_id = $1
               OR idempotency_key = $2
            `,
            [original.id, key]
        );

        assert.equal(transactions.rows[0].count, 0);

        // Verify that the original deposit remains completed.
        const originalRecord = await pool.query(
            `
            SELECT status, amount
            FROM public.transactions
            WHERE id = $1
            `,
            [original.id]
        );

        assert.equal(originalRecord.rows[0].status, 'completed');
        assert.equal(originalRecord.rows[0].amount, original.amount);

        // Verify that only the original deposit journal remains.
        const ledger = await pool.query(
            `
            SELECT
                COUNT(DISTINCT j.id)::INTEGER AS journals,
                COUNT(p.id)::INTEGER AS postings,
                SUM(
                    CASE
                        WHEN p.entry_type = 'debit'
                        THEN p.amount
                        ELSE -p.amount
                    END
                ) = 0 AS balanced
            FROM public.transactions t
            JOIN public.ledger_journals j
                ON j.transaction_id = t.id
            JOIN public.ledger_postings p
                ON p.journal_id = j.id
            WHERE t.source_account_id = $1
               OR t.destination_account_id = $1
            `,
            [account.id]
        );

        // Require one original journal and two balanced postings.
        assert.equal(ledger.rows[0].journals, 1);
        assert.equal(ledger.rows[0].postings, 2);
        assert.equal(ledger.rows[0].balanced, true);

        // Verify that no successful reversal audit record exists.
        const audit = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM public.audit_logs
            WHERE action = 'TRANSACTION_REVERSAL'
              AND status = 'success'
              AND details->>'original_transaction_id' = $1
            `,
            [original.id]
        );

        assert.equal(audit.rows[0].count, 0);
    }
);


/**
 * Verify that failure during reversal audit logging
 * rolls back all financial and accounting changes.
 *
 * This test runs exclusively against the rollback database.
 */
test(
    'Audit failure rolls back the entire reversal',
    {
        skip: TEST_DATABASE !== 'fintrans_rollback_test'
    },
    async () => {

        // Confirm that the audit failure trigger is enabled.
        const trigger = await pool.query(
            `
            SELECT tgname, tgenabled
            FROM pg_trigger
            WHERE tgname = 'test_audit_rollback'
              AND tgrelid = 'public.audit_logs'::regclass
              AND tgenabled = 'O'
            `
        );

        assert.equal(
            trigger.rowCount,
            1,
            'Audit failure trigger must be enabled'
        );

        // Create synthetic customer and administrator identities.
        const customer = await createTestCustomer();
        const administrator = await createTestAdministrator();

        // Create a customer account.
        const account = await createTestAccount(customer);

        // Fund the customer account with £100.
        const deposit = await submitTransaction(
            customer,
            'deposit',
            {
                account_id: account.id,
                amount: '100.00'
            }
        );

        // Confirm successful deposit processing.
        assert.equal(deposit.status, 201);

        const original = deposit.body.transaction;

        // Verify the balance before attempting reversal.
        assert.equal(
            Number(await getBalance(customer, account.id)),
            100
        );

        // Generate a unique reversal idempotency key.
        const key = randomUUID();

        // Submit a reversal with the audit failure marker.
        // Ledger creation should succeed before audit insertion fails.
        const response = await submitReversal(
            administrator,
            original.id,
            'FINTRANS_AUDIT_ROLLBACK_TEST',
            key
        );

        // Require an internal server error.
        assert.equal(
            response.status,
            500,
            JSON.stringify(response.body)
        );

        // Verify that the original customer balance was restored.
        assert.equal(
            Number(await getBalance(customer, account.id)),
            100
        );

        // Verify that no unsuccessful reversal remains.
        const transactions = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM public.transactions
            WHERE reversal_of_transaction_id = $1
               OR idempotency_key = $2
            `,
            [original.id, key]
        );

        assert.equal(transactions.rows[0].count, 0);

        // Verify that the original deposit remains completed.
        const originalRecord = await pool.query(
            `
            SELECT status, amount
            FROM public.transactions
            WHERE id = $1
            `,
            [original.id]
        );

        assert.equal(originalRecord.rows[0].status, 'completed');
        assert.equal(originalRecord.rows[0].amount, original.amount);

        // Verify that reversal journals and postings were rolled back.
        const ledger = await pool.query(
            `
            SELECT
                COUNT(DISTINCT j.id)::INTEGER AS journals,
                COUNT(p.id)::INTEGER AS postings,
                SUM(
                    CASE
                        WHEN p.entry_type = 'debit'
                        THEN p.amount
                        ELSE -p.amount
                    END
                ) = 0 AS balanced
            FROM public.transactions t
            JOIN public.ledger_journals j
                ON j.transaction_id = t.id
            JOIN public.ledger_postings p
                ON p.journal_id = j.id
            WHERE t.source_account_id = $1
               OR t.destination_account_id = $1
            `,
            [account.id]
        );

        // Only the original deposit journal must remain.
        assert.equal(ledger.rows[0].journals, 1);
        assert.equal(ledger.rows[0].postings, 2);
        assert.equal(ledger.rows[0].balanced, true);

        // Verify that no reversal audit record was committed.
        const audit = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM public.audit_logs
            WHERE action = 'TRANSACTION_REVERSAL'
              AND details->>'original_transaction_id' = $1
            `,
            [original.id]
        );

        assert.equal(audit.rows[0].count, 0);

        // Report successful verification of atomic rollback.
        console.log('Reversal audit rollback verified successfully');
    }
);


/**
 * FUNCTIONAL AND SECURITY TEST:
 * Reversal transaction history and customer privacy.
 *
 * PURPOSE:
 * Verify that authorised customers can retrieve original
 * and reversal transactions without exposing financial
 * records to unrelated customers.
 */
test('Transaction history exposes reversal links securely', async () => {

    // Create independent customers and an administrator.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();
    const outsider = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create separate customer bank accounts.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with simulated money.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Transfer £35 between the two customers.
    const transfer = await submitTransaction(sender, 'transfer', {
        source_account_id: source.id,
        destination_account_id: destination.id,
        amount: '35.00'
    });

    assert.equal(transfer.status, 201);

    // Store the original transaction for comparison.
    const original = transfer.body.transaction;

    // Reverse the transfer using administrator privileges.
    const response = await submitReversal(
        administrator,
        original.id,
        'Correction of transaction history test transfer'
    );

    assert.equal(response.status, 201);

    const reversal = response.body.transaction;

    // Verify access for both participating customers.
    for (const customer of [sender, recipient]) {

        // Retrieve the authenticated customer's history.
        const history = await request('/api/transactions', {
            headers: {
                Authorization: `Bearer ${customer.token}`
            }
        });

        assert.equal(history.status, 200);

        // Locate the original transaction in the history.
        const originalRecord = history.body.transactions.find(
            transaction => transaction.id === original.id
        );

        // Locate the compensating reversal transaction.
        const reversalRecord = history.body.transactions.find(
            transaction => transaction.id === reversal.id
        );

        // Confirm both financial records are accessible.
        assert.ok(originalRecord);
        assert.ok(reversalRecord);

        // Ordinary transactions must have no reversal reference.
        assert.equal(
            originalRecord.reversal_of_transaction_id,
            null
        );

        // Reversals must reference their original transaction.
        assert.equal(
            reversalRecord.reversal_of_transaction_id,
            original.id
        );

        // Confirm both transactions remain completed.
        assert.equal(originalRecord.status, 'completed');
        assert.equal(reversalRecord.status, 'completed');

        // Retrieve each transaction individually.
        for (const transaction of [original, reversal]) {

            const details = await request(
                `/api/transactions/${transaction.id}`,
                {
                    headers: {
                        Authorization: `Bearer ${customer.token}`
                    }
                }
            );

            // Confirm authorised access and correct identity.
            assert.equal(details.status, 200);
            assert.equal(
                details.body.transaction.id,
                transaction.id
            );

            // Verify the reversal relationship is preserved.
            assert.equal(
                details.body.transaction.reversal_of_transaction_id,
                transaction.id === reversal.id
                    ? original.id
                    : null
            );
        }
    }

    // Retrieve an unrelated customer's transaction history.
    const outsiderHistory = await request('/api/transactions', {
        headers: {
            Authorization: `Bearer ${outsider.token}`
        }
    });

    assert.equal(outsiderHistory.status, 200);

    // Ensure neither financial record appears in their history.
    assert.equal(
        outsiderHistory.body.transactions.some(
            transaction =>
                transaction.id === original.id ||
                transaction.id === reversal.id
        ),
        false
    );

    // Reject direct access by unrelated customers.
    for (const transaction of [original, reversal]) {

        const unauthorized = await request(
            `/api/transactions/${transaction.id}`,
            {
                headers: {
                    Authorization: `Bearer ${outsider.token}`
                }
            }
        );

        assert.equal(unauthorized.status, 404);
    }

    // Reject unauthenticated transaction history requests.
    const unauthenticatedHistory = await request(
        '/api/transactions'
    );

    assert.equal(unauthenticatedHistory.status, 401);

    // Reject unauthenticated individual transaction requests.
    const unauthenticatedDetails = await request(
        `/api/transactions/${reversal.id}`
    );

    assert.equal(unauthenticatedDetails.status, 401);

    console.log('Reversal history and customer privacy verified');
});


/**
 * Verify secure notification retrieval, ownership,
 * unread filtering and read-status management.
 */
test('Customer notifications enforce ownership and read status', async () => {

    // Create two independent authenticated customers.
    const customer = await createTestCustomer();
    const outsider = await createTestCustomer();

    // Create a bank account for the notification recipient.
    const account = await createTestAccount(customer);

    // Generate authentication headers for both customers.
    const customerHeaders = {
        Authorization: `Bearer ${customer.token}`
    };

    const outsiderHeaders = {
        Authorization: `Bearer ${outsider.token}`
    };

    // Confirm the new customer has no unread notifications.
    const initialCount = await request(
        '/api/notifications/unread-count',
        { headers: customerHeaders }
    );

    assert.equal(initialCount.status, 200);
    assert.equal(initialCount.body.unread_count, 0);

    // Deposit money to generate a transaction notification.
    const deposit = await submitTransaction(
        customer,
        'deposit',
        {
            account_id: account.id,
            amount: '100.00'
        }
    );

    assert.equal(deposit.status, 201);

    // Retrieve the customer's notification history.
    const history = await request('/api/notifications', {
        headers: customerHeaders
    });

    assert.equal(history.status, 200);
    assert.equal(history.body.count, 1);
    assert.equal(history.body.notifications.length, 1);

    // Extract the newly generated notification.
    const notification = history.body.notifications[0];

    // Verify notification content and initial read status.
    assert.ok(notification.id);
    assert.equal(
        notification.transaction_id,
        deposit.body.transaction.id
    );
    assert.equal(notification.title, 'Money credited');
    assert.equal(notification.notification_type, 'transaction');
    assert.equal(notification.is_read, false);
    assert.equal(notification.read_at, null);

    // Confirm the unread notification count increased.
    const unread = await request(
        '/api/notifications/unread-count',
        { headers: customerHeaders }
    );

    assert.equal(unread.status, 200);
    assert.equal(unread.body.unread_count, 1);

    // Verify the unread-only filter returns the notification.
    const unreadHistory = await request(
        '/api/notifications?unread=true',
        { headers: customerHeaders }
    );

    assert.equal(unreadHistory.status, 200);
    assert.equal(unreadHistory.body.count, 1);

    // Verify another customer cannot retrieve this notification.
    const outsiderHistory = await request(
        '/api/notifications',
        { headers: outsiderHeaders }
    );

    assert.equal(outsiderHistory.status, 200);
    assert.equal(outsiderHistory.body.count, 0);

    // Construct the endpoint for updating the read status.
    const readPath =
        `/api/notifications/${notification.id}/read`;

    // Prevent another customer from modifying the notification.
    const forbiddenUpdate = await request(readPath, {
        method: 'PATCH',
        headers: outsiderHeaders
    });

    assert.equal(forbiddenUpdate.status, 404);

    // Allow the rightful owner to mark it as read.
    const readResponse = await request(readPath, {
        method: 'PATCH',
        headers: customerHeaders
    });

    assert.equal(readResponse.status, 200);
    assert.equal(readResponse.body.notification.is_read, true);
    assert.ok(readResponse.body.notification.read_at);

    // Preserve the original read timestamp.
    const originalReadTime =
        readResponse.body.notification.read_at;

    // Repeat the same request to verify idempotent behaviour.
    const repeatedRead = await request(readPath, {
        method: 'PATCH',
        headers: customerHeaders
    });

    assert.equal(repeatedRead.status, 200);
    assert.equal(
        repeatedRead.body.notification.read_at,
        originalReadTime
    );

    // Confirm there are no remaining unread notifications.
    const finalCount = await request(
        '/api/notifications/unread-count',
        { headers: customerHeaders }
    );

    assert.equal(finalCount.status, 200);
    assert.equal(finalCount.body.unread_count, 0);

    // Confirm read notifications are excluded by the unread filter.
    const finalUnreadHistory = await request(
        '/api/notifications?unread=true',
        { headers: customerHeaders }
    );

    assert.equal(finalUnreadHistory.status, 200);
    assert.equal(finalUnreadHistory.body.count, 0);

    // Confirm read notifications remain in the complete history.
    const completeHistory = await request(
        '/api/notifications?unread=false',
        { headers: customerHeaders }
    );

    assert.equal(completeHistory.status, 200);
    assert.equal(completeHistory.body.count, 1);
    assert.equal(
        completeHistory.body.notifications[0].is_read,
        true
    );

    // Reject invalid unread filter values.
    const invalidFilter = await request(
        '/api/notifications?unread=invalid',
        { headers: customerHeaders }
    );

    assert.equal(invalidFilter.status, 400);

    // Reject malformed notification identifiers.
    const invalidId = await request(
        '/api/notifications/invalid-id/read',
        {
            method: 'PATCH',
            headers: customerHeaders
        }
    );

    assert.equal(invalidId.status, 400);

    // Return HTTP 404 for a valid but nonexistent notification.
    const missingNotification = await request(
        `/api/notifications/${randomUUID()}/read`,
        {
            method: 'PATCH',
            headers: customerHeaders
        }
    );

    assert.equal(missingNotification.status, 404);

    // Reject unauthenticated notification history requests.
    const unauthenticatedHistory = await request(
        '/api/notifications'
    );

    assert.equal(unauthenticatedHistory.status, 401);

    // Reject unauthenticated unread count requests.
    const unauthenticatedCount = await request(
        '/api/notifications/unread-count'
    );

    assert.equal(unauthenticatedCount.status, 401);

    // Reject unauthenticated notification updates.
    const unauthenticatedUpdate = await request(readPath, {
        method: 'PATCH'
    });

    assert.equal(unauthenticatedUpdate.status, 401);
});


/**
 * Verify financial notification accuracy, recipient
 * ownership and duplicate notification prevention.
 */
test('Financial notifications identify correct recipients without duplication', async () => {

    // Create two independent authenticated customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create accounts for external and internal transfers.
    const source = await createTestAccount(sender);
    const savings = await createTestAccount(sender, 'savings');
    const destination = await createTestAccount(recipient);

    /**
     * Retrieve notifications associated with a transaction.
     *
     * @param {string} transactionId - Financial transaction UUID.
     * @returns {Promise<Array>} Matching notification records.
     */
    const findNotifications = async (transactionId) => {

        // Use a parameterised query to retrieve notification records.
        const { rows } = await pool.query(`
            SELECT user_id,
                   title,
                   message,
                   notification_type,
                   is_read
            FROM public.notifications
            WHERE transaction_id = $1
            ORDER BY user_id
        `, [transactionId]);

        return rows;
    };

    // Deposit funds into the sender's current account.
    const deposit = await submitTransaction(
        sender,
        'deposit',
        {
            account_id: source.id,
            amount: '200.00'
        }
    );

    assert.equal(deposit.status, 201);

    // Verify that only the account owner receives a notification.
    const depositNotifications = await findNotifications(
        deposit.body.transaction.id
    );

    assert.equal(depositNotifications.length, 1);
    assert.equal(depositNotifications[0].user_id, sender.id);
    assert.equal(depositNotifications[0].title, 'Money credited');

    // Withdraw money from the sender's account.
    const withdrawal = await submitTransaction(
        sender,
        'withdrawal',
        {
            account_id: source.id,
            amount: '20.00'
        }
    );

    assert.equal(withdrawal.status, 201);

    // Verify the withdrawal notification.
    const withdrawalNotifications = await findNotifications(
        withdrawal.body.transaction.id
    );

    assert.equal(withdrawalNotifications.length, 1);
    assert.equal(withdrawalNotifications[0].user_id, sender.id);
    assert.equal(withdrawalNotifications[0].title, 'Money debited');

    // Generate a reusable idempotency key.
    const transferKey = randomUUID();

    // Define the inter-customer transfer request.
    const transferData = {
        source_account_id: source.id,
        destination_account_id: destination.id,
        amount: '50.00'
    };

    // Transfer money to another customer.
    const transfer = await submitTransaction(
        sender,
        'transfer',
        transferData,
        transferKey
    );

    assert.equal(transfer.status, 201);

    // Retrieve both participants' notifications.
    const transferNotifications = await findNotifications(
        transfer.body.transaction.id
    );

    // Each participant must receive exactly one notification.
    assert.equal(transferNotifications.length, 2);

    // Identify the sender's notification.
    const senderNotification = transferNotifications.find(
        notification => notification.user_id === sender.id
    );

    // Identify the recipient's notification.
    const recipientNotification = transferNotifications.find(
        notification => notification.user_id === recipient.id
    );

    assert.ok(senderNotification);
    assert.ok(recipientNotification);

    assert.equal(senderNotification.title, 'Money debited');
    assert.equal(recipientNotification.title, 'Money credited');

    // Replay the same transfer using the original idempotency key.
    const replay = await submitTransaction(
        sender,
        'transfer',
        transferData,
        transferKey
    );

    assert.equal(replay.status, 200);

    // Confirm that replaying the transfer returns the original ID.
    assert.equal(
        replay.body.transaction.id,
        transfer.body.transaction.id
    );

    // Confirm that replaying the transfer creates no duplicates.
    const replayNotifications = await findNotifications(
        transfer.body.transaction.id
    );

    assert.equal(replayNotifications.length, 2);

    // Transfer funds between accounts owned by the same customer.
    const internalTransfer = await submitTransaction(
        sender,
        'transfer',
        {
            source_account_id: source.id,
            destination_account_id: savings.id,
            amount: '30.00'
        }
    );

    assert.equal(internalTransfer.status, 201);

    // Retrieve the internal transfer notification.
    const internalNotifications = await findNotifications(
        internalTransfer.body.transaction.id
    );

    // The same customer must receive only one combined notification.
    assert.equal(internalNotifications.length, 1);
    assert.equal(internalNotifications[0].user_id, sender.id);
    assert.equal(
        internalNotifications[0].title,
        'Internal transfer completed'
    );

    // Verify that financial balances remain accurate.
    assert.equal(Number(await getBalance(sender, source.id)), 100);
    assert.equal(Number(await getBalance(sender, savings.id)), 30);
    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        50
    );
});

/**
 * Verifies that financial reversals notify the correct customers
 * without exposing administrative information or creating duplicates.
 */
test('Reversal notifications identify affected customers without duplication', async () => {

    // Create two independent customers and an administrator.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create separate financial accounts for both customers.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(
        sender,
        'deposit',
        {
            account_id: source.id,
            amount: '100.00'
        }
    );

    // Confirm that the deposit succeeded.
    assert.equal(deposit.status, 201);

    // Transfer £40 to the recipient.
    const transfer = await submitTransaction(
        sender,
        'transfer',
        {
            source_account_id: source.id,
            destination_account_id: destination.id,
            amount: '40.00'
        }
    );

    // Confirm successful transfer processing.
    assert.equal(transfer.status, 201);

    // Store the original transaction identifier.
    const originalId = transfer.body.transaction.id;

    // Generate an idempotency key for safe reversal retries.
    const reversalKey = randomUUID();

    // Define the administrative reason for the reversal.
    const reason = 'Correction of incorrect customer transfer';

    // Reverse the original financial transaction.
    const response = await submitReversal(
        administrator,
        originalId,
        reason,
        reversalKey
    );

    // Confirm that a new reversal was successfully created.
    assert.equal(response.status, 201);
    assert.equal(response.body.replayed, false);

    // Store the reversal transaction identifier.
    const reversalId = response.body.transaction.id;

    /**
     * Retrieves notifications associated with the reversal.
     *
     * @returns {Promise<Array>} Reversal notification records.
     */
    const findReversalNotifications = async () => {

        // Use parameterised SQL to prevent SQL injection.
        const { rows } = await pool.query(`
            SELECT user_id,
                   title,
                   message,
                   notification_type,
                   is_read
            FROM public.notifications
            WHERE transaction_id = $1
            ORDER BY user_id
        `, [reversalId]);

        return rows;
    };

    // Retrieve notifications generated by the reversal.
    const notifications = await findReversalNotifications();

    // Exactly two affected customers must receive notifications.
    assert.equal(notifications.length, 2);

    // Identify the original sender's notification.
    const senderNotification = notifications.find(
        notification => notification.user_id === sender.id
    );

    // Identify the original recipient's notification.
    const recipientNotification = notifications.find(
        notification => notification.user_id === recipient.id
    );

    // Confirm that both customers received notifications.
    assert.ok(senderNotification);
    assert.ok(recipientNotification);

    // Verify the notification titles.
    assert.equal(
        senderNotification.title,
        'Transaction reversal completed'
    );

    assert.equal(
        recipientNotification.title,
        'Transaction reversal completed'
    );

    // The original sender receives the returned funds.
    assert.match(senderNotification.message, /credited/);

    // The original recipient returns the transferred funds.
    assert.match(recipientNotification.message, /debited/);

    // Verify notification classification and confidentiality.
    for (const notification of notifications) {

        // The notification must belong to the transaction category.
        assert.equal(notification.notification_type, 'transaction');

        // Newly created notifications must remain unread.
        assert.equal(notification.is_read, false);

        // The administrator must not receive a customer notification.
        assert.notEqual(notification.user_id, administrator.id);

        // Internal administrative reasons must remain confidential.
        assert.equal(notification.message.includes(reason), false);
    }

    // Replay the reversal using the original idempotency key.
    const replay = await submitReversal(
        administrator,
        originalId,
        reason,
        reversalKey
    );

    // Confirm that the original reversal is returned.
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.transaction.id, reversalId);

    // Verify that replaying the reversal creates no duplicates.
    const replayNotifications = await findReversalNotifications();

    assert.deepEqual(replayNotifications, notifications);

    // Verify that the original sender's balance is restored.
    assert.equal(
        Number(await getBalance(sender, source.id)),
        100
    );

    // Verify that the original recipient's balance returns to zero.
    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        0
    );
});


/**
 * TEST: Notification failure rolls back the entire financial transaction.
 *
 * PURPOSE:
 * Verify that a notification insertion failure reverses all
 * financial changes, including previously inserted notifications.
 */
test('Notification failure rolls back the entire financial transaction', {
    skip: TEST_DATABASE !== 'fintrans_rollback_test'
}, async () => {

    // Verify that the notification failure trigger is active.
    const trigger = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM pg_trigger
        WHERE tgname = 'test_notification_rollback'
          AND tgrelid = 'public.notifications'::regclass
          AND tgenabled IN ('O', 'A')
    `);

    assert.equal(trigger.rows[0].count, 1);

    // Create two independent synthetic customers.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();

    // Create separate financial accounts.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Capture existing notifications before the failing transfer.
    const before = await pool.query(`
        SELECT *
        FROM public.notifications
        WHERE user_id IN ($1, $2)
        ORDER BY id
    `, [sender.id, recipient.id]);

    // Confirm that only the original deposit notification exists.
    assert.equal(before.rowCount, 1);

    // Generate a unique idempotency key for the transfer.
    const key = randomUUID();

    // Submit a transfer designed to fail during notification creation.
    const failed = await submitTransaction(sender, 'transfer', {
        source_account_id: source.id,
        destination_account_id: destination.id,
        amount: '40.00',
        description: 'FINTRANS_NOTIFICATION_ROLLBACK_TEST'
    }, key);

    // Verify that the API reports an internal operation failure.
    assert.equal(failed.status, 500);

    // Confirm that the sender's balance remains unchanged.
    assert.equal(
        Number(await getBalance(sender, source.id)),
        100
    );

    // Confirm that the recipient received no funds.
    assert.equal(
        Number(await getBalance(recipient, destination.id)),
        0
    );

    // Verify that the failed transaction record does not survive.
    const transaction = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE idempotency_key = $1
    `, [key]);

    assert.equal(transaction.rows[0].count, 0);

    // Verify that only the original deposit ledger remains.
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

    // Retrieve notifications after the failed transaction.
    const after = await pool.query(`
        SELECT *
        FROM public.notifications
        WHERE user_id IN ($1, $2)
        ORDER BY id
    `, [sender.id, recipient.id]);

    // Confirm that all notification changes were rolled back.
    assert.deepEqual(after.rows, before.rows);

    console.log('Notification rollback verified successfully');
});


/**
 * TEST: Notification failure rolls back the entire reversal.
 *
 * PURPOSE:
 * Verify atomic rollback of financial balances, reversal records,
 * ledger postings, audit records and customer notifications.
 */
test('Notification failure rolls back the entire reversal', {
    skip: TEST_DATABASE !== 'fintrans_rollback_test'
}, async () => {

    // Confirm that the notification failure trigger is active.
    const trigger = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM pg_trigger
        WHERE tgname = 'test_notification_rollback'
          AND tgrelid = 'public.notifications'::regclass
          AND tgenabled IN ('O', 'A')
    `);

    assert.equal(trigger.rows[0].count, 1);

    // Create synthetic customers and an authorised administrator.
    const sender = await createTestCustomer();
    const recipient = await createTestCustomer();
    const administrator = await createTestAdministrator();

    // Create independent customer accounts.
    const source = await createTestAccount(sender);
    const destination = await createTestAccount(recipient);

    // Fund the sender's account with £100.
    const deposit = await submitTransaction(sender, 'deposit', {
        account_id: source.id,
        amount: '100.00'
    });

    assert.equal(deposit.status, 201);

    // Complete a transfer marked for reversal notification testing.
    const transfer = await submitTransaction(sender, 'transfer', {
        source_account_id: source.id,
        destination_account_id: destination.id,
        amount: '40.00',
        description: 'FINTRANS_NOTIFICATION_REVERSAL_TEST'
    });

    assert.equal(transfer.status, 201);

    // Store the original completed transaction.
    const original = transfer.body.transaction;

    // Confirm both balances before attempting the reversal.
    assert.equal(Number(await getBalance(sender, source.id)), 60);
    assert.equal(Number(await getBalance(recipient, destination.id)), 40);

    // Capture all existing customer notifications.
    const before = await pool.query(`
        SELECT *
        FROM public.notifications
        WHERE user_id IN ($1, $2)
        ORDER BY id
    `, [sender.id, recipient.id]);

    // Expect one deposit and two transfer notifications.
    assert.equal(before.rowCount, 3);

    // Generate a unique reversal idempotency key.
    const key = randomUUID();

    // Attempt a reversal that triggers notification insertion failure.
    const failed = await submitReversal(
        administrator,
        original.id,
        'Controlled reversal notification failure test',
        key
    );

    // Confirm that the reversal operation failed.
    assert.equal(failed.status, 500);

    // Verify that both pre-reversal balances remain unchanged.
    assert.equal(Number(await getBalance(sender, source.id)), 60);
    assert.equal(Number(await getBalance(recipient, destination.id)), 40);

    // Confirm that no failed reversal transaction survives.
    const reversals = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE reversal_of_transaction_id = $1
           OR idempotency_key = $2
    `, [original.id, key]);

    assert.equal(reversals.rows[0].count, 0);

    // Confirm that the original transaction remains unchanged.
    const originalRecord = await pool.query(`
        SELECT status, amount
        FROM public.transactions
        WHERE id = $1
    `, [original.id]);

    assert.equal(originalRecord.rows[0].status, 'completed');
    assert.equal(originalRecord.rows[0].amount, original.amount);

    // Verify that only the deposit and transfer ledger records remain.
    const ledger = await pool.query(`
        SELECT
            COUNT(DISTINCT j.id)::INTEGER AS journals,
            COUNT(DISTINCT p.id)::INTEGER AS postings,
            SUM(
                CASE
                    WHEN p.entry_type = 'debit'
                    THEN p.amount
                    ELSE -p.amount
                END
            ) = 0 AS balanced
        FROM public.transactions t
        JOIN public.ledger_journals j
            ON j.transaction_id = t.id
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        WHERE t.source_account_id IN ($1, $2)
           OR t.destination_account_id IN ($1, $2)
    `, [source.id, destination.id]);

    assert.equal(ledger.rows[0].journals, 2);
    assert.equal(ledger.rows[0].postings, 4);
    assert.equal(ledger.rows[0].balanced, true);

    // Verify that the unsuccessful reversal audit was rolled back.
    const audit = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.audit_logs
        WHERE action = 'TRANSACTION_REVERSAL'
          AND details->>'original_transaction_id' = $1
    `, [original.id]);

    assert.equal(audit.rows[0].count, 0);

    // Retrieve customer notifications after the failed reversal.
    const after = await pool.query(`
        SELECT *
        FROM public.notifications
        WHERE user_id IN ($1, $2)
        ORDER BY id
    `, [sender.id, recipient.id]);

    // Confirm that no reversal notifications survived.
    assert.deepEqual(after.rows, before.rows);

    console.log('Reversal notification rollback verified successfully');
});

/**
 * Verify account and liability ledger creation
 * across all 24 supported FinTrans currencies.
 */
test('Multi-currency account creation supports all 24 currencies', async () => {

    // Define the expected supported currencies independently
    // of the database currency reference table.
    const currencies = [
        'AOA', 'AUD', 'BWP', 'CAD',
        'CHF', 'EGP', 'ETB', 'EUR',
        'GBP', 'GHS', 'GMD', 'JPY',
        'KES', 'MAD', 'NGN', 'RWF',
        'SLE', 'TZS', 'UGX', 'USD',
        'XAF', 'XOF', 'ZAR', 'ZMW'
    ];

    // Create an independent synthetic customer.
    const customer = await createTestCustomer();

    // Track account identifiers to verify uniqueness.
    const accountIds = new Set();

    // Test account creation for every supported currency.
    for (const currency of currencies) {

        // Create a current account through the authenticated API.
        const account = await createTestAccount(
            customer,
            'current',
            currency
        );

        // Verify that the account belongs to the correct customer.
        assert.equal(account.user_id, customer.id);

        // Verify that the account is active.
        assert.equal(account.is_active, true);

        // Ensure that each account has a unique identifier.
        assert.equal(accountIds.has(account.id), false);
        accountIds.add(account.id);

        // Retrieve the corresponding customer liability ledger.
        const { rows } = await pool.query(
            `
            SELECT
                account_id,
                account_category,
                account_scope,
                normal_balance,
                currency
            FROM public.ledger_accounts
            WHERE account_id = $1
            `,
            [account.id]
        );

        // Verify that exactly one ledger account exists.
        assert.equal(rows.length, 1);

        // Verify the ledger classification and currency.
        const ledger = rows[0];

        assert.equal(ledger.account_id, account.id);
        assert.equal(ledger.account_category, 'liability');
        assert.equal(ledger.account_scope, 'customer');
        assert.equal(ledger.normal_balance, 'credit');
        assert.equal(ledger.currency.trim(), currency);

        // Report successful verification for this currency.
        console.log(
            `PASSED: ${currency} account and liability ledger`
        );
    }

    // Confirm that all 24 unique accounts were created.
    assert.equal(accountIds.size, 24);

    console.log('MULTI-CURRENCY ACCOUNT VERIFICATION: 24/24 PASSED');
});

/**
 * Verify that invalid currency requests are rejected
 * without creating bank accounts or liability ledgers.
 */
test('Account creation rejects invalid currencies', async () => {

    // Create an independent synthetic customer.
    const customer = await createTestCustomer();

    // Define unsupported currencies, invalid formats
    // and incorrect data types.
    const invalidCurrencies = [
        'XYZ',
        'BTC',
        'GB',
        'GBPP',
        '123',
        'G1P',
        'uſd',       // Unicode long s
        'uß',        // Unicode sharp s
        'ＵＳＤ',    // Full-width Unicode letters
        'USＤ',      // Mixed ASCII and Unicode
        'U SD',      // Internal whitespace
        'US-D',      // Unexpected punctuation
        '',
        '   ',
        null,
        123,
        true,
        [],
        {}
    ];

    // Submit an account creation request for each invalid value.
    for (const currency of invalidCurrencies) {

        // Send the invalid currency through the authenticated API.
        const response = await request('/api/accounts', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${customer.token}`
            },
            body: JSON.stringify({
                account_type: 'current',
                currency
            })
        });

        // Verify that the API rejects the invalid request.
        assert.equal(
            response.status,
            400,
            `Invalid currency accepted: ${JSON.stringify(currency)}`
        );

        // Confirm that no account was returned.
        assert.equal(response.body.account, undefined);

        console.log(
            `REJECTED: ${JSON.stringify(currency)}`
        );
    }

    // Check whether any unwanted bank accounts were created.
    const { rows } = await pool.query(
        `
        SELECT COUNT(*) AS account_count
        FROM public.accounts
        WHERE user_id = $1
        `,
        [customer.id]
    );

    // Confirm that the customer has no bank accounts.
    assert.equal(Number(rows[0].account_count), 0);

    console.log(
        'INVALID CURRENCY VERIFICATION: 19/19 PASSED'
    );
});

/**
 * Verify currency normalisation and backward compatibility
 * with existing GBP account creation requests.
 */
test('Account creation normalises currency and defaults to GBP', async () => {

    // Create an independent synthetic customer.
    const customer = await createTestCustomer();

    // Verify that omitting currency defaults to GBP.
    const defaultAccount = await createTestAccount(
        customer,
        'current'
    );

    assert.equal(defaultAccount.currency.trim(), 'GBP');

    // Verify that lowercase currency codes are accepted.
    const ngnAccount = await createTestAccount(
        customer,
        'current',
        'ngn'
    );

    assert.equal(ngnAccount.currency.trim(), 'NGN');

    // Verify that surrounding whitespace is removed.
    const usdAccount = await createTestAccount(
        customer,
        'savings',
        '  usd  '
    );

    assert.equal(usdAccount.currency.trim(), 'USD');

    // Verify that mixed-case currency codes are normalised.
    const eurAccount = await createTestAccount(
        customer,
        'savings',
        'eUr'
    );

    assert.equal(eurAccount.currency.trim(), 'EUR');

    // Confirm successful completion of all four scenarios.
    console.log('CURRENCY NORMALISATION: 4/4 PASSED');
});

/**
 * Verify that customer ledger creation failure rolls back
 * the entire bank account creation transaction.
 */
test('Ledger failure rolls back multi-currency account creation', async (t) => {

    // Restrict fault-injection testing to the rollback database.
    if (process.env.DB_NAME !== 'fintrans_rollback_test') {
        t.skip('Requires the isolated rollback database');
        return;
    }

    // Verify that the required failure trigger is installed.
    const { rows: triggers } = await pool.query(`
        SELECT tgname
        FROM pg_catalog.pg_trigger
        WHERE tgname = 'test_account_ledger_rollback'
          AND tgrelid = 'public.ledger_accounts'::regclass
          AND tgenabled = 'O'
    `);

    // Skip this test when the failure fixture is not installed.
    if (triggers.length === 0) {
        t.skip('Account ledger failure fixture is not installed');
        return;
    }

    // Create an independent synthetic customer.
    const customer = await createTestCustomer({ accountLedgerFailure: true });

    // Request a ZMW account to activate the failure trigger.
    const response = await request('/api/accounts', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${customer.token}`
        },
        body: JSON.stringify({
            account_type: 'current',
            currency: 'ZMW'
        })
    });

    // Verify that the unexpected database failure returns HTTP 500.
    assert.equal(response.status, 500);

    // Confirm that no successful account was returned.
    assert.equal(response.body.account, undefined);

    // Check whether the failed account creation persisted.
    const { rows } = await pool.query(
        `
        SELECT COUNT(*) AS account_count
        FROM public.accounts
        WHERE user_id = $1
        `,
        [customer.id]
    );

    // Confirm that the entire account creation was rolled back.
    assert.equal(Number(rows[0].account_count), 0);

    // Verify that no orphaned customer ledger accounts exist.
    const { rows: orphanedLedgers } = await pool.query(`
        SELECT COUNT(*) AS orphan_count
        FROM public.ledger_accounts l
        LEFT JOIN public.accounts a
            ON a.id = l.account_id
        WHERE l.account_scope = 'customer'
          AND a.id IS NULL
    `);

    assert.equal(Number(orphanedLedgers[0].orphan_count), 0);

    // Confirm that unaffected currencies remain operational.
    const account = await createTestAccount(
        customer,
        'current',
        'GBP'
    );

    assert.equal(account.currency.trim(), 'GBP');

    console.log('PASSED: Failed ZMW account creation rolled back');
    console.log('PASSED: No orphaned customer ledger accounts');
    console.log('PASSED: GBP account creation remains operational');
});

/**
 * Verify that administratively deactivated currencies
 * cannot be used to create new customer accounts.
 */
test('Account creation rejects inactive currencies', async (t) => {

    // Restrict this test to the isolated rollback database.
    if (process.env.DB_NAME !== 'fintrans_rollback_test') {
        t.skip('Requires the isolated rollback database');
        return;
    }

    // Retrieve the current ZMW currency configuration.
    const { rows: currencies } = await pool.query(`
        SELECT code, is_active
        FROM public.currencies
        WHERE code = 'ZMW'
    `);

    // Confirm that ZMW exists in the currency reference table.
    assert.equal(currencies.length, 1);

    // Skip when the deactivation fixture is not configured.
    if (currencies[0].is_active) {
        t.skip('Requires temporarily deactivated ZMW');
        return;
    }

    // Create an independent synthetic customer.
    const customer = await createTestCustomer();

    // Attempt to create an account using the inactive currency.
    const response = await request('/api/accounts', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${customer.token}`
        },
        body: JSON.stringify({
            account_type: 'current',
            currency: 'ZMW'
        })
    });

    // Verify that the inactive currency request is rejected.
    assert.equal(response.status, 400);
    assert.equal(response.body.account, undefined);

    // Check whether the rejected request created any accounts.
    const { rows } = await pool.query(
        `
        SELECT COUNT(*) AS account_count
        FROM public.accounts
        WHERE user_id = $1
        `,
        [customer.id]
    );

    // Confirm that no unwanted accounts were created.
    assert.equal(Number(rows[0].account_count), 0);

    // Verify that active currencies remain operational.
    const account = await createTestAccount(
        customer,
        'current',
        'GBP'
    );

    assert.equal(account.currency.trim(), 'GBP');

    // Report successful currency restriction enforcement.
    console.log('PASSED: Inactive ZMW currency rejected');
    console.log('PASSED: No unwanted accounts created');
    console.log('PASSED: Active GBP currency remains operational');
});

/**
 * Verify that account creation requires valid authentication.
 */
test('Multi-currency account creation requires authentication', async () => {

    // Define missing and invalid authentication scenarios.
    const authenticationScenarios = [
        {},
        { Authorization: 'Bearer invalid-token' }
    ];

    // Test each unauthorised request.
    for (const headers of authenticationScenarios) {

        // Attempt to create a USD account without valid authentication.
        const response = await request('/api/accounts', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                account_type: 'current',
                currency: 'USD'
            })
        });

        // Verify that authentication failure returns HTTP 401.
        assert.equal(response.status, 401);

        // Confirm that no successful account was returned.
        assert.equal(response.body.account, undefined);
    }

    // Report successful authentication enforcement.
    console.log('ACCOUNT AUTHENTICATION: 2/2 PASSED');
});


// DAY 5: COMPREHENSIVE MULTI-CURRENCY TRANSACTION TESTS

const day5CurrencySpecifications = [
    ['AOA', 2], ['AUD', 2], ['BWP', 2],
    ['CAD', 2], ['CHF', 2], ['EGP', 2],
    ['ETB', 2], ['EUR', 2], ['GBP', 2],
    ['GHS', 2], ['GMD', 2], ['JPY', 0],
    ['KES', 2], ['MAD', 2], ['NGN', 2],
    ['RWF', 0], ['SLE', 2], ['TZS', 2],
    ['UGX', 0], ['USD', 2], ['XAF', 0],
    ['XOF', 0], ['ZAR', 2], ['ZMW', 2]
];

/**
 * Convert an exact decimal amount into integer minor units.
 * Avoid floating-point arithmetic in financial assertions.
 */
function day5MinorUnits(amount, precision) {
    assert.equal(typeof amount, 'string');

    const match = /^(\d+)(?:\.(\d+))?$/.exec(amount);

    assert.ok(match, `Invalid monetary amount: ${amount}`);

    const whole = match[1];
    const fraction = match[2] || '';

    assert.match(fraction.slice(precision), /^0*$/);

    const minorFraction = fraction
        .slice(0, precision)
        .padEnd(precision, '0');

    return BigInt(whole) * (10n ** BigInt(precision))
        + BigInt(minorFraction || '0');
}

/**
 * Verify exact double-entry postings for a transaction.
 */
async function day5VerifyPostings(
    transactionId,
    currency,
    precision,
    amount,
    debitAccountId,
    creditAccountId
) {
    const { rows } = await pool.query(`
        SELECT
            j.id AS journal_id,
            p.entry_type,
            p.amount,
            p.currency,
            l.account_id,
            l.account_scope,
            l.system_account_type,
            l.currency AS ledger_currency
        FROM public.ledger_journals j
        JOIN public.ledger_postings p
            ON p.journal_id = j.id
        JOIN public.ledger_accounts l
            ON l.id = p.ledger_account_id
        WHERE j.transaction_id = $1
    `, [transactionId]);

    assert.equal(rows.length, 2);

    const debit = rows.find(row => row.entry_type === 'debit');
    const credit = rows.find(row => row.entry_type === 'credit');

    assert.ok(debit);
    assert.ok(credit);
    assert.equal(debit.journal_id, credit.journal_id);

    for (const posting of rows) {
        assert.equal(posting.currency.trim(), currency);
        assert.equal(posting.ledger_currency.trim(), currency);

        assert.equal(
            day5MinorUnits(posting.amount, precision),
            day5MinorUnits(amount, precision)
        );
    }

    for (const [posting, accountId] of [
        [debit, debitAccountId],
        [credit, creditAccountId]
    ]) {
        assert.equal(posting.account_id, accountId);

        if (accountId === null) {
            assert.equal(posting.account_scope, 'system');
            assert.equal(posting.system_account_type, 'clearing');
        } else {
            assert.equal(posting.account_scope, 'customer');
        }
    }
}

/**
 * Verify deposits, withdrawals and same-currency transfers
 * independently for every supported currency.
 */
for (const [currency, precision] of day5CurrencySpecifications) {
    test(`Multi-currency financial transactions: ${currency}`, async () => {
        const sender = await createTestCustomer();
        const recipient = await createTestCustomer();

        const source = await createTestAccount(
            sender, 'current', currency
        );

        const destination = await createTestAccount(
            recipient, 'current', currency
        );

        const depositAmount = precision === 0 ? '1000' : '1000.75';
        const withdrawalAmount = precision === 0 ? '200' : '200.25';
        const transferAmount = precision === 0 ? '300' : '300.15';

        const deposited = day5MinorUnits(depositAmount, precision);
        const withdrawn = day5MinorUnits(withdrawalAmount, precision);
        const transferred = day5MinorUnits(transferAmount, precision);

        // 1. Deposit
        const deposit = await submitTransaction(sender, 'deposit', {
            account_id: source.id,
            amount: depositAmount,
            description: `Day 5 ${currency} deposit test`
        });

        assert.equal(deposit.status, 201, JSON.stringify(deposit.body));
        assert.equal(deposit.body.transaction.status, 'completed');
        assert.equal(deposit.body.transaction.currency.trim(), currency);

        assert.equal(
            day5MinorUnits(
                await getBalance(sender, source.id), precision
            ),
            deposited
        );

        await day5VerifyPostings(
            deposit.body.transaction.id,
            currency,
            precision,
            depositAmount,
            null,
            source.id
        );

        // 2. Withdrawal
        const withdrawal = await submitTransaction(
            sender, 'withdrawal', {
                account_id: source.id,
                amount: withdrawalAmount,
                description: `Day 5 ${currency} withdrawal test`
            }
        );

        assert.equal(
            withdrawal.status, 201, JSON.stringify(withdrawal.body)
        );

        assert.equal(withdrawal.body.transaction.status, 'completed');
        assert.equal(withdrawal.body.transaction.currency.trim(), currency);

        assert.equal(
            day5MinorUnits(
                await getBalance(sender, source.id), precision
            ),
            deposited - withdrawn
        );

        await day5VerifyPostings(
            withdrawal.body.transaction.id,
            currency,
            precision,
            withdrawalAmount,
            source.id,
            null
        );

        // 3. Same-currency inter-customer transfer
        const transfer = await submitTransaction(sender, 'transfer', {
            source_account_id: source.id,
            destination_account_id: destination.id,
            amount: transferAmount,
            description: `Day 5 ${currency} transfer test`
        });

        assert.equal(transfer.status, 201, JSON.stringify(transfer.body));
        assert.equal(transfer.body.transaction.status, 'completed');
        assert.equal(transfer.body.transaction.currency.trim(), currency);
        assert.equal(transfer.body.destinationAccount, undefined);

        const senderBalance = day5MinorUnits(
            await getBalance(sender, source.id), precision
        );

        const recipientBalance = day5MinorUnits(
            await getBalance(recipient, destination.id), precision
        );

        assert.equal(
            senderBalance,
            deposited - withdrawn - transferred
        );

        assert.equal(recipientBalance, transferred);

        // Confirm conservation of customer funds.
        assert.equal(
            senderBalance + recipientBalance,
            deposited - withdrawn
        );

        await day5VerifyPostings(
            transfer.body.transaction.id,
            currency,
            precision,
            transferAmount,
            source.id,
            destination.id
        );

        // Confirm recipient account privacy.
        const unauthorized = await request(
            `/api/accounts/${destination.id}`,
            {
                headers: {
                    Authorization: `Bearer ${sender.token}`
                }
            }
        );

        assert.equal(unauthorized.status, 404);

        console.log(
            `PASSED: ${currency} deposit, withdrawal, transfer, ` +
            `ledger integrity and account privacy`
        );
    });
}


// DAY 5: CURRENCY PRECISION AND COMPATIBILITY TESTS

/**
 * Confirm that a rejected transaction leaves no transaction record.
 */
async function day5VerifyRejectedTransaction(key) {
    const { rows } = await pool.query(`
        SELECT COUNT(*)::INTEGER AS count
        FROM public.transactions
        WHERE idempotency_key = $1
    `, [key]);

    assert.equal(rows[0].count, 0);
}

/**
 * Reject excessive decimal precision for every supported currency.
 */
for (const [currency, precision] of day5CurrencySpecifications) {
    test(`Currency precision rejection: ${currency}`, async () => {
        const customer = await createTestCustomer();

        const source = await createTestAccount(
            customer, 'current', currency
        );

        const destination = await createTestAccount(
            customer, 'savings', currency
        );

        const validAmount = precision === 0 ? '1000' : '1000.00';
        const invalidAmount = precision === 0 ? '1.1' : '1.001';

        const funding = await submitTransaction(
            customer, 'deposit', {
                account_id: source.id,
                amount: validAmount
            }
        );

        assert.equal(funding.status, 201);

        const expectedBalance = day5MinorUnits(
            validAmount, precision
        );

        const scenarios = [
            ['deposit', {
                account_id: source.id,
                amount: invalidAmount
            }],
            ['withdrawal', {
                account_id: source.id,
                amount: invalidAmount
            }],
            ['transfer', {
                source_account_id: source.id,
                destination_account_id: destination.id,
                amount: invalidAmount
            }]
        ];

        for (const [type, data] of scenarios) {
            const key = randomUUID();

            const response = await submitTransaction(
                customer, type, data, key
            );

            assert.equal(
                response.status,
                400,
                `${currency} ${type}: ${JSON.stringify(response.body)}`
            );

            await day5VerifyRejectedTransaction(key);

            assert.equal(
                day5MinorUnits(
                    await getBalance(customer, source.id),
                    precision
                ),
                expectedBalance
            );

            assert.equal(
                day5MinorUnits(
                    await getBalance(customer, destination.id),
                    precision
                ),
                0n
            );
        }

        console.log(
            `PASSED: ${currency} rejects excessive precision ` +
            `for deposits, withdrawals and transfers`
        );
    });
}

/**
 * Reject cross-currency transfers without financial changes.
 */
test('Cross-currency transfers are rejected atomically', async () => {
    const customer = await createTestCustomer();

    const gbp = await createTestAccount(
        customer, 'current', 'GBP'
    );

    const usd = await createTestAccount(
        customer, 'current', 'USD'
    );

    const jpy = await createTestAccount(
        customer, 'current', 'JPY'
    );

    const accounts = [
        [gbp, 2, '100.00'],
        [usd, 2, '100.00'],
        [jpy, 0, '100']
    ];

    for (const [account, precision, amount] of accounts) {
        const response = await submitTransaction(
            customer, 'deposit', {
                account_id: account.id,
                amount
            }
        );

        assert.equal(response.status, 201);
    }

    for (const [source] of accounts) {
        for (const [destination] of accounts) {
            if (source.id === destination.id) {
                continue;
            }

            const key = randomUUID();

            const response = await submitTransaction(
                customer, 'transfer', {
                    source_account_id: source.id,
                    destination_account_id: destination.id,
                    amount: '10'
                },
                key
            );

            assert.equal(
                response.status,
                400,
                JSON.stringify(response.body)
            );

            await day5VerifyRejectedTransaction(key);

            for (const [account, precision, amount] of accounts) {
                assert.equal(
                    day5MinorUnits(
                        await getBalance(customer, account.id),
                        precision
                    ),
                    day5MinorUnits(amount, precision)
                );
            }
        }
    }

    console.log(
        'PASSED: All six cross-currency transfer directions rejected'
    );
});


// DAY 5: INACTIVE CURRENCY TRANSACTION TESTS

test('Inactive currency transaction restrictions', async (t) => {
    if (TEST_DATABASE !== 'fintrans_rollback_test') {
        t.skip('Requires the isolated rollback database');
        return;
    }

    const phase = process.env.FINTRANS_INACTIVE_TEST_PHASE;

    if (!['prepare', 'verify'].includes(phase)) {
        t.skip('Requires explicit inactive currency test phase');
        return;
    }

    const { readFile, writeFile } = await import('node:fs/promises');

    const fixturePath = process.env.FINTRANS_INACTIVE_FIXTURE;

    assert.ok(fixturePath, 'Fixture path must be explicitly supplied');

    const { rows: currencies } = await pool.query(`
        SELECT is_active
        FROM public.currencies
        WHERE code = 'ZMW'
    `);

    assert.equal(currencies.length, 1);

    if (phase === 'prepare') {
        assert.equal(currencies[0].is_active, true);

        const customer = await createTestCustomer();

        const source = await createTestAccount(
            customer, 'current', 'ZMW'
        );

        const destination = await createTestAccount(
            customer, 'savings', 'ZMW'
        );

        const funding = await submitTransaction(
            customer, 'deposit', {
                account_id: source.id,
                amount: '1000.00'
            }
        );

        assert.equal(funding.status, 201);

        assert.equal(
            day5MinorUnits(
                await getBalance(customer, source.id), 2
            ),
            100000n
        );

        await writeFile(
            fixturePath,
            JSON.stringify({
                database: TEST_DATABASE,
                customer,
                sourceId: source.id,
                destinationId: destination.id
            }),
            { mode: 0o600, flag: 'wx' }
        );

        console.log('PASSED: Funded ZMW test accounts prepared');
        return;
    }

    assert.equal(currencies[0].is_active, false);

    const fixture = JSON.parse(
        await readFile(fixturePath, 'utf8')
    );

    assert.equal(fixture.database, TEST_DATABASE);

    const { customer, sourceId, destinationId } = fixture;

    const scenarios = [
        ['deposit', {
            account_id: sourceId,
            amount: '10.00'
        }],
        ['withdrawal', {
            account_id: sourceId,
            amount: '10.00'
        }],
        ['transfer', {
            source_account_id: sourceId,
            destination_account_id: destinationId,
            amount: '10.00'
        }]
    ];

    for (const [type, data] of scenarios) {
        const key = randomUUID();

        const response = await submitTransaction(
            customer, type, data, key
        );

        assert.equal(
            response.status,
            400,
            `${type}: ${JSON.stringify(response.body)}`
        );

        await day5VerifyRejectedTransaction(key);

        const { rows: balances } = await pool.query(`
            SELECT id, balance
            FROM public.accounts
            WHERE id IN ($1, $2)
        `, [sourceId, destinationId]);

        assert.equal(balances.length, 2);

        const source = balances.find(
            account => account.id === sourceId
        );

        const destination = balances.find(
            account => account.id === destinationId
        );

        assert.ok(source);
        assert.ok(destination);

        assert.equal(
            day5MinorUnits(source.balance, 2),
            100000n
        );

        assert.equal(
            day5MinorUnits(destination.balance, 2),
            0n
        );

        console.log(`PASSED: Inactive ZMW ${type} rejected`);
    }

    // Confirm that active currencies remain operational.
    const gbp = await createTestAccount(
        customer, 'current', 'GBP'
    );

    const deposit = await submitTransaction(
        customer, 'deposit', {
            account_id: gbp.id,
            amount: '10.00'
        }
    );

    assert.equal(deposit.status, 201);

    assert.equal(
        day5MinorUnits(await getBalance(customer, gbp.id), 2),
        1000n
    );

    console.log('PASSED: Customer balances preserved');
    console.log('PASSED: Active GBP transactions remain operational');
});


// DAY 5: MULTI-CURRENCY REVERSAL TESTS

for (const [currency, precision] of day5CurrencySpecifications) {

    test(`Multi-currency reversals: ${currency}`, async () => {

        const customer = await createTestCustomer();
        const recipient = await createTestCustomer();
        const administrator = await createTestAdministrator();

        const source = await createTestAccount(
            customer, 'current', currency
        );

        const destination = await createTestAccount(
            recipient, 'current', currency
        );

        const fundingAmount = precision === 0
            ? '1000' : '1000.75';

        const operationAmount = precision === 0
            ? '200' : '200.25';

        const fundingUnits = day5MinorUnits(
            fundingAmount, precision
        );

        async function verifyBalances(sourceUnits, destinationUnits) {
            assert.equal(
                day5MinorUnits(
                    await getBalance(customer, source.id),
                    precision
                ),
                sourceUnits
            );

            assert.equal(
                day5MinorUnits(
                    await getBalance(recipient, destination.id),
                    precision
                ),
                destinationUnits
            );
        }

        async function verifyReversal(
            original,
            expectedType,
            debitAccountId,
            creditAccountId
        ) {
            const reason = `Multi-currency ${currency} reversal test`;
            const key = randomUUID();

            const response = await submitReversal(
                administrator,
                original.id,
                reason,
                key
            );

            assert.equal(
                response.status,
                201,
                JSON.stringify(response.body)
            );

            assert.equal(response.body.replayed, false);

            const reversal = response.body.transaction;

            assert.notEqual(reversal.id, original.id);

            assert.equal(
                reversal.reversal_of_transaction_id,
                original.id
            );

            assert.equal(
                reversal.transaction_type,
                expectedType
            );

            assert.equal(reversal.status, 'completed');
            assert.equal(reversal.currency.trim(), currency);

            assert.equal(
                day5MinorUnits(reversal.amount, precision),
                day5MinorUnits(original.amount, precision)
            );

            assert.equal(
                reversal.source_account_id,
                debitAccountId
            );

            assert.equal(
                reversal.destination_account_id,
                creditAccountId
            );

            await day5VerifyPostings(
                reversal.id,
                currency,
                precision,
                original.amount,
                debitAccountId,
                creditAccountId
            );

            const originalRecord = await pool.query(`
                SELECT status, amount, currency,
                       reversal_of_transaction_id
                FROM public.transactions
                WHERE id = $1
            `, [original.id]);

            assert.equal(originalRecord.rowCount, 1);

            assert.equal(
                originalRecord.rows[0].status,
                'completed'
            );

            assert.equal(
                originalRecord.rows[0].amount,
                original.amount
            );

            assert.equal(
                originalRecord.rows[0].currency.trim(),
                currency
            );

            assert.equal(
                originalRecord.rows[0].reversal_of_transaction_id,
                null
            );

            const audit = await pool.query(`
                SELECT user_id, status, details
                FROM public.audit_logs
                WHERE resource_id = $1
                  AND action = 'TRANSACTION_REVERSAL'
            `, [reversal.id]);

            assert.equal(audit.rowCount, 1);
            assert.equal(audit.rows[0].user_id, administrator.id);
            assert.equal(audit.rows[0].status, 'success');
            assert.equal(audit.rows[0].details.reason, reason);

            assert.equal(
                audit.rows[0].details.original_transaction_id,
                original.id
            );

            const replay = await submitReversal(
                administrator,
                original.id,
                reason,
                key
            );

            assert.ok(
                [200, 201].includes(replay.status),
                JSON.stringify(replay.body)
            );

            assert.equal(replay.body.replayed, true);
            assert.equal(replay.body.transaction.id, reversal.id);

            const count = await pool.query(`
                SELECT COUNT(*)::INTEGER AS total
                FROM public.transactions
                WHERE reversal_of_transaction_id = $1
            `, [original.id]);

            assert.equal(count.rows[0].total, 1);

            const auditCount = await pool.query(`
                SELECT COUNT(*)::INTEGER AS total
                FROM public.audit_logs
                WHERE resource_id = $1
                  AND action = 'TRANSACTION_REVERSAL'
            `, [reversal.id]);

            assert.equal(auditCount.rows[0].total, 1);
        }

        // Fund the source account.
        const funding = await submitTransaction(
            customer, 'deposit', {
                account_id: source.id,
                amount: fundingAmount
            }
        );

        assert.equal(funding.status, 201);

        await verifyBalances(fundingUnits, 0n);

        // Verify deposit reversal.
        const deposit = await submitTransaction(
            customer, 'deposit', {
                account_id: source.id,
                amount: operationAmount
            }
        );

        assert.equal(deposit.status, 201);

        await verifyReversal(
            deposit.body.transaction,
            'withdrawal',
            source.id,
            null
        );

        await verifyBalances(fundingUnits, 0n);

        // Verify withdrawal reversal.
        const withdrawal = await submitTransaction(
            customer, 'withdrawal', {
                account_id: source.id,
                amount: operationAmount
            }
        );

        assert.equal(withdrawal.status, 201);

        await verifyReversal(
            withdrawal.body.transaction,
            'deposit',
            null,
            source.id
        );

        await verifyBalances(fundingUnits, 0n);

        // Verify inter-customer transfer reversal.
        const transfer = await submitTransaction(
            customer, 'transfer', {
                source_account_id: source.id,
                destination_account_id: destination.id,
                amount: operationAmount
            }
        );

        assert.equal(transfer.status, 201);

        await verifyReversal(
            transfer.body.transaction,
            'transfer',
            destination.id,
            source.id
        );

        await verifyBalances(fundingUnits, 0n);

        console.log(`PASSED: ${currency} deposit reversal`);
        console.log(`PASSED: ${currency} withdrawal reversal`);
        console.log(`PASSED: ${currency} transfer reversal`);
        console.log(`PASSED: ${currency} ledger and audit integrity`);
        console.log(`PASSED: ${currency} reversal idempotency`);
    });
}
