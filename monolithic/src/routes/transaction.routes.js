/**
 * Transaction Routes
 *
 * Defines the API endpoints for deposits,
 * withdrawals and money transfers.
 */

// Import Express to create a dedicated transaction router.
import express from 'express';

// Import controllers responsible for financial operations.
import {
    deposit,
    withdraw,
    transfer
} from '../controllers/transaction.controller.js';

// Import middleware that verifies customer authentication.
import {
    authenticate
} from '../middleware/auth.middleware.js';

// Create an Express router for transaction endpoints.
const router = express.Router();

// Protect all transaction routes using JWT authentication.
// Customers must be authenticated before performing transactions.
router.use(authenticate);

/**
 * POST /api/transactions/deposit
 *
 * Deposits money into a customer's account.
 */
router.post('/deposit', deposit);

/**
 * POST /api/transactions/withdrawal
 *
 * Withdraws money from a customer's account.
 */
router.post('/withdrawal', withdraw);

/**
 * POST /api/transactions/transfer
 *
 * Transfers money between two accounts belonging
 * to the authenticated customer.
 */
router.post('/transfer', transfer);

// Export the router for integration with app.js.
export default router;