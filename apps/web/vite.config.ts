import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Only VITE_-prefixed vars could ever reach the bundle; we define none that hold secrets.
  envPrefix: 'VITE_PUBLIC_',
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: true } },
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 2000 },
});
