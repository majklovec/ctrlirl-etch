import { defineConfig } from 'vite';

// The renderer is an Electron renderer (file:// origin). It is built as a
// plain multi-entry-less single page app; base is relative so asset URLs
// resolve from the on-disk dist/renderer/index.html.
export default defineConfig({
  root: 'src/renderer',
  base: './',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
});
