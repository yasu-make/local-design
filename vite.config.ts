import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: ".",
  publicDir: "public",
  resolve: {
    // paper's main is paper-full (PaperScript + acorn). The editor only needs the core API.
    alias: [{ find: /^paper$/, replacement: "paper/dist/paper-core.js" }],
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
  server: {
    // Packaging creates copies of index.html for other platforms. Keep them out of HMR.
    watch: { ignored: ["**/artifacts/**", "**/.tmp/**"] },
    port: 4173,
    strictPort: true,
  },
});
