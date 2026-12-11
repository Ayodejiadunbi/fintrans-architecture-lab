
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/auth.routes.js';
import transactionRoutes from './routes/transaction.routes.js';
import fxRoutes from './routes/fx.routes.js';
// Import the account routes responsible for
// bank account creation, retrieval and balance enquiries.
import accountRoutes from './routes/account.routes.js';

// Import routes for customer notification management.
import notificationRoutes from './routes/notification.routes.js';
import pool from './config/database.js';

const app = express();

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use('/api/transactions', transactionRoutes); // Register transaction routes
app.use('/api/fx', fxRoutes);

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
        console.error('Database error:', error.message);

        res.status(503).json({
            status: 'unhealthy',
            database: 'Disconnected'
        });
    }
});

export default app;





