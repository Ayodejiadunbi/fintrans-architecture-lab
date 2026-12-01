
// import express from 'express';

// import {
//     register,
//     login
// } from '../controllers/auth.controller.js';

// const router = express.Router();

// router.post('/register', register);
// router.post('/login', login);

// export default router;


// import express from 'express';

// import {
//     register,
//     login
// } from '../controllers/auth.controller.js';

// import {
//     authenticate
// } from '../middleware/auth.middleware.js';

// const router = express.Router();

// // Public authentication routes
// router.post('/register', register);
// router.post('/login', login);

// // Protected authentication route
// router.get('/me', authenticate, (req, res) => {
//     res.status(200).json({
//         message: 'Authenticated successfully',
//         user: req.user
//     });
// });

// export default router;



import express from 'express';

import {
    register,
    login
} from '../controllers/auth.controller.js';

import {
    authenticate
} from '../middleware/auth.middleware.js';

const router = express.Router();

// Public routes
router.post('/register', register);
router.post('/login', login);

// Protected route
router.get('/me', authenticate, (req, res) => {
    res.status(200).json({
        message: 'Authenticated successfully',
        user: req.user
    });
});

export default router;




