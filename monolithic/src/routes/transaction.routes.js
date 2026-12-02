/**
 * FinTrans Transaction Routes
 *
 * Defines the REST API endpoints for financial operations
 * and transaction history retrieval.
 */

// Import Express to create a modular router.
import express from 'express';

// Import controllers responsible for financial operations.
import {
    deposit,
    withdraw,
    transfer,
    getTransactions,
    getTransaction
} from '../controllers/transaction.controller.js';

// Import middleware responsible for JWT authentication.
import { authenticate } from '../middleware/auth.middleware.js';

// Create an Express router for transaction endpoints.
const router = express.Router();

// Protect every transaction endpoint.
// Only authenticated customers can access these routes.
router.use(authenticate);

// POST: Deposit money into a customer's account.
router.post('/deposit', deposit);

// POST: Withdraw money from a customer's account.
router.post('/withdrawal', withdraw);

// POST: Transfer money between customer accounts.
router.post('/transfer', transfer);

// GET: Retrieve the authenticated customer's transaction history.
router.get('/', getTransactions);

// GET: Retrieve a specific transaction using its unique ID.
router.get('/:id', getTransaction);

// Export the router for registration in app.js.
export default router;