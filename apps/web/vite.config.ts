import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL('../..', import.meta.url));
  const env = loadEnv(mode, envDir, '');
  const port = /^\d+$/.test(env.API_PORT ?? '') ? Number(env.API_PORT) : 3001;
  // DC-020 live phone test only: an https tunnel host (e.g. abc123.lhr.life) to accept in dev.
  // Not a VITE_ variable, so it never reaches the browser bundle. Empty = Vite's default (localhost only).
  const tunnelHosts = (env.DEV_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter((host) => /^[a-z0-9.-]+$/i.test(host));
  return {
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true,
    ...(tunnelHosts.length ? { allowedHosts: tunnelHosts } : {}),
    proxy: { '/api': { target: `http://127.0.0.1:${port}`, changeOrigin: false } },
  },
  };
});
