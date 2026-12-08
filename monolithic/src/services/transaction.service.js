/**
 * FILE: transaction.service.js
 *
 * PURPOSE:
 * Coordinates financial transactions using
 * PostgreSQL ACID transaction principles.
 *
 * Supports secure deposit processing,
 * concurrency protection, rollback and
 * idempotency.
 */


// Import the PostgreSQL connection pool.
import pool from '../config/database.js';


// Import reusable database operations for financial transactions.
import {
    lockAccount,
    findTransactionByIdempotencyKey,
    createTransaction,
    creditAccount,
    completeTransaction,
    debitAccount,
    lockTransferAccounts,
    findTransactionsByUserId,
    findTransactionById,

    // Retrieve original transactions for authorised reversals.
    findOriginalTransaction
} from '../models/transaction.model.js';

// Import the accounting service responsible for creating
// balanced journals and double-entry ledger postings.
import {
    recordFinancialTransaction
} from './ledger.service.js';

// Import the service responsible for generating
// atomic customer financial notifications.
import {
    notifyFinancialTransaction
} from './notification.service.js';

// Import the transaction reference generator.
import {
    generateTransactionReference
} from '../utils/transactionReference.js';


// Import the monetary validation utility.
import {
    validateAmount,
    areAmountsEqual
} from '../utils/amountValidator.js';


/**
 * FUNCTION: createServiceError
 *
 * PURPOSE:
 * Creates an error containing an HTTP status code.
 *
 * @param {string} message - Error description.
 * @param {number} statusCode - HTTP status code.
 * @returns {Error} Configured error object.
 */
const createServiceError = (message, statusCode) => {

    // Create a standard JavaScript error.
    const error = new Error(message);

    // Attach the appropriate HTTP status code.
    error.statusCode = statusCode;

    // Return the configured error.
    return error;
};


/**
 * FUNCTION: isValidUUID
 *
 * PURPOSE:
 * Checks whether a supplied identifier
 * matches the standard UUID format.
 *
 * @param {string} value - Identifier to validate.
 * @returns {boolean} Validation result.
 */
const isValidUUID = (value) => {

    // Define the accepted UUID format.
    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Verify the data type and UUID structure.
    return typeof value === 'string' &&
        uuidPattern.test(value);
};



/**
 * FUNCTION: validateCurrencyAmount
 *
 * PURPOSE:
 * Validates monetary amounts using authoritative
 * currency definitions stored in PostgreSQL.
 *
 * @param {object} client - Active database connection.
 * @param {string} currency - Locked account currency.
 * @param {string} amount - Original monetary input.
 * @returns {Promise<string>} Validated monetary amount.
 */
const validateCurrencyAmount = async (
    client,
    currency,
    amount
) => {

    // Standardise the currency retrieved from the account.
    const currencyCode = currency.trim();

    try {

        // Validate currency availability and acquire
        // a shared lock until the transaction finishes.
        await client.query(
            'SELECT public.validate_active_currency($1::CHAR(3))',
            [currencyCode]
        );

    } catch (error) {

        // Convert unsupported or inactive currency
        // errors into a controlled HTTP 400 response.
        if (error.code === '23514') {
            throw createServiceError(
                'Currency is unsupported or inactive',
                400
            );
        }

        // Preserve unexpected database errors.
        throw error;
    }

    // Retrieve the authoritative currency precision.
    // The previous function holds the currency row lock.
    const result = await client.query(
        `SELECT decimal_places
         FROM public.currencies
         WHERE code = $1::CHAR(3)`,
        [currencyCode]
    );

    // Reject unexpected database inconsistencies.
    if (result.rowCount !== 1) {
        throw new Error('Currency definition not found');
    }

    // Extract the permitted number of decimal places.
    const decimalPlaces = result.rows[0].decimal_places;

    // Apply currency-specific monetary validation.
    return validateAmount(amount, decimalPlaces);
};


/**
 * FUNCTION: verifyExistingDeposit
 *
 * PURPOSE:
 * Ensures that a previously used idempotency
 * key belongs to the same deposit request.
 *
 * Prevents a customer from reusing a key
 * for a different financial operation.
 *
 * @param {object} transaction - Existing transaction.
 * @param {object} request - Current deposit request.
 * @returns {object} Verified transaction.
 */
const verifyExistingDeposit = (transaction, request) => {

    // Compare the existing transaction against
    // the current deposit request.
    const isSameRequest =
        transaction &&
        // Prevent ordinary requests from replaying reversals.
        transaction.reversal_of_transaction_id == null &&
        transaction.transaction_type === 'deposit' &&
        transaction.destination_account_id === request.accountId &&
        transaction.source_account_id === null &&
        areAmountsEqual(transaction.amount, request.amount) &&
        transaction.currency === request.currency &&
        transaction.description === request.description;

    // Reject reused keys with different details.
    // Do not expose another customer's transaction.
    if (!isSameRequest) {

        throw createServiceError(
            'Idempotency key already used',
            409
        );
    }

    // Only completed deposits can be replayed
    // as successful financial operations.
    if (transaction.status !== 'completed') {

        throw createServiceError(
            'Transaction is not completed',
            409
        );
    }

    // Return the previously completed transaction.
    return transaction;
};


/**
 * FUNCTION: depositMoney
 *
 * PURPOSE:
 * Deposits simulated funds into an active
 * account belonging to the authenticated user.
 *
 * Uses a dedicated PostgreSQL connection
 * to guarantee atomic financial operations.
 *
 * @param {object} depositData - Deposit request.
 * @returns {object} Deposit transaction result.
 */
export const depositMoney = async (depositData) => {

    // Extract the required request information.
    const {
        userId,
        accountId,
        amount,
        idempotencyKey,
        description
    } = depositData;


    // Validate the customer and account identifiers.
    if (!isValidUUID(userId) ||
        !isValidUUID(accountId)) {

        throw createServiceError(
            'Invalid user or account ID',
            400
        );
    }


    // Validate the idempotency key.
    if (!isValidUUID(idempotencyKey)) {

        throw createServiceError(
            'Invalid idempotency key',
            400
        );
    }


    // Validate the general monetary format before acquiring
    // a database connection or locking the account.
    // Currency-specific precision will be checked later.
    validateAmount(amount, 3);


    // Reject descriptions with invalid data types
    // or excessive lengths.
    if (
        description !== undefined &&
        description !== null &&
        (
            typeof description !== 'string' ||
            description.length > 255
        )
    ) {

        throw createServiceError(
            'Invalid transaction description',
            400
        );
    }


    // Standardise the account UUID.
    const normalizedAccountId = accountId.toLowerCase();


    // Use a default description when none is supplied.
    const transactionDescription =
        description?.trim() || 'Account deposit';


    // Obtain a dedicated PostgreSQL connection.
    // All queries must use this same connection.
    const client = await pool.connect();


    // Track whether the connection becomes unusable.
    let connectionError;


    try {

        // Start an atomic database transaction.
        // Explicitly use READ COMMITTED isolation.
        await client.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );


        // Retrieve and lock the customer's account.
        // Other financial operations on this account
        // must wait until the lock is released.
        const account = await lockAccount(
            client,
            normalizedAccountId,
            userId
        );


        // Reject nonexistent, inactive or
        // unauthorised accounts.
        if (!account) {

            throw createServiceError(
                'Active account not found',
                404
            );
        }


        // Validate the original amount using the locked
        // account's currency and authoritative precision.
        const validatedAmount = await validateCurrencyAmount(
            client,
            account.currency,
            amount
        );


        // Prepare the request details used to
        // verify repeated deposit requests.
        const requestDetails = {
            accountId: normalizedAccountId,
            amount: validatedAmount,
            currency: account.currency,
            description: transactionDescription
        };


        // Check whether the idempotency key
        // has already been processed.
        const existingTransaction =
            await findTransactionByIdempotencyKey(
                client,
                idempotencyKey
            );


        // Return the original transaction if this
        // is a legitimate retry of the same request.
        if (existingTransaction) {

            const verifiedTransaction =
                verifyExistingDeposit(
                    existingTransaction,
                    requestDetails
                );

            // Finish the database transaction
            // and release the account lock.
            await client.query('COMMIT');

            // No additional funds are credited.
            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }


        // Generate a unique transaction reference.
        const reference =
            generateTransactionReference('deposit');


        // Insert a pending deposit transaction.
        const transaction = await createTransaction(
            client,
            {
                reference,
                sourceAccountId: null,
                destinationAccountId: normalizedAccountId,
                transactionType: 'deposit',
                amount: validatedAmount,
                currency: account.currency,
                description: transactionDescription,
                idempotencyKey
            }
        );


        // Handle a concurrent request that inserted
        // the same idempotency key first.
        if (!transaction) {

            // Retrieve the transaction created
            // by the competing request.
            const duplicateTransaction =
                await findTransactionByIdempotencyKey(
                    client,
                    idempotencyKey
                );

            // Verify that the request details match.
            const verifiedTransaction =
                verifyExistingDeposit(
                    duplicateTransaction,
                    requestDetails
                );

            // Finish without crediting funds again.
            await client.query('COMMIT');

            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }


        // Increase the customer's account balance
        // using exact PostgreSQL decimal arithmetic.
        const updatedAccount = await creditAccount(
            client,
            normalizedAccountId,
            userId,
            validatedAmount
        );


        // Ensure that the account update succeeded.
        if (!updatedAccount) {

            throw createServiceError(
                'Unable to update account balance',
                500
            );
        }


        // Mark the financial transaction as completed.
        const completedTransaction =
            await completeTransaction(
                client,
                transaction.id
            );


        // Ensure that the transaction status
        // was successfully updated.
        if (!completedTransaction) {

            throw createServiceError(
                'Unable to complete transaction',
                500
            );
        }


        // Create balanced accounting entries for the deposit.
        await recordFinancialTransaction(
            client,
            completedTransaction
        );

        // Notify the verified owner of the credited account.
        // Reuse the active connection to preserve atomicity.
        await notifyFinancialTransaction(
            client,
            completedTransaction,
            {
                destinationUserId: account.user_id
            }
        );

        // Commit balances, transaction, ledger and notification together.
        await client.query('COMMIT');

        // Return the successful deposit result.
        return {
            replayed: false,
            transaction: completedTransaction,
            account: updatedAccount
        };


    } catch (error) {

        // If any operation fails, undo all
        // uncommitted database changes.
        try {

            await client.query('ROLLBACK');

        } catch (rollbackError) {

            // Mark the connection as unusable
            // if rollback itself fails.
            connectionError = rollbackError;

            console.error(
                'Transaction rollback failed:',
                rollbackError.message
            );
        }


        // Handle PostgreSQL numeric overflow.
        // This can occur if the resulting balance
        // exceeds the database numeric range.
        if (error.code === '22003') {

            throw createServiceError(
                'Account balance limit exceeded',
                409
            );
        }


        // Pass the original error to the controller.
        throw error;


    } finally {

        // Always release the dedicated connection.
        // Destroy it instead of reusing it if
        // rollback failed.
        client.release(connectionError);
    }

};

/**
 * Verifies whether an existing withdrawal matches
 * the details of a repeated withdrawal request.
 *
 * @param {Object} transaction - Existing transaction.
 * @param {Object} request - Current withdrawal request.
 * @returns {Object} Verified existing transaction.
 */
const verifyExistingWithdrawal = (transaction, request) => {

    // Compare the original transaction with the new request.
    const isSameRequest =
        transaction &&
        // Prevent ordinary requests from replaying reversals.
        transaction.reversal_of_transaction_id == null &&
        transaction.transaction_type === 'withdrawal' &&
        transaction.source_account_id === request.accountId &&
        transaction.destination_account_id === null &&
        areAmountsEqual(transaction.amount, request.amount) &&
        transaction.currency === request.currency &&
        transaction.description === request.description;

    // Reject the key if the request details have changed.
    if (!isSameRequest) {
        throw createServiceError(
            'Idempotency key already used',
            409
        );
    }

    // Only completed transactions can be replayed.
    if (transaction.status !== 'completed') {
        throw createServiceError(
            'Transaction is not completed',
            409
        );
    }

    // Return the original transaction without deducting money again.
    return transaction;
};

/**
 * Processes a secure and atomic customer withdrawal.
 *
 * @param {Object} withdrawalData - Withdrawal request details.
 * @returns {Promise<Object>} Transaction and updated account.
 */
export const withdrawMoney = async (withdrawalData) => {

    // Extract the information required for the withdrawal.
    const {
        userId,
        accountId,
        amount,
        idempotencyKey,
        description
    } = withdrawalData;

    // Validate the customer and account identifiers.
    if (!isValidUUID(userId) || !isValidUUID(accountId)) {
        throw createServiceError(
            'Invalid user or account ID',
            400
        );
    }

    // Ensure the idempotency key is a valid UUID.
    if (!isValidUUID(idempotencyKey)) {
        throw createServiceError(
            'Invalid idempotency key',
            400
        );
    }

    // Validate the general monetary format before acquiring
    // a database connection or locking the account.
    // Currency-specific precision will be checked later.
    validateAmount(amount, 3);

    // Validate the optional transaction description.
    if (
        description !== undefined &&
        description !== null &&
        (
            typeof description !== 'string' ||
            description.length > 255
        )
    ) {
        throw createServiceError(
            'Invalid transaction description',
            400
        );
    }

    // Normalise the account ID and description.
    const normalizedAccountId = accountId.toLowerCase();

    const transactionDescription =
        description?.trim() || 'Account withdrawal';

    // Obtain a dedicated PostgreSQL connection.
    const client = await pool.connect();

    // Track connection errors during rollback.
    let connectionError;

    try {

        // Start an atomic database transaction.
        await client.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );

        // Lock the account to protect concurrent balance updates.
        const account = await lockAccount(
            client,
            normalizedAccountId,
            userId
        );

        // Reject missing, inactive or unauthorised accounts.
        if (!account) {
            throw createServiceError(
                'Active account not found',
                404
            );
        }

        // Validate the original monetary amount using
        // the locked account's authoritative currency rules.
        const validatedAmount = await validateCurrencyAmount(
            client,
            account.currency,
            amount
        );

        // Prepare the details used for idempotency verification.
        const requestDetails = {
            accountId: normalizedAccountId,
            amount: validatedAmount,
            currency: account.currency,
            description: transactionDescription
        };

        // Check whether this request was previously processed.
        const existingTransaction =
            await findTransactionByIdempotencyKey(
                client,
                idempotencyKey
            );

        // Return the original transaction if this is a replay.
        if (existingTransaction) {

            const verifiedTransaction =
                verifyExistingWithdrawal(
                    existingTransaction,
                    requestDetails
                );

            // Finish the transaction and release the row lock.
            await client.query('COMMIT');

            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }

        // Generate a unique withdrawal reference.
        const reference =
            generateTransactionReference('withdrawal');

        // Create a pending withdrawal record.
        const transaction = await createTransaction(
            client,
            {
                reference,
                sourceAccountId: normalizedAccountId,
                destinationAccountId: null,
                transactionType: 'withdrawal',
                amount: validatedAmount,
                currency: account.currency,
                description: transactionDescription,
                idempotencyKey
            }
        );

        // Handle a competing request using the same key.
        if (!transaction) {

            const duplicateTransaction =
                await findTransactionByIdempotencyKey(
                    client,
                    idempotencyKey
                );

            const verifiedTransaction =
                verifyExistingWithdrawal(
                    duplicateTransaction,
                    requestDetails
                );

            // Finish without deducting money again.
            await client.query('COMMIT');

            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }

        // Deduct the requested amount from the account.
        // The database model prevents negative balances.
        const updatedAccount = await debitAccount(
            client,
            normalizedAccountId,
            userId,
            validatedAmount
        );

        // Reject the withdrawal if sufficient funds
        // are not available.
        if (!updatedAccount) {
            throw createServiceError(
                'Insufficient funds',
                409
            );
        }

        // Mark the withdrawal transaction as completed.
        const completedTransaction =
            await completeTransaction(
                client,
                transaction.id
            );

        // Ensure the transaction was successfully completed.
        if (!completedTransaction) {
            throw createServiceError(
                'Unable to complete transaction',
                500
            );
        }

        // Create balanced accounting entries for the withdrawal.
        await recordFinancialTransaction(
            client,
            completedTransaction
        );

        // Notify the verified owner of the debited account.
        // Use the existing connection to preserve atomicity.
        await notifyFinancialTransaction(
            client,
            completedTransaction,
            {
                sourceUserId: account.user_id
            }
        );

        // Commit balances, transaction, ledger and notification together.
        await client.query('COMMIT');

        // Return the successful withdrawal details.
        return {
            replayed: false,
            transaction: completedTransaction,
            account: updatedAccount
        };

    } catch (error) {

        try {

            // Reverse all uncommitted database changes.
            await client.query('ROLLBACK');

        } catch (rollbackError) {

            // Record the connection failure so the pool
            // can discard the affected connection.
            connectionError = rollbackError;

            console.error(
                'Withdrawal rollback failed:',
                rollbackError.message
            );
        }

        // Forward the original error to the controller.
        throw error;

    } finally {

        // Release the database connection even if
        // the withdrawal fails.
        client.release(connectionError);
    }
};

export default {
    depositMoney,
    withdrawMoney
};
/**
 * Verifies whether an existing transfer matches
 * a previously submitted transfer request.
 *
 * Prevents duplicate transfers and conflicting
 * reuse of idempotency keys.
 *
 * @param {Object} transaction - Existing database transaction.
 * @param {Object} request - Incoming transfer details.
 * @returns {Object} Previously completed transaction.
 */
const verifyExistingTransfer = (transaction, request) => {

    // Compare the original transaction with the new request.
    const isSameRequest =
        transaction &&
        // Prevent ordinary requests from replaying reversals.
        transaction.reversal_of_transaction_id == null &&
        transaction.transaction_type === 'transfer' &&
        transaction.source_account_id === request.sourceAccountId &&
        transaction.destination_account_id === request.destinationAccountId &&
        areAmountsEqual(transaction.amount, request.amount) &&
        transaction.currency === request.currency &&
        transaction.description === request.description;

    // Reject reuse of a key with different transfer details.
    if (!isSameRequest) {
        throw createServiceError(
            'Idempotency key already used',
            409
        );
    }

    // Only completed transactions can be replayed successfully.
    if (transaction.status !== 'completed') {
        throw createServiceError(
            'Transaction is not completed',
            409
        );
    }

    // Return the original transaction without moving money again.
    return transaction;
};

/**
 * Transfers money between active accounts using
 * the same supported currency.
 *
 * The source account must belong to the authenticated
 * customer. The destination account may belong to
 * the same customer or another registered customer.
 *
 * Uses PostgreSQL transactions, row-level locking,
 * idempotency and atomic debit and credit operations.
 *
 * @param {Object} transferData - Incoming transfer information.
 * @returns {Promise<Object>} Completed transfer result.
 */
export const transferMoney = async (transferData) => {

    // Extract the information required to process the transfer.
    const {
        userId,
        sourceAccountId,
        destinationAccountId,
        amount,
        idempotencyKey,
        description
    } = transferData;

    // Validate the customer and both account identifiers.
    if (
        !isValidUUID(userId) ||
        !isValidUUID(sourceAccountId) ||
        !isValidUUID(destinationAccountId)
    ) {
        throw createServiceError(
            'Invalid user or account ID',
            400
        );
    }

    // Validate the idempotency key.
    if (!isValidUUID(idempotencyKey)) {
        throw createServiceError(
            'Invalid idempotency key',
            400
        );
    }

    // Normalise account identifiers for consistent comparison.
    const sourceId = sourceAccountId.toLowerCase();
    const destinationId = destinationAccountId.toLowerCase();

    // Prevent customers from transferring money
    // from an account back into the same account.
    if (sourceId === destinationId) {
        throw createServiceError(
            'Cannot transfer money to the same account',
            400
        );
    }

    // Validate the general monetary format before acquiring
    // a database connection or locking customer accounts.
    // Currency-specific precision will be checked later.
    validateAmount(amount, 3);

    // Validate the optional transaction description.
    if (
        description !== undefined &&
        description !== null &&
        (
            typeof description !== 'string' ||
            description.length > 255
        )
    ) {
        throw createServiceError(
            'Invalid transaction description',
            400
        );
    }

    // Provide a default description when none is supplied.
    const transactionDescription =
        description?.trim() || 'Account transfer';

    // Obtain a dedicated PostgreSQL connection.
    const client = await pool.connect();

    // Track connection errors that may make the client unsafe.
    let connectionError;

    try {

        // Start an atomic database transaction.
        await client.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );

        // Lock both accounts in a consistent order.
        const accounts = await lockTransferAccounts(
            client,
            sourceId,
            destinationId
        );

        // Identify the source account from the locked records.
        const sourceAccount = accounts.find(
            account => account.id === sourceId
        );

        // Identify the destination account.
        const destinationAccount = accounts.find(
            account => account.id === destinationId
        );

        // Verify that both accounts exist and are active.
        // Only the source account must belong to the sender.
        // The destination may belong to another customer.
        if (
            !sourceAccount ||
            !destinationAccount ||
            !sourceAccount.is_active ||
            !destinationAccount.is_active ||
            sourceAccount.user_id !== userId.toLowerCase()
        ) {
            throw createServiceError(
                'Active account not found',
                404
            );
        }

        // Prevent transfers between incompatible currencies.
        // Cross-currency transfers require the FX service.
        if (
            sourceAccount.currency !== destinationAccount.currency
        ) {
            throw createServiceError(
                'Incompatible account currencies',
                400
            );
        }

        // Validate currency activation and the original amount
        // using the authoritative currency precision.
        const validatedAmount = await validateCurrencyAmount(
            client,
            sourceAccount.currency,
            amount
        );

        // Prepare the details used for idempotency comparison.
        const requestDetails = {
            sourceAccountId: sourceId,
            destinationAccountId: destinationId,
            amount: validatedAmount,
            currency: sourceAccount.currency,
            description: transactionDescription
        };

        // Check whether this transfer has already been processed.
        const existingTransaction =
            await findTransactionByIdempotencyKey(
                client,
                idempotencyKey
            );

        // Return the original transaction if this is a valid replay.
        if (existingTransaction) {

            const verifiedTransaction =
                verifyExistingTransfer(
                    existingTransaction,
                    requestDetails
                );

            // End the database transaction and release its locks.
            await client.query('COMMIT');

            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }

        // Generate a unique financial transaction reference.
        const reference =
            generateTransactionReference('transfer');

        // Create a pending transfer record.
        const transaction = await createTransaction(
            client,
            {
                reference,
                sourceAccountId: sourceId,
                destinationAccountId: destinationId,
                transactionType: 'transfer',
                amount: validatedAmount,
                currency: sourceAccount.currency,
                description: transactionDescription,
                idempotencyKey
            }
        );

        // Handle another request inserting the same
        // idempotency key concurrently.
        if (!transaction) {

            const duplicateTransaction =
                await findTransactionByIdempotencyKey(
                    client,
                    idempotencyKey
                );

            const verifiedTransaction =
                verifyExistingTransfer(
                    duplicateTransaction,
                    requestDetails
                );

            await client.query('COMMIT');

            return {
                replayed: true,
                transaction: verifiedTransaction
            };
        }

        // Deduct money from the source account.
        const updatedSourceAccount = await debitAccount(
            client,
            sourceId,
            userId,
            validatedAmount
        );

        // Reject the transfer if sufficient funds are unavailable.
        if (!updatedSourceAccount) {
            throw createServiceError(
                'Insufficient funds',
                409
            );
        }







        // Credit the recipient using the actual account owner's ID.
        // Obtain this ID from the locked database record,
        // never from customer-supplied request data.
        const updatedDestinationAccount = await creditAccount(
            client,
            destinationId,
            destinationAccount.user_id,
            validatedAmount
        );

        // Abort the entire transfer if the credit operation fails.
        if (!updatedDestinationAccount) {
            throw createServiceError(
                'Unable to credit destination account',
                500
            );
        }

        // Mark the transfer as successfully completed.
        const completedTransaction =
            await completeTransaction(
                client,
                transaction.id
            );

        // Ensure the transaction record was successfully updated.
        if (!completedTransaction) {
            throw createServiceError(
                'Unable to complete transfer',
                500
            );
        }

        // Create balanced accounting entries for the transfer.
        await recordFinancialTransaction(
            client,
            completedTransaction
        );

        // Notify the sender and recipient using verified ownership.
        // The notification service prevents same-owner duplication.
        await notifyFinancialTransaction(
            client,
            completedTransaction,
            {
                sourceUserId: sourceAccount.user_id,
                destinationUserId: destinationAccount.user_id
            }
        );

        // Commit balances, transaction, ledger and notifications together.
        await client.query('COMMIT');

        // Return the successful transfer information.
        return {
            replayed: false,
            transaction: completedTransaction,
            sourceAccount: updatedSourceAccount,
            // Only disclose the destination balance when the
            // authenticated sender also owns that account.
            destinationAccount:
                destinationAccount.user_id === userId.toLowerCase()
                    ? updatedDestinationAccount
                    : undefined
        };

    } catch (error) {

        // Reverse all uncommitted changes if any operation fails.
        try {

            await client.query('ROLLBACK');

        } catch (rollbackError) {

            // Mark the connection as unsafe for further use.
            connectionError = rollbackError;

            console.error(
                'Transfer rollback failed:',
                rollbackError.message
            );
        }

        // Handle PostgreSQL numeric overflow errors.
        if (error.code === '22003') {
            throw createServiceError(
                'Account balance limit exceeded',
                409
            );
        }

        // Return the original error to the controller.
        throw error;

    } finally {

        // Always release the PostgreSQL connection.
        // Discard the connection if rollback failed.
        client.release(connectionError);
    }
};

/**
 * Retrieves the financial transaction history of
 * an authenticated customer.
 *
 * @param {string} userId - The authenticated customer's UUID.
 * @returns {Promise<Object>} Customer transaction history.
 */
export const getTransactionHistory = async (userId) => {

    // Validate the customer's UUID before querying the database.
    if (!isValidUUID(userId)) {
        throw createServiceError('Invalid user ID', 400);
    }

    // Retrieve transactions associated with the customer's accounts.
    const transactions = await findTransactionsByUserId(userId);

    // Return a structured response containing the transaction
    // records and the number of records retrieved.
    return {
        count: transactions.length,
        transactions
    };
};


/**
 * Retrieves a specific financial transaction securely.
 *
 * @param {string} transactionId - Requested transaction UUID.
 * @param {string} userId - Authenticated customer's UUID.
 * @returns {Promise<Object>} Authorised transaction details.
 */
export const getTransactionDetails = async (
    transactionId,
    userId
) => {

    // Validate the transaction identifier.
    if (!isValidUUID(transactionId)) {
        throw createServiceError(
            'Invalid transaction ID',
            400
        );
    }

    // Validate the authenticated customer's identifier.
    if (!isValidUUID(userId)) {
        throw createServiceError(
            'Invalid user ID',
            400
        );
    }

    // Retrieve the transaction while enforcing
    // customer ownership at the database level.
    const transaction = await findTransactionById(
        transactionId,
        userId
    );

    // Reject nonexistent or unauthorised transactions
    // without revealing whether the transaction exists.
    if (!transaction) {
        throw createServiceError(
            'Transaction not found',
            404
        );
    }

    // Return the authorised transaction details.
    return transaction;
};


/**
 * FUNCTION: verifyActiveAdministrator
 *
 * PURPOSE:
 * Ensures that a privileged financial operation
 * is performed by an active administrator.
 *
 * @param {Object} client - Active PostgreSQL client.
 * @param {string} userId - Authenticated user's UUID.
 * @returns {Promise<Object>} Verified administrator.
 */
const verifyActiveAdministrator = async (client, userId) => {

    // Reject missing or invalid user identifiers.
    if (!isValidUUID(userId)) {
        throw createServiceError(
            'Authentication required',
            401
        );
    }

    // Verify current administrator privileges directly
    // against the database rather than trusting JWT claims.
    const result = await client.query(
        `
        SELECT id, role, is_active
        FROM public.users
        WHERE id = $1
          AND role = 'admin'
          AND is_active = TRUE

        -- Prevent concurrent changes to administrator
        -- privileges during the financial operation.
        FOR SHARE
        `,
        [userId]
    );

    // Reject customers, inactive administrators
    // and users who no longer exist.
    if (result.rowCount !== 1) {
        throw createServiceError(
            'Administrator privileges required',
            403
        );
    }

    // Return the verified administrator record.
    return result.rows[0];
};


/**
 * FUNCTION: validateReversalRequest
 *
 * PURPOSE:
 * Validates and normalises a financial reversal request
 * before any database operation takes place.
 *
 * @param {Object} reversalData - Reversal request details.
 * @returns {Object} Validated reversal request.
 */
const validateReversalRequest = (reversalData) => {

    // Extract the required request parameters.
    const {
        userId,
        transactionId,
        idempotencyKey,
        reason
    } = reversalData;

    // Validate the authenticated administrator identifier.
    if (!isValidUUID(userId)) {
        throw createServiceError(
            'Authentication required',
            401
        );
    }

    // Validate the original transaction identifier.
    if (!isValidUUID(transactionId)) {
        throw createServiceError(
            'Invalid original transaction ID',
            400
        );
    }

    // Require a valid idempotency key to prevent
    // duplicate financial compensation.
    if (!isValidUUID(idempotencyKey)) {
        throw createServiceError(
            'Invalid idempotency key',
            400
        );
    }

    // Require a meaningful reason for accountability.
    if (
        typeof reason !== 'string' ||
        reason.trim().length < 10 ||
        reason.trim().length > 255
    ) {
        throw createServiceError(
            'Reversal reason must contain 10 to 255 characters',
            400
        );
    }

    // Return consistent identifiers and a cleaned reason.
    return {
        userId: userId.toLowerCase(),
        transactionId: transactionId.toLowerCase(),
        idempotencyKey: idempotencyKey.toLowerCase(),
        reason: reason.trim()
    };
};


/**
 * FUNCTION: buildReversalDetails
 *
 * PURPOSE:
 * Validates the original financial transaction
 * and determines its compensating operation.
 *
 * @param {Object} original - Original database transaction.
 * @returns {Object} Compensating transaction details.
 */
const buildReversalDetails = (original) => {

    // Reject transactions that do not exist.
    if (!original) {
        throw createServiceError(
            'Original transaction not found',
            404
        );
    }

    // Only completed transactions can be reversed.
    if (original.status !== 'completed') {
        throw createServiceError(
            'Only completed transactions can be reversed',
            409
        );
    }

    // Prevent reversal of an existing reversal.
    if (original.reversal_of_transaction_id !== null) {
        throw createServiceError(
            'A reversal cannot itself be reversed',
            409
        );
    }

    // Define the opposite financial operation.
    const reversalTypes = {
        deposit: 'withdrawal',
        withdrawal: 'deposit',
        transfer: 'transfer'
    };

    // Reject unsupported transaction types.
    if (!Object.hasOwn(
        reversalTypes,
        original.transaction_type
    )) {
        throw createServiceError(
            'Unsupported transaction type',
            409
        );
    }

    // Derive the compensating operation entirely
    // from the original trusted database record.
    return {

        // Reverse the financial operation.
        transactionType:
            reversalTypes[original.transaction_type],

        // Reverse the original movement of funds.
        sourceAccountId:
            original.destination_account_id,

        destinationAccountId:
            original.source_account_id,

        // Preserve the exact original monetary amount.
        amount: original.amount,

        // Preserve the original transaction currency.
        currency: original.currency.trim(),

        // Link the reversal to the original transaction.
        reversalOfTransactionId: original.id
    };
};


/**
 * FUNCTION: verifyExistingReversal
 *
 * PURPOSE:
 * Ensures an existing idempotency key belongs
 * to the same authorised reversal request.
 *
 * @param {Object} transaction - Existing transaction.
 * @param {Object} request - Validated reversal request.
 * @returns {Object} Previously completed reversal.
 */
const verifyExistingReversal = async (
    client,
    transaction,
    request
) => {

    // Confirm that the existing transaction reverses
    // the same original transaction.
    const isSameRequest =
        transaction &&
        transaction.reversal_of_transaction_id ===
            request.transactionId;

    // Reject keys belonging to different operations.
    if (!isSameRequest) {
        throw createServiceError(
            'Idempotency key already used',
            409
        );
    }

    // Only completed reversals can be replayed.
    if (transaction.status !== 'completed') {
        throw createServiceError(
            'Reversal is not completed',
            409
        );
    }

    // Verify that the same administrator submitted
    // the original reversal with the same reason.
    const auditResult = await client.query(
        `
        SELECT id
        FROM public.audit_logs
        WHERE user_id = $1
          AND resource_id = $2
          AND action = 'TRANSACTION_REVERSAL'
          AND resource_type = 'transaction'
          AND status = 'success'
          AND details->>'reason' = $3
        `,
        [
            request.userId,
            transaction.id,
            request.reason
        ]
    );

    // Reject requests with different administrators
    // or different reversal reasons.
    if (auditResult.rowCount !== 1) {
        throw createServiceError(
            'Idempotency key already used',
            409
        );
    }

    // Return the completed reversal without
    // performing another financial adjustment.
    return transaction;
};


/**
 * FUNCTION: reverseTransaction
 *
 * PURPOSE:
 * Performs an authorised financial reversal using
 * a single atomic PostgreSQL database transaction.
 *
 * @param {Object} reversalData - Reversal request.
 * @returns {Promise<Object>} Financial reversal result.
 */
export const reverseTransaction = async (reversalData) => {

    // Validate the request before accessing the database.
    const request = validateReversalRequest(reversalData);

    // Obtain a dedicated PostgreSQL connection.
    const client = await pool.connect();

    // Track connection failures during rollback.
    let connectionError;

    try {

        // Start an atomic database transaction.
        await client.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );

        // Verify current administrator privileges.
        await verifyActiveAdministrator(
            client,
            request.userId
        );

        // Check whether this idempotency key was used before.
        const existing = await findTransactionByIdempotencyKey(
            client,
            request.idempotencyKey
        );

        // Return a previously completed reversal safely.
        if (existing) {

            const transaction = await verifyExistingReversal(
                client,
                existing,
                request
            );

            await client.query('COMMIT');

            return {
                transaction,
                replayed: true
            };
        }

        // Retrieve the original financial transaction.
        const original = await findOriginalTransaction(
            client,
            request.transactionId
        );

        // Determine the compensating financial operation.
        const details = buildReversalDetails(original);

        // Lock affected accounts in consistent UUID order.
        // A null account identifier is permitted for
        // deposits and withdrawals.
        const accounts = await lockTransferAccounts(
            client,
            details.sourceAccountId,
            details.destinationAccountId
        );

        // Identify the account from which funds are deducted.
        const sourceAccount = accounts.find(
            account => account.id === details.sourceAccountId
        );

        // Identify the account receiving funds.
        const destinationAccount = accounts.find(
            account => account.id === details.destinationAccountId
        );

        // Ensure the source account exists and is active.
        if (
            details.sourceAccountId &&
            (!sourceAccount || !sourceAccount.is_active)
        ) {
            throw createServiceError(
                'Active reversal source account not found',
                409
            );
        }

        // Ensure the destination account exists and is active.
        if (
            details.destinationAccountId &&
            (!destinationAccount || !destinationAccount.is_active)
        ) {
            throw createServiceError(
                'Active reversal destination account not found',
                409
            );
        }

        // Recheck idempotency after acquiring account locks.
        // Another request may have completed while we waited.
        const concurrent = await findTransactionByIdempotencyKey(
            client,
            request.idempotencyKey
        );

        if (concurrent) {

            const transaction = await verifyExistingReversal(
                client,
                concurrent,
                request
            );

            await client.query('COMMIT');

            return {
                transaction,
                replayed: true
            };
        }

        // Prevent multiple reversals of the same original.
        const previousReversal = await client.query(
            `
            SELECT id
            FROM public.transactions
            WHERE reversal_of_transaction_id = $1
              AND status IN ('pending', 'completed')
            `,
            [original.id]
        );

        if (previousReversal.rowCount > 0) {
            throw createServiceError(
                'Transaction has already been reversed',
                409
            );
        }

        // Create a pending compensating transaction.
        const pending = await createTransaction(client, {
            ...details,
            reference: generateTransactionReference('reversal'),
            description: 'Reversal of ' + original.reference,
            idempotencyKey: request.idempotencyKey
        });

        // Handle concurrent idempotency key conflicts.
        if (!pending) {

            const conflict = await findTransactionByIdempotencyKey(
                client,
                request.idempotencyKey
            );

            const transaction = await verifyExistingReversal(
                client,
                conflict,
                request
            );

            await client.query('COMMIT');

            return {
                transaction,
                replayed: true
            };
        }

        // Deduct funds when the reversal has a source account.
        if (sourceAccount) {

            const debited = await debitAccount(
                client,
                sourceAccount.id,
                sourceAccount.user_id,
                details.amount
            );

            // Prevent the reversal from creating an overdraft.
            if (!debited) {
                throw createServiceError(
                    'Insufficient funds for reversal',
                    409
                );
            }
        }

        // Credit funds when the reversal has a destination account.
        if (destinationAccount) {

            const credited = await creditAccount(
                client,
                destinationAccount.id,
                destinationAccount.user_id,
                details.amount
            );

            // Abort if the destination cannot be credited.
            if (!credited) {
                throw createServiceError(
                    'Unable to credit reversal account',
                    409
                );
            }
        }

        // Mark the compensating transaction as completed.
        const completed = await completeTransaction(
            client,
            pending.id
        );

        // Ensure the transaction was completed successfully.
        if (!completed) {
            throw createServiceError(
                'Unable to complete reversal',
                500
            );
        }

        // Create the balanced double-entry ledger records.
        await recordFinancialTransaction(
            client,
            completed
        );

        // Record administrator accountability within
        // the same atomic financial transaction.
        await client.query(
            `
            INSERT INTO public.audit_logs (
                user_id,
                action,
                resource_type,
                resource_id,
                details,
                status
            )
            VALUES (
                $1,
                'TRANSACTION_REVERSAL',
                'transaction',
                $2,
                $3::JSONB,
                'success'
            )
            `,
            [
                request.userId,
                completed.id,
                JSON.stringify({
                    original_transaction_id: original.id,
                    original_reference: original.reference,
                    reversal_reference: completed.reference,
                    amount: details.amount,
                    currency: details.currency,
                    reason: request.reason
                })
            ]
        );

        // Notify the customers affected by the reversal.
        // Optional chaining handles transactions with only one account.
        await notifyFinancialTransaction(
            client,
            completed,
            {
                sourceUserId: sourceAccount?.user_id,
                destinationUserId: destinationAccount?.user_id
            }
        );

        // Commit financial, audit and notification records together.
        await client.query('COMMIT');

        // Return the newly completed reversal.
        return {
            transaction: completed,
            replayed: false
        };

    } catch (error) {

        // Undo all changes if any operation fails.
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {

            // Mark the connection as unsafe for reuse.
            connectionError = rollbackError;
        }

        // Translate duplicate reversal constraint violations
        // into an appropriate HTTP conflict error.
        if (
            error.code === '23505' &&
            error.constraint === 'idx_unique_transaction_reversal'
        ) {
            throw createServiceError(
                'Transaction has already been reversed',
                409
            );
        }

        // Handle monetary numeric overflow.
        if (error.code === '22003') {
            throw createServiceError(
                'Account balance limit exceeded',
                409
            );
        }

        // Pass other errors to the controller.
        throw error;

    } finally {

        // Release the connection or discard it if unsafe.
        client.release(connectionError);
    }
};
