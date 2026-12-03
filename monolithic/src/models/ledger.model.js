/**
 * FILE: ledger.model.js
 *
 * PURPOSE:
 * Provides database operations for double-entry
 * financial accounting.
 *
 * All functions use an existing PostgreSQL transaction
 * client to maintain financial atomicity.
 */


/**
 * FUNCTION: findCustomerLedgerAccount
 *
 * PURPOSE:
 * Retrieves the liability ledger account associated
 * with a customer's bank account.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {string} accountId - Customer account UUID.
 * @param {string} currency - Three-letter currency code.
 * @returns {Promise<Object|undefined>} Ledger account.
 */
export const findCustomerLedgerAccount = async (
    client,
    accountId,
    currency
) => {

    // Retrieve the matching customer liability account.
    const result = await client.query(
        `
        SELECT
            id,
            account_id,
            account_code,
            currency,
            normal_balance
        FROM public.ledger_accounts
        WHERE account_id = $1
          AND currency = $2
          AND account_scope = 'customer'
          AND account_category = 'liability'
          AND normal_balance = 'credit'
        `,
        [accountId, currency]
    );

    // Return the matching ledger account.
    return result.rows[0];
};


/**
 * FUNCTION: findSystemClearingAccount
 *
 * PURPOSE:
 * Retrieves the system clearing account responsible
 * for deposits and withdrawals in a specific currency.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {string} currency - Three-letter currency code.
 * @returns {Promise<Object|undefined>} Clearing account.
 */
export const findSystemClearingAccount = async (
    client,
    currency
) => {

    // Retrieve the currency-specific system asset account.
    const result = await client.query(
        `
        SELECT
            id,
            account_code,
            currency,
            normal_balance
        FROM public.ledger_accounts
        WHERE currency = $1
          AND account_scope = 'system'
          AND account_category = 'asset'
          AND system_account_type = 'clearing'
          AND normal_balance = 'debit'
        `,
        [currency]
    );

    // Return the matching system clearing account.
    return result.rows[0];
};


/**
 * FUNCTION: createLedgerJournal
 *
 * PURPOSE:
 * Creates an accounting journal associated with
 * a completed financial transaction.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {Object} journalData - Journal information.
 * @returns {Promise<Object>} Created journal.
 */
export const createLedgerJournal = async (
    client,
    journalData
) => {

    // Extract the required journal information.
    const {
        transactionId,
        description,
        currency
    } = journalData;

    // Insert the journal using parameterised SQL.
    const result = await client.query(
        `
        INSERT INTO public.ledger_journals (
            transaction_id,
            description,
            currency
        )
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [
            transactionId,
            description,
            currency
        ]
    );

    // Return the newly created accounting journal.
    return result.rows[0];
};


/**
 * FUNCTION: createLedgerPostings
 *
 * PURPOSE:
 * Creates matching debit and credit entries
 * for a financial journal.
 *
 * Both entries must have the same amount and currency.
 *
 * @param {Object} client - PostgreSQL transaction client.
 * @param {Object} postingData - Accounting entry details.
 * @returns {Promise<Array>} Created ledger postings.
 */
export const createLedgerPostings = async (
    client,
    postingData
) => {

    // Extract the required double-entry information.
    const {
        journalId,
        debitLedgerAccountId,
        creditLedgerAccountId,
        amount,
        currency
    } = postingData;

    // Prevent posting both entries to the same account.
    if (debitLedgerAccountId === creditLedgerAccountId) {
        throw new Error(
            'Debit and credit ledger accounts must be different'
        );
    }

    // Insert both accounting entries in one SQL statement.
    // PostgreSQL NUMERIC preserves exact financial precision.
    const result = await client.query(
        `
        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES
            ($1, $2, 'debit', $4::NUMERIC, $5),
            ($1, $3, 'credit', $4::NUMERIC, $5)
        RETURNING *
        `,
        [
            journalId,
            debitLedgerAccountId,
            creditLedgerAccountId,
            amount,
            currency
        ]
    );

    // Ensure that both accounting entries were created.
    if (result.rowCount !== 2) {
        throw new Error(
            'Unable to create balanced ledger postings'
        );
    }

    // Return the debit and credit entries.
    return result.rows;
};