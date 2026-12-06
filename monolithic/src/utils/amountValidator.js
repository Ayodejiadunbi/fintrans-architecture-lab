/**
 * FILE: amountValidator.js
 *
 * PURPOSE:
 * Validates and standardises monetary amounts
 * according to currency-specific decimal precision.
 *
 * Uses BigInt to prevent floating-point precision
 * errors in financial calculations.
 */

/**
 * FUNCTION: validateAmount
 *
 * @param {string} amount - Monetary amount.
 * @param {number} decimalPlaces - Permitted decimal places.
 * Defaults to 2 for backward compatibility.
 *
 * @returns {string} Standardised monetary amount.
 * @throws {Error} If the amount or precision is invalid.
 */
export const validateAmount = (amount, decimalPlaces = 2) => {

    // Validate the currency precision configuration.
    // FinTrans permits between zero and three decimal places.
    if (
        !Number.isInteger(decimalPlaces) ||
        decimalPlaces < 0 ||
        decimalPlaces > 3
    ) {
        throw new Error('Invalid currency precision configuration');
    }

    // Require string input to prevent floating-point
    // precision loss before validation.
    if (typeof amount !== 'string') {
        const error = new Error(
            'Amount must be provided as a string'
        );

        error.statusCode = 400;
        throw error;
    }

    // Remove surrounding whitespace.
    const cleanAmount = amount.trim();

    // Validate the basic monetary format.
    // Allow up to 16 integer digits and 3 decimal digits.
    // Reject negative values, letters and scientific notation.
    const amountPattern = /^\d{1,16}(\.\d{1,3})?$/;

    if (!amountPattern.test(cleanAmount)) {
        const error = new Error(
            'Invalid monetary amount format'
        );

        error.statusCode = 400;
        throw error;
    }

    // Separate the whole number and fractional parts.
    const [wholePart, decimalPart = ''] =
        cleanAmount.split('.');

    // Reject amounts exceeding the currency's permitted
    // number of decimal places.
    if (decimalPart.length > decimalPlaces) {
        const error = new Error(
            `Amount exceeds the permitted ${decimalPlaces} decimal places`
        );

        error.statusCode = 400;
        throw error;
    }

    // Pad the fractional part to the required precision.
    const formattedDecimal =
        decimalPart.padEnd(decimalPlaces, '0');

    // Calculate the currency's minor-unit multiplier.
    // Examples: GBP = 100, JPY = 1.
    const multiplier = 10n ** BigInt(decimalPlaces);

    // Convert the fractional part into an exact integer.
    const fractionalUnits =
        BigInt(formattedDecimal || '0');

    // Convert the complete amount into minor units.
    const amountInMinorUnits =
        BigInt(wholePart) * multiplier + fractionalUnits;

    // Reject zero-value financial transactions.
    if (amountInMinorUnits <= 0n) {
        const error = new Error(
            'Amount must be greater than zero'
        );

        error.statusCode = 400;
        throw error;
    }

    // Remove unnecessary leading zeros.
    const formattedWhole =
        BigInt(wholePart).toString();

    // Return a whole number for zero-decimal currencies.
    if (decimalPlaces === 0) {
        return formattedWhole;
    }

    // Return the standardised decimal string.
    return `${formattedWhole}.${formattedDecimal}`;
};


/**
 * FUNCTION: areAmountsEqual
 *
 * PURPOSE:
 * Compares monetary values exactly, regardless
 * of differences in trailing decimal zeros.
 *
 * @param {string} firstAmount - First monetary value.
 * @param {string} secondAmount - Second monetary value.
 * @returns {boolean} True when both amounts are equal.
 */
export const areAmountsEqual = (
    firstAmount,
    secondAmount
) => {

    // Require both monetary values to be strings.
    if (
        typeof firstAmount !== 'string' ||
        typeof secondAmount !== 'string'
    ) {
        return false;
    }

    // Accept only unsigned decimal representations.
    // Reject scientific notation and invalid values.
    const decimalPattern = /^\d+(\.\d+)?$/;

    if (
        !decimalPattern.test(firstAmount) ||
        !decimalPattern.test(secondAmount)
    ) {
        return false;
    }

    // Convert a monetary string into canonical form.
    const normalise = (value) => {

        // Separate whole and fractional components.
        const [whole, fraction = ''] = value.split('.');

        // Remove unnecessary leading zeros.
        const normalisedWhole = BigInt(whole).toString();

        // Remove unnecessary trailing fractional zeros.
        const normalisedFraction = fraction.replace(/0+$/, '');

        // Return the exact canonical monetary representation.
        return normalisedFraction
            ? `${normalisedWhole}.${normalisedFraction}`
            : normalisedWhole;
    };

    // Compare canonical values without floating-point arithmetic.
    return normalise(firstAmount) === normalise(secondAmount);
};
