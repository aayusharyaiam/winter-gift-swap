import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const frontendRoot = fileURLToPath(new URL('.', import.meta.url));
const frontendFile = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // Hosted builds can load this config from the repository root.
  root: frontendRoot,
  resolve: {
    // Use the pinned browser ESM entries, including imports made by react-router-dom.
    alias: [
      { find: /^react-router$/, replacement: frontendFile('./node_modules/react-router/dist/index.js') },
      { find: /^react-router-dom$/, replacement: frontendFile('./node_modules/react-router-dom/dist/index.js') },
    ],
    dedupe: ['zod', 'react-router', 'react-router-dom'],
  },
});
