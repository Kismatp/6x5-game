import { defineConfig } from 'vite'

// Relative asset paths, so the build works at a domain root or in a subfolder
// (GitHub Pages serves projects from /repo-name/).
export default defineConfig({
  base: './',
  // three.js is one large chunk, loaded after the page is already usable.
  build: { chunkSizeWarningLimit: 700 },
})
