/**
 * FILE: notification.routes.js
 *
 * PURPOSE:
 * Define secure REST API endpoints for customer
 * notification retrieval and read status management.
 */

// Import Express to create a modular router.
import express from 'express';

// Import notification controller functions.
import {
    listNotifications,
    unreadCount,
    markAsRead
} from '../controllers/notification.controller.js';

// Import middleware responsible for JWT authentication.
import { authenticate } from '../middleware/auth.middleware.js';

// Create a dedicated notification router.
const router = express.Router();

// Protect every notification endpoint.
// Only authenticated customers can access these routes.
router.use(authenticate);

// GET: Retrieve customer notifications.
// Supports the optional unread query parameter.
router.get('/', listNotifications);

// GET: Retrieve the total unread notification count.
router.get('/unread-count', unreadCount);

// PATCH: Mark a customer's notification as read.
router.patch('/:notificationId/read', markAsRead);

// Export the router for registration in app.js.
export default router;
