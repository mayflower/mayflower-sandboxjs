import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "workers/python.worker": "src/workers/python.worker.ts",
      "workers/shell.worker": "src/workers/shell.worker.ts",
    },
    format: ["esm"],
    dts: {
      resolve: true,
      only: false,
    },
    sourcemap: true,
    clean: false,
    splitting: false,
    target: "es2022",
    outDir: "dist",
    bundle: true,
    platform: "browser",
    outExtension({ format }) {
      return {
        js: format === "esm" ? ".js" : ".cjs",
      };
    },
  },
]);
