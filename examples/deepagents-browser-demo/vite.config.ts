import { resolve } from "node:path";
import { defineConfig } from "vite";

const rootDir = __dirname;
const repoRoot = resolve(rootDir, "..", "..");
const shimDir = resolve(rootDir, "shims");

export default defineConfig({
  root: rootDir,
  publicDir: resolve(repoRoot, "dist"),
  resolve: {
    alias: [
      { find: /^path$/, replacement: "path-browserify" },
      { find: /^node:path$/, replacement: "path-browserify" },
      { find: /^util$/, replacement: "util" },
      { find: /^stream$/, replacement: "stream-browserify" },
      { find: /^events$/, replacement: "events" },
      { find: /^buffer$/, replacement: "buffer" },
      { find: /^os$/, replacement: "os-browserify/browser" },
      { find: /^node:os$/, replacement: "os-browserify/browser" },
      { find: /^process$/, replacement: "process/browser" },
      { find: /^fs\/promises$/, replacement: resolve(shimDir, "fs-promises.ts") },
      { find: /^fs$/, replacement: resolve(shimDir, "fs.ts") },
      { find: /^node:fs$/, replacement: resolve(shimDir, "fs.ts") },
      { find: /^node:fs\/promises$/, replacement: resolve(shimDir, "fs-promises.ts") },
      { find: /^node:child_process$/, replacement: resolve(shimDir, "child-process.ts") },
      { find: /^node:async_hooks$/, replacement: resolve(shimDir, "async-hooks.ts") },
    ],
  },
  define: {
    global: "globalThis",
    __DEMO_OPENAI_API_KEY__: JSON.stringify(process.env.OPENAI_API_KEY ?? ""),
  },
  server: {
    host: "127.0.0.1",
    fs: {
      allow: [repoRoot],
    },
  },
  build: {
    outDir: resolve(rootDir, "dist"),
    emptyOutDir: true,
  },
  optimizeDeps: {
    include: ["process/browser", "path-browserify", "util", "stream-browserify", "events", "buffer"],
  },
});
