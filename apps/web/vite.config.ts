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
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: they change less often than app code, so browsers keep them cached across deploys.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          query: ['@tanstack/react-query', 'zustand', 'zod'],
          flow: ['@xyflow/react'],
          charts: ['lightweight-charts'],
          radix: ['@radix-ui/react-context-menu', '@radix-ui/react-dialog', '@radix-ui/react-popover', '@radix-ui/react-tabs', '@radix-ui/react-tooltip', 'cmdk'],
        },
      },
    },
  },
});
