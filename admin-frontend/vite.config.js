import { defineConfig } from 'vite';

const proxy = { '/api/admin': process.env.FINTRANS_ADMIN_API_ORIGIN || 'http://127.0.0.1:5001' };
export default defineConfig({ server: { proxy }, preview: { proxy } });
