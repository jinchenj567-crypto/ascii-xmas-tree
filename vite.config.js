import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5180, strictPort: true, host: true },
  preview: { port: 5181, strictPort: true, host: true },
});
