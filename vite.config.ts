import { defineConfig } from "vite";

export default defineConfig({
  // Project site: https://kaliwolf24.github.io/wolf/
  base: "/wolf/",
  optimizeDeps: {
    exclude: ["@huggingface/transformers"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 3000,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
