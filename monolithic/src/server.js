
import dotenv from 'dotenv';
import app from './app.js';

dotenv.config();

const PORT = process.env.PORT || 5001;

app.listen(PORT, () => {
    console.log('FinTrans Monolithic API is running');
    console.log(`Server: http://localhost:${PORT}`);
    console.log('Architecture: Monolithic');
});


