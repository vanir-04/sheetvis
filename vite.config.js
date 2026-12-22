import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths, so the build works in any folder: GitHub Pages serves it
  // from /sheetvis/, not from the root of the site.
  base: "./",
  // Verovio is a single large WebAssembly module that can't be split.
  build: { chunkSizeWarningLimit: 9000 },
});
