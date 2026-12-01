
/**
 * FILE: account.routes.js
 *
 * PROJECT: FinTrans
 * ARCHITECTURE: Modular Monolithic
 * LAYER: Routing Layer
 *
 * PURPOSE:
 * Defines all API endpoints related to
 * customer bank account management.
 *
 * SECURITY:
 * All account endpoints require a valid JWT
 * authentication token.
 */


// Import Express to create a modular router.
import express from 'express';


// Import account controller functions.
// These functions handle incoming HTTP requests
// and return appropriate HTTP responses.
import {
    createBankAccount,
    getAllBankAccounts,
    getBankAccount,
    getBankAccountBalance
} from '../controllers/account.controller.js';


// Import authentication middleware.
// This verifies the customer's JWT token
// before allowing access to protected endpoints.
import {
    authenticate
} from '../middleware/auth.middleware.js';


// Create an Express router instance.
// This allows account routes to be organised
// separately from the main application.
const router = express.Router();


/**
 * AUTHENTICATION MIDDLEWARE
 *
 * Apply authentication to every account route
 * defined below this middleware.
 *
 * Requests without a valid JWT token will
 * receive an HTTP 401 response.
 */
router.use(authenticate);


/**
 * ROUTE: POST /api/accounts
 *
 * PURPOSE:
 * Creates a new bank account for the
 * authenticated customer.
 *
 * REQUEST BODY:
 * {
 *     "account_type": "current"
 * }
 *
 * SUCCESS RESPONSE: HTTP 201 Created.
 */
router.post('/', createBankAccount);


/**
 * ROUTE: GET /api/accounts
 *
 * PURPOSE:
 * Retrieves all bank accounts belonging
 * to the authenticated customer.
 *
 * SUCCESS RESPONSE: HTTP 200 OK.
 */
router.get('/', getAllBankAccounts);


/**
 * ROUTE: GET /api/accounts/:id/balance
 *
 * PURPOSE:
 * Retrieves the balance of a specific
 * account owned by the authenticated customer.
 *
 * URL PARAMETER:
 * id - Unique bank account UUID.
 *
 * SUCCESS RESPONSE: HTTP 200 OK.
 */
router.get('/:id/balance', getBankAccountBalance);


/**
 * ROUTE: GET /api/accounts/:id
 *
 * PURPOSE:
 * Retrieves detailed information about
 * a specific customer bank account.
 *
 * URL PARAMETER:
 * id - Unique bank account UUID.
 *
 * SUCCESS RESPONSE: HTTP 200 OK.
 */
router.get('/:id', getBankAccount);


// Export the router so that it can be
// registered in the main Express application.
export default router;
