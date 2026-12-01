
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
 * Creates a new bank account for an authenticated
 * customer after validating the account type.
 *
 * @param {string} userId - Authenticated customer UUID.
 * @param {string} accountType - Current or savings.
 * @returns {Promise<Object>} Newly created account.
 */
export const openAccount = async (userId, accountType) => {

    // Check whether the requested account type
    // is supported by FinTrans.
    if (!ALLOWED_ACCOUNT_TYPES.includes(accountType)) {

        // Create an error for the controller to handle.
        const error = new Error(
            'Account type must be current or savings'
        );

        // HTTP 400 indicates an invalid client request.
        error.statusCode = 400;

        throw error;
    }

    // Attempt account creation up to five times.
    // Retrying protects against random account number
    // collisions without creating an infinite loop.
    for (
        let attempt = 1;
        attempt <= MAX_ACCOUNT_NUMBER_ATTEMPTS;
        attempt++
    ) {

        // Generate a new random 10-digit account number.
        const accountNumber = generateAccountNumber();

        try {

            // Send the customer ID, generated account
            // number and account type to the database model.
            const account = await createAccount(
                userId,
                accountNumber,
                accountType
            );

            // Return the newly created account.
            // Returning also terminates the retry loop.
            return account;

        } catch (error) {

            // PostgreSQL error code 23505 indicates
            // a unique constraint violation.
            //
            // Check the constraint name to ensure that
            // only account number collisions are retried.
            const isAccountNumberCollision =
                error.code === '23505' &&
                error.constraint === 'accounts_account_number_key';

            if (isAccountNumberCollision) {

                // Generate another number on the next
                // iteration of the loop.
                continue;
            }

            // Forward unexpected database errors
            // instead of incorrectly retrying them.
            throw error;
        }
    }

    // If every attempt fails, report that account
    // creation is temporarily unavailable.
    const error = new Error(
        'Unable to generate a unique account number'
    );

    // HTTP 503 indicates temporary unavailability.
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
