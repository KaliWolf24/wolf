import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

function copyOnnxWasm(): Plugin {
  return {
    name: "copy-onnx-wasm",
    apply: "build",
    closeBundle() {
      const src = resolve(root, "node_modules/onnxruntime-web/dist");
      const dest = resolve(root, "dist/onnx");
      mkdirSync(dest, { recursive: true });
      const pairs: Array<[string, string]> = [
        ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.js"],
        ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.wasm"],
        ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.js"],
        ["ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.asyncify.wasm"],
      ];
      for (const [from, to] of pairs) {
        copyFileSync(resolve(src, from), resolve(dest, to));
      }
    },
  };
}

export default defineConfig({
  plugins: [copyOnnxWasm()],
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
