/**
 * FILE: ledger.service.js
 *
 * PURPOSE:
 * Implements double-entry accounting business logic
 * for deposits, withdrawals and internal transfers.
 *
 * All ledger operations participate in the existing
 * PostgreSQL transaction to maintain atomicity.
 */


// Import the database functions required for accounting.
import {
    findCustomerLedgerAccount,
    findSystemClearingAccount,
    createLedgerJournal,
    createLedgerPostings
} from '../models/ledger.model.js';


/**
 * FUNCTION: recordFinancialTransaction
 *
 * PURPOSE:
 * Creates an accounting journal and balanced debit
 * and credit postings for a completed transaction.
 *
 * @param {Object} client - Active PostgreSQL transaction client.
 * @param {Object} transaction - Completed financial transaction.
 * @returns {Promise<Object>} Created journal and postings.
 */
export const recordFinancialTransaction = async (
    client,
    transaction
) => {

    // Ensure that a valid completed transaction was supplied.
    if (!transaction || transaction.status !== 'completed') {
        throw new Error(
            'Only completed transactions can be recorded in the ledger'
        );
    }

    // Extract financial information from the database record.
    const {
        id,
        reference,
        transaction_type,
        source_account_id,
        destination_account_id,
        amount,
        currency
    } = transaction;


    // Remove padding from the PostgreSQL CHAR currency value.
    const currencyCode = currency.trim();


    // Declare the ledger accounts that will receive
    // the debit and credit entries.
    let debitAccount;
    let creditAccount;


    // Determine the accounting treatment based on
    // the type of financial transaction.
    switch (transaction_type) {

        case 'deposit':

            // A deposit increases the system's clearing asset.
            // Therefore, debit the system clearing account.
            debitAccount = await findSystemClearingAccount(
                client,
                currencyCode
            );

            // A deposit increases the amount owed to the customer.
            // Therefore, credit the customer's liability account.
            creditAccount = await findCustomerLedgerAccount(
                client,
                destination_account_id,
                currencyCode
            );

            break;


        case 'withdrawal':

            // A withdrawal reduces the customer's balance.
            // Therefore, debit the customer's liability account.
            debitAccount = await findCustomerLedgerAccount(
                client,
                source_account_id,
                currencyCode
            );

            // A withdrawal reduces the system's clearing asset.
            // Therefore, credit the system clearing account.
            creditAccount = await findSystemClearingAccount(
                client,
                currencyCode
            );

            break;


        case 'transfer':

            // Reduce the liability owed to the sending account.
            debitAccount = await findCustomerLedgerAccount(
                client,
                source_account_id,
                currencyCode
            );

            // Increase the liability owed to the receiving account.
            creditAccount = await findCustomerLedgerAccount(
                client,
                destination_account_id,
                currencyCode
            );

            break;


        default:

            // Reject unsupported transaction types to prevent
            // incorrect financial accounting.
            throw new Error(
                `Unsupported transaction type: ${transaction_type}`
            );
    }


    // Ensure that both required ledger accounts exist.
    // Missing accounts must cause the financial operation
    // to fail rather than create incomplete accounting records.
    if (!debitAccount || !creditAccount) {
        throw new Error(
            'Required financial ledger account not found'
        );
    }


    // Prevent debit and credit entries from using
    // the same ledger account.
    if (debitAccount.id === creditAccount.id) {
        throw new Error(
            'Debit and credit ledger accounts must be different'
        );
    }


    // Create the accounting journal associated with
    // the completed financial transaction.
    const journal = await createLedgerJournal(
        client,
        {
            transactionId: id,
            description: `${transaction_type} - ${reference}`,
            currency: currencyCode
        }
    );


    // Ensure that the accounting journal was created.
    if (!journal) {
        throw new Error(
            'Unable to create financial ledger journal'
        );
    }


    // Create two balanced accounting entries.
    // Preserve the original PostgreSQL NUMERIC amount
    // without converting it to a JavaScript floating-point number.
    const postings = await createLedgerPostings(
        client,
        {
            journalId: journal.id,
            debitLedgerAccountId: debitAccount.id,
            creditLedgerAccountId: creditAccount.id,
            amount,
            currency: currencyCode
        }
    );


    // Return the accounting records to the calling service.
    return {
        journal,
        postings
    };
};