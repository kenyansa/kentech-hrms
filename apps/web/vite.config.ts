import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser tests set these, so they can run beside "npm run dev".
const server = {
  port: Number(process.env.WEB_PORT ?? 5174),
  strictPort: true,
  proxy: { '/api': `http://localhost:${process.env.PORT ?? 4100}` },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server,
  preview: server,
});
