import express from 'express';
import pool from '../config/database.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { renderReceiptPdf } from '../services/receipt-pdf.js';

const router = express.Router();
const referencePattern = /^FT-[BXPVWRU]-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
router.use(authenticate);

router.get('/:reference', async (req, res, next) => {
    const { reference } = req.params;
    if (!referencePattern.test(reference)) return res.status(404).json({ message: 'Receipt unavailable' });
    try {
        const normalizedReference = reference.slice(0, 5).toUpperCase() + reference.slice(5).toLowerCase();
        let statement = (normalizedReference.startsWith('FT-P-') || normalizedReference.startsWith('FT-V-') || normalizedReference.startsWith('FT-W-'))
            ? 'SELECT * FROM public.get_pay_receipt($1, $2)' : null;
        statement ??= /^FT-[RU]-/.test(normalizedReference)
            ? 'SELECT * FROM public.get_remittance_receipt($1, $2)'
            : 'SELECT * FROM public.get_transaction_receipt($1, $2)';
        const { rows: [receipt] } = await pool.query(statement, [req.user.sub, normalizedReference]);
        if (!receipt) return res.status(404).json({ message: 'Receipt unavailable' });

        res.set('Cache-Control', 'private, no-store');
        if (req.query.format === 'pdf') {
            return res.type('application/pdf').attachment(`${receipt.reference}.pdf`).send(renderReceiptPdf(receipt));
        }
        res.json({ receipt });
    } catch (error) {
        next(error);
    }
});

export default router;
