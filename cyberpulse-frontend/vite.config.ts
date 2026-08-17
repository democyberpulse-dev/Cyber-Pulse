import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Falls back to localhost only for the local `vite dev` proxy below.
  // The production bundle never reads this value directly — the actual
  // runtime API base URL used by fetch() calls comes from
  // import.meta.env.VITE_API_URL in src/lib/api.ts, baked in at build time.
  const apiTarget = env.VITE_API_URL || 'http://localhost:8000';

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
      dedupe: ['react', 'react-dom'],
    },
    // `server.proxy` only affects the local `vite dev` dev server — it is
    // NOT included in `vite build` output, so it has no effect in
    // production and never forces a localhost dependency there. It exists
    // purely so relative fetch("/api/...") calls work in local dev without
    // hitting CORS while proxying to whatever VITE_API_URL points at.
    server: {
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
  };
});
