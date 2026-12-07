import {defineConfig} from 'vite';
import path from 'node:path';

const root = import.meta.dirname;
export default defineConfig({
  root, base: './',
  cacheDir: path.join(root, 'node_modules/.vite'),
  server: {
    host: '127.0.0.1', port: 5185, strictPort: true,
    fs: { allow: [root, ...['src','stadiums/bloomfield','node_modules'].map(p => path.resolve(root,'../..',p))] },
  },
  build: {outDir: 'dist', target: 'es2022', assetsInlineLimit: 0},
});
