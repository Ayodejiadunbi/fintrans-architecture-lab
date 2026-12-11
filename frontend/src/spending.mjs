// Chart ratios are computed only within one currency. The total remains exact.
export function spendingChart(groups) {
    if (!groups.length || new Set(groups.map(group => group.currency)).size !== 1) return null;
    const amounts = groups.map(group => String(group.gross));
    if (amounts.some(amount => !/^\d+(?:\.\d+)?$/.test(amount))) return null;
    const scale = Math.max(...amounts.map(amount => amount.split('.')[1]?.length ?? 0));
    const units = amounts.map(amount => {
        const [whole, fraction = ''] = amount.split('.');
        return BigInt(whole + fraction.padEnd(scale, '0'));
    });
    const total = units.reduce((sum, amount) => sum + amount, 0n);
    if (!total) return null;
    const digits = total.toString().padStart(scale + 1, '0');
    const amount = scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits;
    let cumulative = 0n;
    const stops = units.map(value => {
        const start = Number(cumulative * 10000n / total) / 100;
        cumulative += value;
        return [start, Number(cumulative * 10000n / total) / 100];
    });
    return { amount, currency: groups[0].currency, stops };
}
