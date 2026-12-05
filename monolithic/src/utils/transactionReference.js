
/**
 * FILE: transactionReference.js
 *
 * 
 * PURPOSE:
 * Generates transaction references for deposits,
 * withdrawals and account-to-account transfers.
 */

// Import the randomUUID function from Node.js.
// It generates cryptographically random UUIDs.
import { randomUUID } from 'node:crypto';


/**
 * FUNCTION: generateTransactionReference
 *
 * PURPOSE:
 * Generates a reference that identifies
 * an individual financial transaction.
 *
 * FORMAT:
 * FTX-DEP-UUID (Deposit)
 * FTX-WDR-UUID (Withdrawal)
 * FTX-TRF-UUID (Transfer)
 * FTX-REV-UUID (Reversal)
 *
 * @param {string} transactionType - Type of transaction.
 * @returns {string} Generated transaction reference.
 * @throws {Error} If the transaction type is unsupported.
 */
export const generateTransactionReference = (
    transactionType
) => {

    // Map supported transaction types to
    // their corresponding reference prefixes.
    const prefixes = {
        deposit: 'DEP',
        withdrawal: 'WDR',
        transfer: 'TRF',

        // Identify compensating financial transactions.
        reversal: 'REV'
    };

    // Verify that the supplied transaction type
    // is explicitly supported by FinTrans.
    if (!Object.hasOwn(prefixes, transactionType)) {

        // Reject unsupported transaction types.
        throw new Error('Invalid transaction type');
    }

    // Retrieve the appropriate transaction prefix.
    const prefix = prefixes[transactionType];

    // Generate a random version 4 UUID.
    const uniqueId = randomUUID();

    // Combine the FinTrans identifier,
    // transaction prefix and generated UUID.
    const reference = `FTX-${prefix}-${uniqueId}`;

    // Return the completed transaction reference.
    return reference;
};
