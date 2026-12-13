import adminRoutes from './routes/admin.routes.js';
import welcomeRoutes from './routes/welcome.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import publicCurrencyRoutes from './routes/public-currencies.routes.js';
import { monitorSecurityDenials } from './middleware/security-monitor.js';

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/auth.routes.js';
import transactionRoutes from './routes/transaction.routes.js';
import fxRoutes from './routes/fx.routes.js';
import receiptRoutes from './routes/receipt.routes.js';
import remittanceRoutes from './routes/remittance.routes.js';
import connectRoutes from './routes/connect.routes.js';
import supportRoutes from './routes/support.routes.js';
import securityRoutes from './routes/security.routes.js';
import productsRoutes from './routes/products.routes.js';
// Import the account routes responsible for
// bank account creation, retrieval and balance enquiries.
import accountRoutes from './routes/account.routes.js';

// Import routes for customer notification management.
import notificationRoutes from './routes/notification.routes.js';
import pool from './config/database.js';

const app = express();

// Middleware
app.use(helmet());
const allowedOrigins = new Set((process.env.CORS_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()));
app.use(cors({ origin: (origin, callback) => callback(null, Boolean(origin && allowedOrigins.has(origin))) }));
app.use(monitorSecurityDenials);
app.use(express.json({ limit: '32kb' }));
app.use('/api/admin', adminRoutes);
app.use('/api/transactions', transactionRoutes); // Register transaction routes
app.use('/api/fx', fxRoutes);
app.use('/api/receipts', receiptRoutes);
app.use('/api/remittance', remittanceRoutes);
app.use('/api/connect', connectRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/welcome', welcomeRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/public/currencies', publicCurrencyRoutes);
app.use('/api', productsRoutes);

// Authentication routes
app.use('/api/auth', authRoutes);

// Register the banking account endpoints.
// All account requests are directed to the account router.
app.use('/api/accounts', accountRoutes);

// Register authenticated customer notification endpoints.
app.use('/api/notifications', notificationRoutes);

// Home route
app.get('/', (req, res) => {
    res.status(200).json({
        message: 'Welcome to FinTrans API',
        architecture: 'Monolithic',
        status: 'Running'
    });
});

// Database health check
app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');

        res.status(200).json({
            status: 'healthy',
            architecture: 'Monolithic',
            database: 'Connected',
            uptime: process.uptime(),
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error('Database health check failed', { code: error.code });

        res.status(503).json({
            status: 'unhealthy',
            database: 'Disconnected'
        });
    }
});

app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === 'AF001') return res.status(409).json({ message: 'Outgoing funds restricted' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Malformed JSON' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Request body too large' });
    console.error('Unhandled request failure', { code: error.code });
    res.status(500).json({ message: 'Internal server error' });
});

export default app;





