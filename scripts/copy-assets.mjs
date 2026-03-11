import { cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const distAssetsDir = join(root, "dist", "assets");
const distThirdPartyDir = join(root, "dist", "third_party");
const busyboxSourceDir = resolve(root, "..", "mayflower_sandbox", "src", "mayflower_sandbox", "busybox");
const busyboxBuildDir = resolve(root, "..", "busybox-wasm");
const pyodideSourceDir = resolve(root, "node_modules", "pyodide");
const busyboxSourceMaterials = [
  "README.md",
  "Makefile",
  ".config",
  "em-shell.c",
  "em-shell.h",
  "em-shell.js",
  "nanozip.c",
  "diff3.h",
  "source",
];
const busyboxNotice = [
  "BusyBox WebAssembly assets",
  "",
  "Files in this directory are derived from BusyBox and are redistributed under GPL-2.0-only.",
  "See the package root LICENSE file for the GPLv2 text.",
  "",
  "Corresponding BusyBox source and build materials shipped with this package are available in:",
  "  dist/third_party/busybox-wasm/",
  "",
  "Those materials are copied from the sibling ../busybox-wasm workspace during the package build.",
].join("\n");

async function ensureExists(path) {
  try {
    await stat(path);
  } catch {
    throw new Error(`Missing asset source: ${path}`);
  }
}

async function main() {
  await ensureExists(busyboxSourceDir);
  await ensureExists(busyboxBuildDir);
  await ensureExists(pyodideSourceDir);

  await rm(distAssetsDir, { recursive: true, force: true });
  await rm(distThirdPartyDir, { recursive: true, force: true });
  await mkdir(distAssetsDir, { recursive: true });
  await mkdir(distThirdPartyDir, { recursive: true });

  await cp(busyboxSourceDir, join(distAssetsDir, "busybox"), {
    recursive: true,
    dereference: true,
  });
  await writeFile(join(distAssetsDir, "busybox", "NOTICE.txt"), `${busyboxNotice}\n`);
  await cp(pyodideSourceDir, join(distAssetsDir, "pyodide"), {
    recursive: true,
    dereference: true,
  });

  const distBusyboxSourcesDir = join(distThirdPartyDir, "busybox-wasm");
  await mkdir(distBusyboxSourcesDir, { recursive: true });
  for (const relativePath of busyboxSourceMaterials) {
    await cp(join(busyboxBuildDir, relativePath), join(distBusyboxSourcesDir, relativePath), {
      recursive: true,
      dereference: true,
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
