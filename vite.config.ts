import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  root: path.resolve(__dirname, "src/renderer"),
  base: "./",
  build: {
    outDir: path.resolve(__dirname, "dist/renderer"),
    emptyOutDir: true,
    rollupOptions: {
      // overlay.html is the page OBS browser sources load from MAGI's local
      // overlay server (src/main/obsOverlayServer.ts); it is not part of the app window.
      input: {
        index: path.resolve(__dirname, "src/renderer/index.html"),
        overlay: path.resolve(__dirname, "src/renderer/overlay.html"),
      },
    },
  },
  server: {
    port: 5173,
  },
});
