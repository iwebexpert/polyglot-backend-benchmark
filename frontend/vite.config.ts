import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // The generated client calls relative URLs (/api/...). In development Vite
    // forwards them to the Go API, so the browser sees one origin and no CORS is needed.
    proxy: {
      '/api': process.env.API_URL ?? 'http://localhost:8888',
    },
  },
});
