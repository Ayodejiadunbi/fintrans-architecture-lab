export function isSixDigitCode(value) {
    return typeof value === 'string' && /^[0-9]{6}$/.test(value);
}

export function resendGuidance(retryAfter, now, rateLimited = false) {
    const header = String(retryAfter ?? '').trim();

    const serverDelay = /^[0-9]+$/.test(header)
        ? Number(header) * 1000
        : Date.parse(header) - now;

    const hasServerDelay = Number.isFinite(serverDelay);

    return {
        delay: hasServerDelay ? Math.max(60000, serverDelay) : 60000,
        timingUnknown: rateLimited && !hasServerDelay
    };
}

export function matchingTransactionPins(pin, confirmation) {
    return isSixDigitCode(pin) && pin === confirmation;
}
