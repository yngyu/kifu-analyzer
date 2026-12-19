import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const apiProxy = {
  '/api': {
    target: 'http://127.0.0.1:3000',
    changeOrigin: true,
    ws: true,
  },
  '/healthz': {
    target: 'http://127.0.0.1:3000',
    changeOrigin: true,
  },
};

export default defineConfig(() => {
  const isRemote = process.env.VITE_ENGINE_MODE === 'remote';
  return {
    plugins: [react(), tailwindcss()],
    server: {
      headers: isRemote ? undefined : crossOriginIsolationHeaders,
      proxy: apiProxy,
    },
    preview: {
      headers: isRemote ? undefined : crossOriginIsolationHeaders,
      proxy: apiProxy,
    },
    worker: {
      format: 'es' as const,
    },
  };
});
