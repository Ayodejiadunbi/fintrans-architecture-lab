
/**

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


// Import reusable database operations.
// Import database operations required for financial transactions.
// Import database operations required for financial transactions.
// Import database operations for financial transactions.
import {
    lockAccount,
    findTransactionByIdempotencyKey,
    createTransaction,
    creditAccount,
    completeTransaction,
    debitAccount,
    lockTransferAccounts,
    findTransactionsByUserId,
    findTransactionById
} from '../models/transaction.model.js';

// Import the accounting service responsible for creating
// balanced journals and double-entry ledger postings.
import {
    recordFinancialTransaction
} from './ledger.service.js';

// Import the transaction reference generator.
import {
    generateTransactionReference
} from '../utils/transactionReference.js';


// Import the monetary validation utility.
import {
    validateAmount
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
        transaction.transaction_type === 'deposit' &&
        transaction.destination_account_id === request.accountId &&
        transaction.source_account_id === null &&
        transaction.amount === request.amount &&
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


    // Validate and standardise the monetary amount.
    // Example: "1000" becomes "1000.00".
    const validatedAmount = validateAmount(amount);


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


        // FinTrans currently supports simulated GBP.
        if (account.currency !== 'GBP') {

            throw createServiceError(
                'Unsupported account currency',
                400
            );
        }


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

        // Commit account balances, transaction records,
        // accounting journals and ledger postings atomically.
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
        // exceeds the NUMERIC(18,2) limit.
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

};/**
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
        transaction.transaction_type === 'withdrawal' &&
        transaction.source_account_id === request.accountId &&
        transaction.destination_account_id === null &&
        transaction.amount === request.amount &&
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

    // Validate and normalise the monetary amount.
    const validatedAmount = validateAmount(amount);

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

        // Ensure the account uses the supported currency.
        if (account.currency !== 'GBP') {
            throw createServiceError(
                'Unsupported account currency',
                400
            );
        }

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

        /**
 * TEMPORARY FAULT INJECTION TEST
 *
 * Simulates a system failure after debiting
 * the source account but before crediting
 * the destination account.
 *
 * Remove this code after completing the test.
 */
// if (
//     process.env.NODE_ENV === 'development' &&

// ) {

//     // Confirm that the debit occurred inside
//     // the uncommitted database transaction.
//     console.log(
//         'Rollback test - uncommitted source balance:',
//         updatedSourceAccount.balance
//     );

//     // Deliberately interrupt the transfer operation.
//     throw new Error(
//         'Simulated failure after source account debit'
//     );
// }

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

        // Commit account balances, transaction records,
        // accounting journals and ledger postings atomically.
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
        transaction.transaction_type === 'transfer' &&
        transaction.source_account_id === request.sourceAccountId &&
        transaction.destination_account_id === request.destinationAccountId &&
        transaction.amount === request.amount &&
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
 * Transfers money between two accounts belonging
 * to the authenticated customer.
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

    // Validate and format the monetary amount.
    const validatedAmount = validateAmount(amount);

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

        // Verify that both accounts exist, are active
        // and belong to the authenticated customer.
        if (
            !sourceAccount ||
            !destinationAccount ||
            !sourceAccount.is_active ||
            !destinationAccount.is_active ||
            sourceAccount.user_id !== userId.toLowerCase() ||
            destinationAccount.user_id !== userId.toLowerCase()
        ) {
            throw createServiceError(
                'Active account not found',
                404
            );
        }

        // Prevent transfers between incompatible currencies.
        // Currency conversion is not supported at this stage.
        if (
            sourceAccount.currency !== destinationAccount.currency ||
            sourceAccount.currency !== 'GBP'
        ) {
            throw createServiceError(
                'Unsupported or incompatible account currency',
                400
            );
        }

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







        // Add the same amount to the destination account.
        const updatedDestinationAccount = await creditAccount(
            client,
            destinationId,
            userId,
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

        // Commit account balances, transaction records,
        // accounting journals and ledger postings atomically.
        await client.query('COMMIT');

        // Return the successful transfer information.
        return {
            replayed: false,
            transaction: completedTransaction,
            sourceAccount: updatedSourceAccount,
            destinationAccount: updatedDestinationAccount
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