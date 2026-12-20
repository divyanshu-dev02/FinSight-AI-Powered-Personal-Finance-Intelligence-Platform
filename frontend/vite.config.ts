import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { copyFileSync, mkdirSync } from 'node:fs';

// Tesseract chooses the fastest supported WebAssembly build at runtime.
// Keep worker, model and all fallback builds on our own origin.
const ocr = path.resolve(__dirname, 'public/ocr/v7');
mkdirSync(ocr, { recursive: true });
for (const file of [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  ...['', '-simd', '-relaxedsimd'].map(mode => `tesseract.js-core/tesseract-core${mode}-lstm.wasm.js`),
]) {
  copyFileSync(path.resolve(__dirname, 'node_modules', file), path.join(ocr, path.basename(file)));
}
for (const file of ['pdfjs-dist/LICENSE', 'tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE']) {
  copyFileSync(path.resolve(__dirname, 'node_modules', file), path.join(ocr, file.replace('/', '-') + '.txt'));
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});

