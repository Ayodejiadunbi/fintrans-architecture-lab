/**
 * FinTrans Notification Service
 *
 * Purpose:
 * Generate customer notifications for completed
 * financial transactions.
 */

// Import the database notification creation function.
import {
    createNotification,
    findNotificationsByUserId,
    countUnreadNotifications,
    markNotificationAsRead
} from '../models/notification.model.js';

// Import the database pool for customer notification enquiries.
import pool from '../config/database.js';


/**
 * Generate notifications for a completed financial transaction.
 *
 * @param {Object} client - Active database connection.
 * @param {Object} transaction - Completed financial transaction.
 * @param {Object} recipients - Source and destination account owners.
 * @returns {Promise<void>}
 */
export const notifyFinancialTransaction = async (
    client,
    transaction,
    recipients
) => {

    // Extract the account owners from trusted service data.
    const {
        sourceUserId = null,
        destinationUserId = null
    } = recipients;

    // Reject notifications for incomplete transactions.
    if (transaction.status !== 'completed') {
        throw new Error(
            'Cannot notify an incomplete transaction'
        );
    }

    // Reject transactions without an identified recipient.
    if (!sourceUserId && !destinationUserId) {
        throw new Error(
            'Financial notification recipient is required'
        );
    }

    // Preserve the original monetary precision.
    const amount =
        `${transaction.currency} ${transaction.amount}`;

    // Identify whether this is a compensating transaction.
    const isReversal =
        Boolean(transaction.reversal_of_transaction_id);

    /**
     * Create a notification linked to this transaction.
     *
     * @param {string} userId - Notification recipient.
     * @param {string} title - Notification heading.
     * @param {string} message - Notification content.
     */
    const notify = async (userId, title, message) => {

        // Reuse the financial transaction connection.
        await createNotification(client, {
            userId,
            transactionId: transaction.id,
            title,
            message,
            notificationType: 'transaction'
        });
    };

    // Handle transfers between accounts owned by one customer.
    // Create only one notification to prevent duplication.
    if (
        sourceUserId &&
        sourceUserId === destinationUserId
    ) {
        await notify(
            sourceUserId,
            isReversal
                ? 'Transfer reversal completed'
                : 'Internal transfer completed',
            `${amount} was transferred between your accounts.`
        );

        return;
    }

    // Notify the customer whose account was debited.
    if (sourceUserId) {
        await notify(
            sourceUserId,
            isReversal
                ? 'Transaction reversal completed'
                : 'Money debited',
            `${amount} was debited from your account.`
        );
    }

    // Notify the customer whose account was credited.
    if (destinationUserId) {
        await notify(
            destinationUserId,
            isReversal
                ? 'Transaction reversal completed'
                : 'Money credited',
            `${amount} was credited to your account.`
        );
    }
};


// Validate UUID identifiers before executing database queries.
const notificationUuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * Create a notification service error with an HTTP status code.
 *
 * @param {string} message - Error description.
 * @param {number} statusCode - HTTP status code.
 * @returns {Error} Configured error.
 */
const createNotificationError = (message, statusCode) => {

    // Create a standard JavaScript error.
    const error = new Error(message);

    // Attach the appropriate HTTP status code.
    error.statusCode = statusCode;

    return error;
};


/**
 * Validate the authenticated customer's identity.
 *
 * @param {string} userId - Authenticated customer ID.
 */
const validateNotificationUser = (userId) => {

    // Reject missing or invalid authenticated identifiers.
    if (
        typeof userId !== 'string' ||
        !notificationUuidPattern.test(userId)
    ) {
        throw createNotificationError(
            'Authentication required',
            401
        );
    }
};


/**
 * Retrieve notifications belonging to a customer.
 *
 * @param {string} userId - Authenticated customer ID.
 * @param {boolean} unreadOnly - Filter unread notifications.
 * @returns {Promise<Object>} Customer notification history.
 */
export const getNotifications = async (
    userId,
    unreadOnly = false
) => {

    // Validate the authenticated customer's identity.
    validateNotificationUser(userId);

    // Reject invalid notification filter values.
    if (typeof unreadOnly !== 'boolean') {
        throw createNotificationError(
            'Invalid unread notification filter',
            400
        );
    }

    // Retrieve notifications using the database pool.
    const notifications = await findNotificationsByUserId(
        pool,
        userId,
        unreadOnly
    );

    // Return the records and number retrieved.
    return {
        count: notifications.length,
        notifications
    };
};


/**
 * Retrieve the customer's total unread notification count.
 *
 * @param {string} userId - Authenticated customer ID.
 * @returns {Promise<Object>} Unread notification count.
 */
export const getUnreadNotificationCount = async (userId) => {

    // Validate the authenticated customer.
    validateNotificationUser(userId);

    // Count unread notifications belonging to this customer.
    const unreadCount = await countUnreadNotifications(
        pool,
        userId
    );

    return {
        unread_count: unreadCount
    };
};


/**
 * Mark a customer's notification as read.
 *
 * @param {string} userId - Authenticated customer ID.
 * @param {string} notificationId - Notification identifier.
 * @returns {Promise<Object>} Updated notification.
 */
export const readNotification = async (
    userId,
    notificationId
) => {

    // Validate the authenticated customer.
    validateNotificationUser(userId);

    // Validate the requested notification identifier.
    if (
        typeof notificationId !== 'string' ||
        !notificationUuidPattern.test(notificationId)
    ) {
        throw createNotificationError(
            'Invalid notification ID',
            400
        );
    }

    // Update only a notification belonging to this customer.
    const notification = await markNotificationAsRead(
        pool,
        userId,
        notificationId
    );

    // Return the same error for missing or unauthorised records.
    // This prevents disclosure of another customer's notifications.
    if (!notification) {
        throw createNotificationError(
            'Notification not found',
            404
        );
    }

    return notification;
};
