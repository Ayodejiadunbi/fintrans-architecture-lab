
/**
 * FILE: accountNumber.js
 *
 * PROJECT: FinTrans
 * ARCHITECTURE: Modular Monolithic
 *
 * PURPOSE:
 * Generates random 10-digit account numbers for
 * customers opening simulated bank accounts.
 */

// Import the randomInt function from Node.js.
// The crypto module provides cryptographically secure
// random number generation.
import { randomInt } from 'node:crypto';


/**
 * FUNCTION: generateAccountNumber
 *
 * PURPOSE:
 * Generates a random 10-digit account number.
 *
 * The number is returned as a string because account
 * numbers are identifiers, not mathematical values.
 *
 * @returns {string} A 10-digit account number.
 */
export const generateAccountNumber = () => {

    // Define the smallest possible 10-digit number.
    const minimum = 1000000000;

    // Define the exclusive upper limit.
    // randomInt does not include the upper limit.
    const maximum = 10000000000;

    // Generate a secure random integer between
    // 1000000000 and 9999999999.
    const accountNumber = randomInt(minimum, maximum);

    // Convert the generated number into a string
    // before returning it to the account service.
    return accountNumber.toString();
};
