import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
    const { FINTRANS_API_ORIGIN } = loadEnv(mode, process.cwd(), 'FINTRANS_');
    const proxy = { '/api': FINTRANS_API_ORIGIN || 'http://127.0.0.1:5001' };
    return { plugins: [tailwindcss()], server: { proxy }, preview: { proxy } };
});
