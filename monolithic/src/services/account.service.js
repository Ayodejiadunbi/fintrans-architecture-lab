
/**
 * FILE: account.service.js
 *
 * PROJECT: FinTrans
 * ARCHITECTURE: Modular Monolithic
 * LAYER: Business Logic Layer
 *
 * PURPOSE:
 * Implements the business rules for managing
 * customer bank accounts.
 *
 * RESPONSIBILITIES:
 * 1. Validate account types.
 * 2. Generate account numbers.
 * 3. Handle duplicate account number collisions.
 * 4. Create customer bank accounts.
 * 5. Retrieve customer accounts.
 * 6. Retrieve account balances.
 */

// Import database operations from the account model.
// These functions communicate directly with PostgreSQL.

// Import the PostgreSQL connection pool to manage
// atomic account creation transactions.
import pool from '../config/database.js';

// Import the ledger model function responsible for
// creating corresponding customer liability accounts.
import {
    createCustomerLedgerAccount
} from '../models/ledger.model.js';
import {
    createAccount,
    findAccountsByUserId,
    findAccountById,
    getAccountBalance
} from '../models/account.model.js';



// Import the account number generator.
// This generates random 10-digit account numbers.
import {
    generateAccountNumber
} from '../utils/accountNumber.js';


// Define the account types supported by FinTrans.
const ALLOWED_ACCOUNT_TYPES = ['current', 'savings'];


// Limit the number of attempts to generate
// an account number that does not already exist.
const MAX_ACCOUNT_NUMBER_ATTEMPTS = 5;


/**
 * FUNCTION: openAccount
 *
 * PURPOSE:
 * Creates a customer bank account and its corresponding
 * liability ledger account within one atomic transaction.
 *
 * @param {string} userId - Authenticated customer UUID.
 * @param {string} accountType - Current or savings.
 * @param {string} currency - Requested currency, defaulting to GBP.
 * @returns {Promise<Object>} Newly created bank account.
 */
export const openAccount = async (
    userId,
    accountType,
    currency = 'GBP'
) => {

    // Reject unsupported account types.
    if (!ALLOWED_ACCOUNT_TYPES.includes(accountType)) {
        const error = new Error(
            'Account type must be current or savings'
        );

        error.statusCode = 400;
        throw error;
    }

    // Reject currency values that are not strings.
    if (typeof currency !== 'string') {
        const error = new Error('Currency must be a string');
        error.statusCode = 400;
        throw error;
    }

    // Remove surrounding whitespace from the supplied currency.
    const trimmedCurrency = currency.trim();

    // Require exactly three ASCII letters before normalisation.
    // This prevents Unicode characters from becoming valid codes.
    if (!/^[A-Za-z]{3}$/.test(trimmedCurrency)) {
        const error = new Error('Invalid currency code');
        error.statusCode = 400;
        throw error;
    }

    // Normalise the validated ASCII currency code to uppercase.
    const currencyCode = trimmedCurrency.toUpperCase();

    // Retry account creation if an account number collision occurs.
    for (
        let attempt = 1;
        attempt <= MAX_ACCOUNT_NUMBER_ATTEMPTS;
        attempt++
    ) {

        // Generate a unique candidate account number.
        const accountNumber = generateAccountNumber();

        // Acquire a dedicated PostgreSQL connection.
        const client = await pool.connect();

        // Track connection errors that require discarding the client.
        let connectionError;

        try {

            // Start an atomic database transaction.
            await client.query('BEGIN');

            // Validate the currency against PostgreSQL.
            // The database function rejects unsupported
            // and inactive currencies.
            try {
                await client.query(
                    'SELECT public.validate_active_currency($1::CHAR(3))',
                    [currencyCode]
                );
            } catch (error) {
                // Convert expected currency validation failures
                // into safe HTTP 400 application errors.
                if (error.code === '23514') {
                    const validationError = new Error(
                        'Currency is unsupported or inactive'
                    );
                    validationError.statusCode = 400;
                    throw validationError;
                }

                // Preserve unexpected database errors.
                throw error;
            }

            // Create the operational bank account.
            const account = await createAccount(
                client,
                userId,
                accountNumber,
                accountType,
                currencyCode
            );

            // Create the corresponding customer liability account
            // using the same database connection.
            await createCustomerLedgerAccount(
                client,
                account
            );

            // Permanently save both records together.
            await client.query('COMMIT');

            // Return the newly created bank account.
            return account;

        } catch (error) {

            try {

                // Undo all changes if either operation fails.
                await client.query('ROLLBACK');

            } catch (rollbackError) {

                // Mark the connection as unsafe for reuse.
                connectionError = rollbackError;

                // Report the rollback failure.
                console.error(
                    'Account creation rollback failed:',
                    rollbackError
                );

                throw rollbackError;
            }

            // Identify account number uniqueness violations.
            const isAccountNumberCollision =
                error.code === '23505' &&
                error.constraint ===
                    'accounts_account_number_key';

            // Retry with another account number.
            if (isAccountNumberCollision) {
                continue;
            }

            // Forward unexpected errors to the controller.
            throw error;

        } finally {

            // Always release the database connection.
            // Discard it if rollback failed.
            client.release(connectionError);
        }
    }

    // Report failure after exhausting all retry attempts.
    const error = new Error(
        'Unable to generate a unique account number'
    );

    error.statusCode = 503;
    throw error;
};

/**
 * FUNCTION: getCustomerAccounts
 *
 * PURPOSE:
 * Retrieves all bank accounts belonging to
 * the authenticated customer.
 *
 * @param {string} userId - Authenticated customer UUID.
 * @returns {Promise<Array>} Customer's bank accounts.
 */
export const getCustomerAccounts = async (userId) => {

    // Request all accounts associated with this customer.
    const accounts = await findAccountsByUserId(userId);

    // Return the accounts to the controller.
    // An empty array is valid if no accounts exist.
    return accounts;
};


/**
 * FUNCTION: getCustomerAccount
 *
 * PURPOSE:
 * Retrieves a specific bank account belonging
 * to the authenticated customer.
 *
 * @param {string} accountId - Bank account UUID.
 * @param {string} userId - Authenticated customer UUID.
 * @returns {Promise<Object>} Customer's account.
 */
export const getCustomerAccount = async (
    accountId,
    userId
) => {

    // Search using both the account ID and customer ID.
    // The model enforces account ownership.
    const account = await findAccountById(
        accountId,
        userId
    );

    // Reject requests for nonexistent accounts or
    // accounts belonging to another customer.
    if (!account) {

        const error = new Error('Account not found');

        // Return 404 in both situations to avoid
        // revealing whether another customer's account exists.
        error.statusCode = 404;

        throw error;
    }

    // Return the account when ownership is confirmed.
    return account;
};


/**
 * FUNCTION: getCustomerAccountBalance
 *
 * PURPOSE:
 * Retrieves the current balance of a specific
 * bank account owned by the authenticated customer.
 *
 * @param {string} accountId - Bank account UUID.
 * @param {string} userId - Authenticated customer UUID.
 * @returns {Promise<Object>} Account balance information.
 */
export const getCustomerAccountBalance = async (
    accountId,
    userId
) => {

    // Retrieve balance information from PostgreSQL.
    // The model verifies that the account belongs
    // to the authenticated customer.
    const balance = await getAccountBalance(
        accountId,
        userId
    );

    // Reject the request if the account cannot be found
    // or does not belong to the authenticated customer.
    if (!balance) {

        const error = new Error('Account not found');

        error.statusCode = 404;

        throw error;
    }

    // Return the balance information without converting
    // monetary values into floating-point numbers.
    return balance;
};
