
/**
 * FILE: account.model.js
 *
 * PROJECT: FinTrans
 * ARCHITECTURE: Modular Monolithic
 * LAYER: Data Access Layer
 *
 * PURPOSE:
 * Handles database operations related to customer
 * bank accounts in PostgreSQL.
 *
 * RESPONSIBILITIES:
 * 1. Create new bank accounts.
 * 2. Retrieve all accounts belonging to a customer.
 * 3. Retrieve a specific customer account.
 * 4. Retrieve an account balance.
 */

// Import the PostgreSQL connection pool.
// This allows the model to execute SQL queries
// using reusable database connections.
import pool from '../config/database.js';


/**
 * FUNCTION: createAccount
 *
 * PURPOSE:
 * Creates a new bank account for a registered customer.
 *
/**
 * FUNCTION: createAccount
 *
 * PURPOSE:
 * Creates a new bank account for a registered customer
 * within a shared PostgreSQL transaction.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {string} userId - Customer's unique UUID.
 * @param {string} accountNumber - Generated account number.
 * @param {string} accountType - Current or savings.
 * @returns {Promise<Object>} Newly created account.
 */
export const createAccount = async (
    client,
    userId,
    accountNumber,
    accountType
) => {
    // Insert a new account into the accounts table.
    // Every new account starts with a zero balance,
    // GBP currency and an active status.
    //
    // Parameterised queries protect against SQL injection.
    const result = await client.query(
        `
        INSERT INTO accounts (
            user_id,
            account_number,
            account_type,
            balance,
            currency,
            is_active
        )
        VALUES ($1, $2, $3, 0.00, 'GBP', TRUE)

        RETURNING
            id,
            user_id,
            account_number,
            account_type,
            balance,
            currency,
            is_active,
            created_at
        `,
        [userId, accountNumber, accountType]
    );

    // Return the newly created account record.
    return result.rows[0];
};


/**
 * FUNCTION: findAccountsByUserId
 *
 * PURPOSE:
 * Retrieves all bank accounts owned by a customer.
 *
 * @param {string} userId - Customer's unique UUID.
 * @returns {Promise<Array>} List of customer accounts.
 */
export const findAccountsByUserId = async (userId) => {

    // Retrieve only accounts belonging to this customer.
    // Sort accounts from newest to oldest.
    const result = await pool.query(
        `
        SELECT
            id,
            user_id,
            account_number,
            account_type,
            balance,
            currency,
            is_active,
            created_at
        FROM accounts
        WHERE user_id = $1
        ORDER BY created_at DESC
        `,
        [userId]
    );

    // Return all matching accounts.
    // An empty array is returned if no accounts exist.
    return result.rows;
};


/**
 * FUNCTION: findAccountById
 *
 * PURPOSE:
 * Retrieves a specific account belonging to a customer.
 *
 * SECURITY:
 * Both the account ID and customer ID must match.
 * This prevents customers from accessing accounts
 * belonging to other customers.
 *
 * @param {string} accountId - Account UUID.
 * @param {string} userId - Authenticated customer's UUID.
 * @returns {Promise<Object|undefined>} Matching account.
 */
export const findAccountById = async (
    accountId,
    userId
) => {

    // Search using both account ID and owner ID.
    const result = await pool.query(
        `
        SELECT
            id,
            user_id,
            account_number,
            account_type,
            balance,
            currency,
            is_active,
            created_at
        FROM accounts
        WHERE id = $1
        AND user_id = $2
        `,
        [accountId, userId]
    );

    // Return the matching account or undefined.
    return result.rows[0];
};


/**
 * FUNCTION: getAccountBalance
 *
 * PURPOSE:
 * Retrieves the current balance of a customer's account.
 *
 * @param {string} accountId - Account UUID.
 * @param {string} userId - Authenticated customer's UUID.
 * @returns {Promise<Object|undefined>} Balance information.
 */
export const getAccountBalance = async (
    accountId,
    userId
) => {

    // Retrieve only the information required
    // for a balance enquiry.
    //
    // Verify ownership using the customer ID.
    const result = await pool.query(
        `
        SELECT
            id,
            account_number,
            balance,
            currency
        FROM accounts
        WHERE id = $1
        AND user_id = $2
        `,
        [accountId, userId]
    );

    // Return the balance information or undefined
    // if the account does not belong to the customer.
    return result.rows[0];
};
