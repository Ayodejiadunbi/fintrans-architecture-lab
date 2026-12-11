
/**
 

 * PURPOSE:
 * Handles incoming financial transaction requests
 * and returns appropriate HTTP responses.
 */


// Import the deposit business logic from
// the transaction service layer.


// Import financial transaction services.
import {
    depositMoney,
    withdrawMoney,
    transferMoney,
    getTransactionHistory,
    getTransactionDetails,

    // Import the authorised financial reversal service.
    reverseTransaction
} from '../services/transaction.service.js';

/**
 * FUNCTION: handleTransactionError
 *
 * PURPOSE:
 * Converts transaction errors into appropriate
 * HTTP responses without exposing sensitive
 * internal database information.
 *
 * @param {object} res - Express response object.
 * @param {Error} error - Transaction error.
 * @returns {object} HTTP response.
 */
const handleTransactionError = (res, error) => {

    if (error.code === 'AF001') return res.status(409).json({ message: 'Outgoing funds restricted' });

    // Define the expected client error codes.
    const allowedStatusCodes = [
        400,
        401,
        403,
        404,
        409,
        503
    ];


    // Return known application errors
    // using their assigned HTTP status codes.
    if (allowedStatusCodes.includes(error.statusCode)) {

        return res.status(error.statusCode).json({
            message: error.message
        });
    }


    // Log unexpected errors on the server.
    // Internal database errors must not be
    // exposed directly to customers.
    console.error(
        'Transaction operation error:',
        { code: error.code }
    );


    // Return a generic server error response.
    return res.status(500).json({
        message: 'Internal server error'
    });
};


/**
 * FUNCTION: deposit
 *
 * PURPOSE:
 * Receives a customer's deposit request
 * and passes it to the transaction service.
 *
 * ENDPOINT:
 * POST /api/transactions/deposit
 *
 * @param {object} req - Express request object.
 * @param {object} res - Express response object.
 * @returns {object} HTTP response.
 */
export const deposit = async (req, res) => {

    try {

        // Retrieve the authenticated customer's
        // UUID from the verified JWT token.
        //
        // Never trust a customer ID supplied
        // directly in the request body.
        const userId = req.user?.sub;


        // Reject requests without an
        // authenticated customer identity.
        if (!userId) {

            return res.status(401).json({
                message: 'Authentication required'
            });
        }


        // Extract the deposit information
        // from the incoming JSON request body.
        const {
            account_id,
            amount,
            description
        } = req.body ?? {};


        // Retrieve the unique idempotency key
        // from the HTTP request header.
        const idempotencyKey =
            req.get('Idempotency-Key');


        // Verify that the required account
        // identifier has been supplied.
        if (!account_id) {

            return res.status(400).json({
                message: 'Account ID is required'
            });
        }


        // Verify that a monetary amount
        // has been supplied.
        if (amount === undefined || amount === null) {

            return res.status(400).json({
                message: 'Deposit amount is required'
            });
        }


        // Require an idempotency key for every
        // financial deposit request.
        if (!idempotencyKey) {

            return res.status(400).json({
                message: 'Idempotency key is required'
            });
        }


        // Pass the validated request information
        // to the transaction service.
        //
        // The service performs ownership checks,
        // amount validation, duplicate prevention
        // and atomic database operations.
        const result = await depositMoney({
            userId,
            accountId: account_id,
            amount,
            description,
            idempotencyKey
        });


        // Return HTTP 200 for a legitimate retry
        // of a previously completed deposit.
        //
        // No additional funds are credited.
        if (result.replayed) {

            return res.status(200).json({
                message: 'Deposit already processed',
                replayed: true,
                transaction: result.transaction
            });
        }


        // Return HTTP 201 when a new financial
        // transaction has been created successfully.
        return res.status(201).json({
            message: 'Deposit completed successfully',
            replayed: false,
            transaction: result.transaction,
            account: result.account
        });


    } catch (error) {

        // Delegate error handling to the
        // reusable transaction error function.
        return handleTransactionError(res, error);
    }
};
/**
 * FUNCTION: withdraw
 *
 * PURPOSE:
 * Receives customer withdrawal requests and
 * passes them to the transaction service.
 *
 * ENDPOINT:
 * POST /api/transactions/withdrawal
 *
 * @param {object} req - Express request object.
 * @param {object} res - Express response object.
 * @returns {object} HTTP response.
 */
export const withdraw = async (req, res) => {

    try {

        // Retrieve the authenticated customer's ID
        // from the verified JWT token.
        const userId = req.user?.sub;


        // Reject unauthenticated requests.
        if (!userId) {

            return res.status(401).json({
                message: 'Authentication required'
            });
        }


        // Extract withdrawal details from the
        // incoming JSON request body.
        const {
            account_id,
            amount,
            description
        } = req.body ?? {};


        // Retrieve the unique idempotency key
        // to prevent duplicate withdrawals.
        const idempotencyKey =
            req.get('Idempotency-Key');


        // Ensure the account ID is provided.
        if (!account_id) {

            return res.status(400).json({
                message: 'Account ID is required'
            });
        }


        // Ensure the withdrawal amount is provided.
        if (amount === undefined || amount === null) {

            return res.status(400).json({
                message: 'Withdrawal amount is required'
            });
        }


        // Require an idempotency key for every withdrawal.
        if (!idempotencyKey) {

            return res.status(400).json({
                message: 'Idempotency key is required'
            });
        }


        // Pass the withdrawal details to the service.
        // The service validates ownership, available funds,
        // idempotency and database transaction consistency.
        const result = await withdrawMoney({
            userId,
            accountId: account_id,
            amount,
            description,
            idempotencyKey
        });


        // Return the original transaction if the
        // withdrawal has already been processed.
        if (result.replayed) {

            return res.status(200).json({
                message: 'Withdrawal already processed',
                replayed: true,
                transaction: result.transaction
            });
        }


        // Return the completed withdrawal transaction
        // and the customer's updated account balance.
        return res.status(201).json({
            message: 'Withdrawal completed successfully',
            replayed: false,
            transaction: result.transaction,
            account: result.account
        });


    } catch (error) {

        // Reuse the existing error handler to return
        // appropriate and secure HTTP error responses.
        return handleTransactionError(res, error);
    }
};

/**
 * Handles incoming money transfer requests.
 *
 * Extracts customer information, validates required
 * request fields and calls the transfer service.
 *
 * @param {Object} req - Express HTTP request object.
 * @param {Object} res - Express HTTP response object.
 * @returns {Promise<Object>} HTTP response containing
 * the transfer result or an appropriate error message.
 */
export const transfer = async (req, res) => {

    try {

        // Retrieve the authenticated customer's ID
        // from the verified JWT payload.
        const userId = req.user?.sub;

        // Reject requests without an authenticated customer.
        if (!userId) {
            return res.status(401).json({
                message: 'Authentication required'
            });
        }

        // Extract transfer information from the request body.
        const {
            source_account_id,
            destination_account_id,
            amount,
            description
        } = req.body ?? {};

        // Retrieve the idempotency key from the HTTP header.
        // This prevents duplicate financial transactions.
        const idempotencyKey = req.get('Idempotency-Key');

        // Ensure the source account ID has been supplied.
        if (!source_account_id) {
            return res.status(400).json({
                message: 'Source account ID is required'
            });
        }

        // Ensure the destination account ID has been supplied.
        if (!destination_account_id) {
            return res.status(400).json({
                message: 'Destination account ID is required'
            });
        }

        // Ensure the customer has provided a transfer amount.
        if (amount === undefined || amount === null) {
            return res.status(400).json({
                message: 'Transfer amount is required'
            });
        }

        // Require an idempotency key for every transfer.
        if (!idempotencyKey) {
            return res.status(400).json({
                message: 'Idempotency key is required'
            });
        }

        // Pass the validated request information
        // to the transfer service for processing.
        const result = await transferMoney({
            userId,
            sourceAccountId: source_account_id,
            destinationAccountId: destination_account_id,
            amount,
            description,
            idempotencyKey
        });

        // Return the original transaction if this request
        // has already been processed successfully.
        if (result.replayed) {
            return res.status(200).json({
                message: 'Transfer already processed',
                replayed: true,
                transaction: result.transaction
            });
        }

        // Return HTTP 201 when a new transfer is completed.
        return res.status(201).json({
            message: 'Transfer completed successfully',
            replayed: false,
            transaction: result.transaction,
            sourceAccount: result.sourceAccount,
            destinationAccount: result.destinationAccount
        });

    } catch (error) {

        // Use our existing transaction error handler
        // to return the appropriate HTTP status code.
        return handleTransactionError(res, error);
    }
};


/**
 * Handles HTTP requests for customer transaction history.
 *
 * @param {Object} req - Express HTTP request object.
 * @param {Object} res - Express HTTP response object.
 * @returns {Object} JSON response containing transaction records.
 */
export const getTransactions = async (req, res) => {

    try {

        // Extract the authenticated customer's UUID
        // from the verified JWT payload.
        const userId = req.user.sub;

        // Retrieve the customer's financial transactions
        // through the transaction service layer.
        const result = await getTransactionHistory(userId);

        // Return the transaction records with HTTP 200,
        // indicating that the request was successful.
        return res.status(200).json({
            message: 'Transactions retrieved successfully',
            count: result.count,
            transactions: result.transactions
        });

    } catch (error) {

        // Pass unexpected or controlled errors to our
        // existing transaction error handler.
        return handleTransactionError(res, error);
    }
};

/**
 * Retrieves the details of a specific financial transaction.
 *
 * @param {Object} req - Express HTTP request object.
 * @param {Object} res - Express HTTP response object.
 * @returns {Object} JSON response containing transaction details.
 */
export const getTransaction = async (req, res) => {

    try {

        // Extract the transaction ID from the URL parameter.
        const transactionId = req.params.id;

        // Extract the authenticated customer's ID
        // from the verified JWT payload.
        const userId = req.user.sub;

        // Retrieve the transaction while enforcing
        // customer ownership through the service layer.
        const transaction = await getTransactionDetails(
            transactionId,
            userId
        );

        // Return the authorised transaction details.
        return res.status(200).json({
            message: 'Transaction retrieved successfully',
            transaction
        });

    } catch (error) {

        // Handle validation, authorisation and database errors.
        return handleTransactionError(res, error);
    }
};


/**
 * FUNCTION: reverse
 *
 * PURPOSE:
 * Handles authenticated administrator requests
 * to reverse completed financial transactions.
 *
 * ENDPOINT:
 * POST /api/transactions/:transactionId/reverse
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 * @returns {Object} HTTP response.
 */
export const reverse = async (req, res) => {

    try {

        // Retrieve the authenticated identity from
        // the verified JWT, never from the request body.
        const userId = req.user?.sub;

        // Reject requests without authentication.
        if (!userId) {
            return res.status(401).json({
                message: 'Authentication required'
            });
        }

        // Retrieve the original transaction UUID
        // from the URL parameters.
        const transactionId = req.params.transactionId;

        // Retrieve the unique idempotency key.
        const idempotencyKey = req.get('Idempotency-Key');

        // Extract the administrator's reversal reason.
        const { reason } = req.body ?? {};

        // Execute the atomic reversal service.
        // The service independently verifies current
        // administrator privileges in PostgreSQL.
        const result = await reverseTransaction({
            userId,
            transactionId,
            idempotencyKey,
            reason
        });

        // Return 200 for a successful replay or
        // 201 for a newly created reversal.
        return res.status(result.replayed ? 200 : 201).json({
            message: result.replayed
                ? 'Transaction reversal already completed'
                : 'Transaction reversed successfully',

            transaction: result.transaction,
            replayed: result.replayed
        });

    } catch (error) {

        // Reuse the existing secure error handler.
        return handleTransactionError(res, error);
    }
};
