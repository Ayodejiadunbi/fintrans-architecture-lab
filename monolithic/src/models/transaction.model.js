
/**

 *
 * PURPOSE:
 * Provides reusable database operations for
 * financial transactions.
 *
 * All operations receive a PostgreSQL client
 * so they can participate in the same
 * database transaction.
 */


/**
 * FUNCTION: lockAccount
 *
 * PURPOSE:
 * Retrieves and locks a customer's account
 * before performing a financial operation.
 *
 *
 * @param {object} client - PostgreSQL client.
 * @param {string} accountId - Account UUID.
 * @param {string} userId - Customer UUID.
 * @returns {object|undefined} Account record.
 */
import pool from '../config/database.js';
export const lockAccount = async (
    client,
    accountId,
    userId
) => {

    // Retrieve an active account belonging
    // to the authenticated customer.
    //
    // FOR UPDATE locks the selected row until
    // the database transaction finishes.
    const result = await client.query(
        `
        SELECT
            id,
            user_id,
            account_number,
            balance,
            currency,
            is_active
        FROM accounts
        WHERE id = $1
          AND user_id = $2
          AND is_active = TRUE
        FOR UPDATE
        `,
        [accountId, userId]
    );

    // Return the matching account record.
    return result.rows[0];
};


/**
 * FUNCTION: findTransactionByIdempotencyKey
 *
 * PURPOSE:
 * Checks whether a transaction request has
 * already been processed.
 *
 * @param {object} client - PostgreSQL client.
 * @param {string} idempotencyKey - Request UUID.
 * @returns {object|undefined} Transaction record.
 */
export const findTransactionByIdempotencyKey =
    async (client, idempotencyKey) => {

    // Search for an existing transaction
    // using its unique idempotency key.
    const result = await client.query(
        `
        SELECT *
        FROM transactions
        WHERE idempotency_key = $1
        `,
        [idempotencyKey]
    );

    // Return the existing transaction if found.
    // The service must verify ownership and
    // request details before exposing this data.
    return result.rows[0];
};


/**
 * FUNCTION: createTransaction
 *
 * PURPOSE:
 * Creates a pending financial transaction
 * before updating an account balance.
 *
 * @param {object} client - PostgreSQL client.
 * @param {object} transactionData - Transaction details.
 * @returns {object|undefined} Created transaction.
 */
export const createTransaction = async (
    client,
    transactionData
) => {

    // Extract the required transaction details.
    const {
        reference,
        sourceAccountId,
        destinationAccountId,
        transactionType,
        amount,
        currency,
        description,
        idempotencyKey,

        // Ordinary transactions have no original reversal reference.
        reversalOfTransactionId = null
    } = transactionData;


    // Insert a pending transaction.
    //
    // ON CONFLICT prevents a duplicate
    // idempotency key from creating another record.
    //
    // The service must check whether a row
    // was inserted before crediting an account.
    const result = await client.query(
        `
        INSERT INTO transactions (
            reference,
            source_account_id,
            destination_account_id,
            transaction_type,
            amount,
            currency,
            status,
            description,
            idempotency_key,
            reversal_of_transaction_id
        )
        VALUES (
            $1, $2, $3, $4, $5,
            $6, 'pending', $7, $8, $9
        )
        ON CONFLICT (idempotency_key)
        DO NOTHING
        RETURNING *
        `,
        [
            reference,
            sourceAccountId,
            destinationAccountId,
            transactionType,
            amount,
            currency,
            description,
            idempotencyKey,

            // Bind the original transaction UUID to parameter $9.
            reversalOfTransactionId
        ]
    );

    // Return the newly inserted transaction.
    // Returns undefined if the key already exists.
    return result.rows[0];
};


/**
 * FUNCTION: creditAccount
 *
 * PURPOSE:
 * Increases the balance of an active account.
 *
 * @param {object} client - PostgreSQL client.
 * @param {string} accountId - Account UUID.
 * @param {string} userId - Customer UUID.
 * @param {string} amount - Validated decimal amount.
 * @returns {object|undefined} Updated account.
 */
export const creditAccount = async (
    client,
    accountId,
    userId,
    amount
) => {

    // Increase the balance using exact
    // PostgreSQL NUMERIC arithmetic.
    //
    // Update the account modification timestamp.
    //
    // Verify ownership and active status again.
    const result = await client.query(
        `
        UPDATE accounts
        SET
            balance = balance + $1::NUMERIC,
            updated_at = NOW()
        WHERE id = $2
          AND user_id = $3
          AND is_active = TRUE
        RETURNING
            id,
            account_number,
            balance,
            currency,
            updated_at
        `,
        [amount, accountId, userId]
    );

    // Return the updated account information.
    return result.rows[0];
};


/**
 * FUNCTION: completeTransaction
 *
 * PURPOSE:
 * Marks a pending financial transaction
 * as successfully completed.
 *
 * @param {object} client - PostgreSQL client.
 * @param {string} transactionId - Transaction UUID.
 * @returns {object|undefined} Completed transaction.
 */
export const completeTransaction = async (
    client,
    transactionId
) => {

    // Change the transaction status to completed.
    //
    // Only pending transactions can be completed.
    // Record the exact completion timestamp.
    const result = await client.query(
        `
        UPDATE transactions
        SET
            status = 'completed',
            completed_at = clock_timestamp()
        WHERE id = $1
          AND status = 'pending'
        RETURNING *
        `,
        [transactionId]
    );

    // Return the completed transaction record.
    return result.rows[0];
};

/**
 * Deducts money from an active customer account.
 *
 * The operation uses the existing PostgreSQL
 * transaction connection to maintain atomicity.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {string} accountId - Account UUID.
 * @param {string} userId - Authenticated customer UUID.
 * @param {string} amount - Validated withdrawal amount.
 *
 * @returns {Promise<Object|undefined>}
 * Updated account details, or undefined if no
 * eligible account could be debited.
 */
export const debitAccount = async (
    client,
    accountId,
    userId,
    amount
) => {

    // Deduct the requested amount directly in PostgreSQL.
    // Using NUMERIC avoids JavaScript floating-point errors.
    const result = await client.query(
        `
        UPDATE accounts
        SET
            balance = balance - $1::NUMERIC,
            updated_at = NOW()
        WHERE
            id = $2
            AND user_id = $3
            AND is_active = TRUE
            AND balance >= $1::NUMERIC
        RETURNING
            id,
            account_number,
            balance,
            currency,
            updated_at
        `,
        [amount, accountId, userId]
    );

    // Return the updated account if the deduction succeeds.
    return result.rows[0];
};
/**
 * Locks both accounts involved in a money transfer.
 *
 * This function prevents other transactions from modifying
 * the accounts while the current transfer is being processed.
 *
 * @param {Object} client - Active PostgreSQL transaction client.
 * @param {string} sourceAccountId - Account sending the money.
 * @param {string} destinationAccountId - Account receiving the money.
 * @returns {Promise<Array>} The locked account records.
 */
export const lockTransferAccounts = async (
    client,
    sourceAccountId,
    destinationAccountId
) => {

    // Retrieve and lock both accounts in a consistent order.
    const result = await client.query(
        `
        SELECT
            id,
            user_id,
            account_number,
            balance,
            currency,
            is_active
        FROM accounts
        WHERE id IN ($1, $2)

        -- Lock accounts in ascending ID order to reduce
        -- the risk of deadlocks between concurrent transfers.
        ORDER BY id ASC

        -- Prevent conflicting modifications until
        -- the database transaction commits or rolls back.
        FOR UPDATE
        `,
        [
            sourceAccountId,
            destinationAccountId
        ]
    );

    // Return the account records to the service layer.
    // The service will validate ownership and account status.
    return result.rows;
};


/**
 * Retrieves transactions belonging to an authenticated customer.
 *
 * @param {string} userId - The authenticated customer's UUID.
 * @returns {Promise<Array>} The customer's transaction records.
 */
export const findTransactionsByUserId = async (userId) => {

    // Execute a parameterised SQL query to retrieve
    // transactions associated with the customer's accounts.
    const result = await pool.query(
        `
        SELECT
            t.id,
            t.reference,
            t.reversal_of_transaction_id,
            t.transaction_type,
            t.source_account_id,
            t.destination_account_id,
            t.amount,
            t.currency,
            t.status,
            t.description,
            t.created_at,
            t.completed_at

        FROM transactions t

        WHERE EXISTS (
            SELECT 1
            FROM accounts a
            WHERE a.user_id = $1
            AND (
                a.id = t.source_account_id
                OR a.id = t.destination_account_id
            )
        )

        ORDER BY t.created_at DESC, t.id DESC

        LIMIT 100
        `,
        [userId]
    );

    // Return the transaction records retrieved from PostgreSQL.
    return result.rows;
};


/**
 * Retrieves a specific transaction belonging to
 * an authenticated customer.
 *
 * @param {string} transactionId - Unique transaction UUID.
 * @param {string} userId - Authenticated customer's UUID.
 * @returns {Promise<Object|undefined>} Matching transaction.
 */
export const findTransactionById = async (
    transactionId,
    userId
) => {

    // Execute a parameterised SQL query to retrieve
    // the requested transaction securely.
    const result = await pool.query(
        `
        SELECT
            t.id,
            t.reference,
            t.reversal_of_transaction_id,
            t.transaction_type,
            t.source_account_id,
            t.destination_account_id,
            t.amount,
            t.currency,
            t.status,
            t.description,
            t.created_at,
            t.completed_at

        FROM transactions t

        WHERE t.id = $1

        AND EXISTS (
            SELECT 1
            FROM accounts a
            WHERE a.user_id = $2
            AND (
                a.id = t.source_account_id
                OR a.id = t.destination_account_id
            )
        )
        `,
        [transactionId, userId]
    );

    // Return the matching transaction or undefined
    // if the customer does not own the transaction.
    return result.rows[0];
};

/**
 * FUNCTION: findOriginalTransaction
 *
 * PURPOSE:
 * Retrieves an original financial transaction
 * for authorised reversal processing.
 *
 * SECURITY:
 * Administrator authorisation must be verified
 * by the service layer before calling this function.
 *
 * @param {Object} client - Active PostgreSQL client.
 * @param {string} transactionId - Original transaction UUID.
 * @returns {Promise<Object|undefined>} Original transaction.
 */
export const findOriginalTransaction = async (
    client,
    transactionId
) => {

    // Retrieve the original transaction using
    // a parameterised query to prevent SQL injection.
    const result = await client.query(
        `
        SELECT *
        FROM transactions
        WHERE id = $1
        `,
        [transactionId]
    );

    // Return the original transaction or undefined
    // if the supplied transaction does not exist.
    return result.rows[0];
};
