import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base works on any GitHub Pages repo path (<user>.github.io/<repo>/)
  base: process.env.VITE_BASE_PATH || './',
  server: {
    port: 5173,
    strictPort: true,
  },
});
