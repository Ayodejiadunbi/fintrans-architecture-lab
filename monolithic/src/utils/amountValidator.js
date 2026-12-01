
/**
 
 *
 * PURPOSE:
 * Validates monetary amounts for deposits,
 * withdrawals and account-to-account transfers.
 *
 * Prevents invalid financial values from
 * reaching the database.
 */


/**
 * FUNCTION: validateAmount
 *
 * PURPOSE:
 * Validates a monetary amount and returns
 * a standardised decimal string.
 *
 * @param {string} amount - Monetary amount.
 * @returns {string} Validated monetary amount.
 * @throws {Error} If the amount is invalid.
 */
export const validateAmount = (amount) => {

    // Require monetary amounts to be strings.
    // This avoids JavaScript floating-point
    // precision problems during calculations.
    if (typeof amount !== 'string') {

        const error = new Error(
            'Amount must be provided as a string'
        );

        error.statusCode = 400;

        throw error;
    }


    // Remove unnecessary surrounding spaces.
    const cleanAmount = amount.trim();


    // Define the accepted monetary format.
    //
    // Allow a maximum of 16 integer digits.
    // Allow a maximum of 2 decimal places.
    //
    // This matches PostgreSQL NUMERIC(18,2).
    const amountPattern =
        /^\d{1,16}(\.\d{1,2})?$/;


    // Reject amounts that do not match
    // the required monetary format.
    if (!amountPattern.test(cleanAmount)) {

        const error = new Error(
            'Invalid monetary amount format'
        );

        error.statusCode = 400;

        throw error;
    }


    // Separate the whole number and decimal parts.
    const [wholePart, decimalPart = ''] =
        cleanAmount.split('.');


    // Ensure the amount always has two
    // decimal places.
    const formattedDecimal =
        decimalPart.padEnd(2, '0');


    // Convert the amount into integer pennies
    // using BigInt to avoid precision loss.
    const amountInPennies =
        BigInt(wholePart) * 100n +
        BigInt(formattedDecimal);


    // Reject zero-value financial transactions.
    if (amountInPennies <= 0n) {

        const error = new Error(
            'Amount must be greater than zero'
        );

        error.statusCode = 400;

        throw error;
    }


    // Remove unnecessary leading zeros.
    const formattedWhole =
        BigInt(wholePart).toString();


    // Return the validated monetary amount
    // as a standardised decimal string.
    return `${formattedWhole}.${formattedDecimal}`;
};
