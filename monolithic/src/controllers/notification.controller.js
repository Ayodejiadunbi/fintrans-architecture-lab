/**
 * FILE: notification.controller.js
 *
 * PURPOSE:
 * Handle authenticated customer notification requests
 * and return appropriate HTTP responses.
 */

// Import customer notification service functions.
import {
    getNotifications,
    getUnreadNotificationCount,
    readNotification
} from '../services/notification.service.js';


/**
 * Handle notification errors securely.
 *
 * @param {Object} res - Express response object.
 * @param {Error} error - Error raised by the service.
 */
const handleNotificationError = (res, error) => {

    // Return recognised client errors.
    if ([400, 401, 404].includes(error.statusCode)) {
        return res.status(error.statusCode).json({
            message: error.message
        });
    }

    // Record unexpected errors internally.
    console.error('Notification error:', { code: error.code });

    // Prevent disclosure of internal database information.
    return res.status(500).json({
        message: 'Unable to process notification request'
    });
};


/**
 * Retrieve the authenticated customer's notifications.
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const listNotifications = async (req, res) => {

    try {

        // Obtain identity from the authenticated JWT.
        const userId = req.user?.sub;

        // Extract the optional unread filter.
        const unread = req.query.unread;

        // Accept only supported filter values.
        if (
            unread !== undefined &&
            unread !== 'true' &&
            unread !== 'false'
        ) {
            return res.status(400).json({
                message: 'Unread filter must be true or false'
            });
        }

        // Retrieve the customer's notification history.
        const result = await getNotifications(
            userId,
            unread === 'true'
        );

        // Return the successful response.
        return res.status(200).json({
            message: 'Notifications retrieved successfully',
            ...result
        });

    } catch (error) {

        return handleNotificationError(res, error);
    }
};


/**
 * Retrieve the authenticated customer's unread count.
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const unreadCount = async (req, res) => {

    try {

        // Count unread notifications using verified identity.
        const result = await getUnreadNotificationCount(
            req.user?.sub
        );

        return res.status(200).json(result);

    } catch (error) {

        return handleNotificationError(res, error);
    }
};


/**
 * Mark an owned notification as read.
 *
 * @param {Object} req - Express request object.
 * @param {Object} res - Express response object.
 */
export const markAsRead = async (req, res) => {

    try {

        // Extract authenticated identity and notification ID.
        const userId = req.user?.sub;
        const notificationId = req.params.notificationId;

        // Update the notification through the service layer.
        const notification = await readNotification(
            userId,
            notificationId
        );

        return res.status(200).json({
            message: 'Notification marked as read',
            notification
        });

    } catch (error) {

        return handleNotificationError(res, error);
    }
};
