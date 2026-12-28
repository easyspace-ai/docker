import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command }) => ({
  // dev 走根路径，build 用相对路径，dist 丢到任意子目录也能直接跑
  base: command === 'build' ? './' : '/',
  plugins: [react(), tailwindcss()],
  server: { port: 5178, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
      },
    },
  },
}));
