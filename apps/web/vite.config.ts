import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL('../..', import.meta.url));
  const env = loadEnv(mode, envDir, '');
  const port = /^\d+$/.test(env.API_PORT ?? '') ? Number(env.API_PORT) : 3001;
  return {
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${port}`, changeOrigin: false } },
  },
  };
});
