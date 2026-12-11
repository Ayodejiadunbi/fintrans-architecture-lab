
import 'dotenv/config';
import app from './app.js';

if (process.env.NODE_ENV === 'production' && Buffer.byteLength(process.env.JWT_SECRET ?? '') < 32) {
    throw new Error('Production requires an injected JWT signing secret of at least 32 bytes');
}

const PORT = process.env.PORT || 5001;

app.listen(PORT, process.env.API_BIND_HOST || undefined, () => {
    console.log('FinTrans Monolithic API is running');
    console.log(`Server: http://localhost:${PORT}`);
    console.log('Architecture: Monolithic');
});


