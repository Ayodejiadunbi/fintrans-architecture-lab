// PDF text literals must escape parentheses and backslashes. Use the built-in
// Helvetica font with a simple ASCII layout for the receipt's structured data.
const literal = value => String(value)
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/[\\()]/g, '\\$&');

export function renderReceiptPdf(receipt) {
    const lines = [
        'FinTrans Global',
        'SIMULATION - No real funds transferred',
        `Receipt: ${receipt.reference}`,
        `Operation: ${receipt.operation}`,
        `Status: ${receipt.status}`,
        `Completed (UTC): ${new Date(receipt.completed_at).toISOString()}`,
        `Principal: ${receipt.principal} ${receipt.source_currency}`,
        `Fee: ${receipt.fee} ${receipt.source_currency}`,
        receipt.total_debit && `Total debit: ${receipt.total_debit} ${receipt.source_currency}`,
        receipt.destination_credit && `Credit: ${receipt.destination_credit} ${receipt.destination_currency}`,
        receipt.rate && `Rate: ${receipt.rate}`,
        receipt.source_account && `Source account: ${receipt.source_account}`,
        receipt.destination_account && `Destination account: ${receipt.destination_account}`,
        receipt.original_receipt && `Original receipt: ${receipt.original_receipt}`
    ].filter(Boolean);

    const stream = 'BT /F1 12 Tf 50 775 Td 19 TL\n'
        + lines.map(line => `(${literal(line)}) Tj T*\n`).join('')
        + 'ET\n';
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`
    ];
    let document = '%PDF-1.4\n';
    const offsets = objects.map((object, index) => {
        const offset = Buffer.byteLength(document);
        document += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return String(offset).padStart(10, '0') + ' 00000 n \n';
    });
    const crossReference = Buffer.byteLength(document);
    document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`
        + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`;
    return Buffer.from(document);
}
