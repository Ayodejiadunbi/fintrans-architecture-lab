
/**
 * FILE: account.controller.js
 *
 * PROJECT: FinTrans
 * ARCHITECTURE: Modular Monolithic
 * LAYER: Controller Layer
 *
 * PURPOSE:
 * Handles HTTP requests and responses related
 * to customer bank account management.
 *
 * RESPONSIBILITIES:
 * 1. Create new bank accounts.
 * 2. Retrieve all customer accounts.
 * 3. Retrieve a specific account.
 * 4. Retrieve account balances.
 * 5. Validate incoming requests.
 * 6. Handle application errors.
 */


// Import banking business logic from the service layer.
import {
    openAccount,
    getCustomerAccounts,
    getCustomerAccount,
    getCustomerAccountBalance
} from '../services/account.service.js';


/**
 * FUNCTION: isValidUUID
 *
 * PURPOSE:
 * Checks whether an account ID follows the
 * standard UUID format used by PostgreSQL.
 *
 * @param {string} id - Account identifier.
 * @returns {boolean} True if the format is valid.
 */
const isValidUUID = (id) => {

    // Define the expected UUID format using
    // a regular expression.
    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Check that the identifier is a string
    // and matches the UUID format.
    return typeof id === 'string' &&
        uuidPattern.test(id);
};


/**
 * FUNCTION: handleAccountError
 *
 * PURPOSE:
 * Converts service and database errors into
 * appropriate HTTP responses.
 *
 * @param {Object} res - Express response object.
 * @param {Error} error - Application error.
 * @returns {Object} HTTP JSON response.
 */
const handleAccountError = (res, error) => {
    if (error.code === 'RA001') {
        return res.status(403).json({ message: 'Account opening requires completed security setup and regulatory approval' });
    }

    // Define application errors that can safely
    // be communicated to the customer.
    const allowedStatusCodes = [400, 404, 503];

    // Return known application errors using
    // their assigned HTTP status codes.
    if (allowedStatusCodes.includes(error.statusCode)) {

        return res.status(error.statusCode).json({
            message: error.message
        });
    }

    // Record unexpected errors on the server.
    // Do not expose database errors to customers.
    console.error('Account operation error:', { code: error.code });

    // Return a generic server error response.
    return res.status(500).json({
        message: 'Internal server error'
    });
};


/**
 * FUNCTION: createBankAccount
 *
 * PURPOSE:
 * Creates a new bank account for an
 * authenticated customer.
 *
 * ENDPOINT: POST /api/accounts
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const createBankAccount = async (req, res) => {

    try {

        // Retrieve the customer ID from the verified
        // JWT token attached by authentication middleware.
        const userId = req.user.sub;

        // Extract the requested account type and currency
        // from the incoming JSON request body.
        // Default to GBP only when currency is omitted.
        const {
            account_type,
            currency = 'GBP'
        } = req.body ?? {};

        // Ensure that an account type was provided
        // and that it is a string.
        if (
            typeof account_type !== 'string' ||
            !account_type.trim()
        ) {

            return res.status(400).json({
                message: 'Account type is required'
            });
        }

        // Normalise the account type to lowercase
        // and remove unnecessary spaces.
        const accountType =
            account_type.trim().toLowerCase();

        // Call the service layer to validate the account
        // type and currency, generate an account number,
        // and atomically create the account and its ledger.
        const account = await openAccount(
            userId,
            accountType,
            currency
        );

        // Return HTTP 201 to indicate that
        // a new resource was successfully created.
        return res.status(201).json({
            message: 'Bank account created successfully',
            account
        });

    } catch (error) {

        // Forward errors to the reusable error handler.
        return handleAccountError(res, error);
    }
};


/**
 * FUNCTION: getAllBankAccounts
 *
 * PURPOSE:
 * Retrieves all bank accounts belonging
 * to the authenticated customer.
 *
 * ENDPOINT: GET /api/accounts
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const getAllBankAccounts = async (req, res) => {

    try {

        // Retrieve the authenticated customer's UUID.
        const userId = req.user.sub;

        // Request all accounts belonging to this customer.
        const accounts = await getCustomerAccounts(userId);

        // Return the account list and the total
        // number of accounts found.
        return res.status(200).json({
            message: 'Accounts retrieved successfully',
            count: accounts.length,
            accounts
        });

    } catch (error) {

        // Handle unexpected application errors.
        return handleAccountError(res, error);
    }
};


/**
 * FUNCTION: getBankAccount
 *
 * PURPOSE:
 * Retrieves a specific bank account owned
 * by the authenticated customer.
 *
 * ENDPOINT: GET /api/accounts/:id
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const getBankAccount = async (req, res) => {

    try {

        // Extract the account UUID from the URL.
        const accountId = req.params.id;

        // Retrieve the authenticated customer's UUID.
        const userId = req.user.sub;

        // Validate the account UUID before sending
        // it to PostgreSQL.
        if (!isValidUUID(accountId)) {

            return res.status(400).json({
                message: 'Invalid account ID'
            });
        }

        // Retrieve the account through the service.
        // Account ownership is enforced by the model.
        const account = await getCustomerAccount(
            accountId,
            userId
        );

        // Return the requested account information.
        return res.status(200).json({
            message: 'Account retrieved successfully',
            account
        });

    } catch (error) {

        // Handle account-not-found and server errors.
        return handleAccountError(res, error);
    }
};


/**
 * FUNCTION: getBankAccountBalance
 *
 * PURPOSE:
 * Retrieves the balance of a specific account
 * belonging to the authenticated customer.
 *
 * ENDPOINT: GET /api/accounts/:id/balance
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const getBankAccountBalance = async (req, res) => {

    try {

        // Extract the account UUID from the URL.
        const accountId = req.params.id;

        // Retrieve the authenticated customer's UUID.
        const userId = req.user.sub;

        // Reject incorrectly formatted account IDs.
        if (!isValidUUID(accountId)) {

            return res.status(400).json({
                message: 'Invalid account ID'
            });
        }

        // Retrieve the account balance through
        // the business logic layer.
        const balance = await getCustomerAccountBalance(
            accountId,
            userId
        );

        // Return the balance without converting
        // monetary values into floating-point numbers.
        return res.status(200).json({
            message: 'Account balance retrieved successfully',
            account: balance
        });

    } catch (error) {

        // Handle errors using the reusable error handler.
        return handleAccountError(res, error);
    }
};
