/**
 * FinTrans Notification Model
 *
 * Purpose:
 * Manage notification records in PostgreSQL.
 *
 * Financial notifications use the existing transaction
 * connection to preserve atomicity and consistency.
 */

/**
 * Create a notification for a customer.
 *
 * @param {Object} client - Active PostgreSQL connection.
 * @param {Object} notification - Notification information.
 * @returns {Promise<Object>} Created notification.
 */
export const createNotification = async (
    client,
    notification
) => {

    // Extract the required notification information.
    const {
        userId,
        transactionId = null,
        title,
        message,
        notificationType = 'transaction'
    } = notification;

    // Insert the notification using parameterised SQL.
    // Parameters prevent SQL injection through input values.
    const result = await client.query(
        `
        INSERT INTO public.notifications (
            user_id,
            transaction_id,
            title,
            message,
            notification_type
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING *
        `,
        [
            userId,
            transactionId,
            title,
            message,
            notificationType
        ]
    );

    // Return the newly created notification record.
    return result.rows[0];
};


/**
 * Retrieve notifications belonging to an authenticated customer.
 *
 * @param {Object} client - PostgreSQL pool or connection.
 * @param {string} userId - Authenticated customer ID.
 * @param {boolean} unreadOnly - Whether to retrieve unread records only.
 * @returns {Promise<Array>} Customer notifications.
 */
export const findNotificationsByUserId = async (
    client,
    userId,
    unreadOnly = false
) => {

    // Retrieve only notifications belonging to this customer.
    const result = await client.query(
        `
        SELECT
            id,
            transaction_id,
            fx_operation_id,
            title,
            message,
            notification_type,
            is_read,
            created_at,
            read_at
        FROM public.notifications
        WHERE user_id = $1
        AND ($2::BOOLEAN = FALSE OR is_read = FALSE)
        ORDER BY created_at DESC, id DESC
        LIMIT 100
        `,
        [userId, unreadOnly]
    );

    // Return the matching notification records.
    return result.rows;
};


/**
 * Count unread notifications belonging to a customer.
 *
 * @param {Object} client - PostgreSQL pool or connection.
 * @param {string} userId - Authenticated customer ID.
 * @returns {Promise<number>} Total unread notifications.
 */
export const countUnreadNotifications = async (
    client,
    userId
) => {

    // Count only unread notifications owned by this customer.
    const result = await client.query(
        `
        SELECT COUNT(*) AS unread_count
        FROM public.notifications
        WHERE user_id = $1
        AND is_read = FALSE
        `,
        [userId]
    );

    // PostgreSQL returns COUNT as a string.
    // Convert the result into a JavaScript number.
    return Number(result.rows[0].unread_count);
};


/**
 * Mark a customer's notification as read.
 *
 * @param {Object} client - PostgreSQL pool or connection.
 * @param {string} userId - Authenticated customer ID.
 * @param {string} notificationId - Unique notification ID.
 * @returns {Promise<Object|null>} Updated notification or null.
 */
export const markNotificationAsRead = async (
    client,
    userId,
    notificationId
) => {

    // Update only a notification owned by this customer.
    const result = await client.query(
        `
        UPDATE public.notifications
        SET
            is_read = TRUE,
            read_at = COALESCE(read_at, NOW())
        WHERE id = $1
        AND user_id = $2
        RETURNING
            id,
            transaction_id,
            fx_operation_id,
            title,
            message,
            notification_type,
            is_read,
            created_at,
            read_at
        `,
        [notificationId, userId]
    );

    // Return null when the notification does not exist
    // or belongs to another customer.
    return result.rows[0] ?? null;
};
