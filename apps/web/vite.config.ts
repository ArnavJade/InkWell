import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const API = process.env.INKWELL_API ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') }, dedupe: ['yjs', 'react', 'react-dom', '@tiptap/pm', '@tiptap/core'] },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: API, changeOrigin: false },
      '/collab': { target: API.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // Rolldown groups capture a module's dependencies recursively, so the `react`
        // group must outrank `editor`/`collab` or React ends up in the editor chunk and
        // every page (login, home, admin) downloads the editor vendor code.
        codeSplitting: {
          groups: [
            { name: 'react', priority: 30, test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|use-sync-external-store)[\\/]/ },
            // shared by Radix popovers (every page) and @tiptap/react menus: keep it out of `editor`
            { name: 'floating', priority: 25, test: /node_modules[\\/]@floating-ui[\\/]/ },
            { name: 'collab', priority: 20, test: /node_modules[\\/](yjs|y-prosemirror|y-protocols|y-indexeddb|lib0|@hocuspocus[\\/][^\\/]+|@tiptap[\\/]y-tiptap)[\\/]/ },
            { name: 'editor', priority: 10, test: /node_modules[\\/](@tiptap[\\/][^\\/]+|prosemirror-[a-z-]+|orderedmap|rope-sequence|w3c-keyname|linkifyjs)[\\/]/ },
          ],
        },
      },
    },
  },
});
