import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages: репозиторий flare-award/SongMaronnCreate → base = /SongMaronnCreate/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'production' ? '/SongMaronnCreate/' : '/',
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
