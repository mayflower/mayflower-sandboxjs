import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function mimeType(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript; charset=utf-8";
  if (path.endsWith(".wasm")) return "application/wasm";
  if (path.endsWith(".json")) return "application/json; charset=utf-8";
  if (path.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

test("packaged build executes python and shared workspace flow", async ({ page }) => {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const requestPath = url.pathname === "/" ? "/test/browser/fixture.html" : decodeURIComponent(url.pathname);
    const filePath = join(rootDir, requestPath.replace(/^\//, ""));
    try {
      const data = await readFile(filePath);
      response.writeHead(200, { "content-type": mimeType(filePath) });
      response.end(data);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });

  await new Promise<void>((resolveServer) => server.listen(0, resolveServer));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve smoke test server address.");
  }

  try {
    await page.goto(`http://127.0.0.1:${address.port}/test/browser/fixture.html`);
    const result = await page.evaluate(async () => {
      // @ts-expect-error set on window in the fixture module.
      return window.runSandboxSmoke();
    });
    expect(result.execute.exitCode).toBe(0);
    expect(result.execute.output).toContain("hello from pyodide smoke");
    expect(result.listing.map((entry: { path: string }) => entry.path)).toEqual([
      "/tmp/demo.py",
      "/tmp/output.txt",
    ]);
    expect(result.readback).toContain("hello from browser smoke");
    expect(result.outputText).toContain("hello from browser smoke");
    expect(result.downloadError).toBeNull();
  } finally {
    await new Promise<void>((resolveServer, rejectServer) => {
      server.close((error) => {
        if (error) {
          rejectServer(error);
          return;
        }
        resolveServer();
      });
    });
  }
});

test("stateful python preserves interpreter state while stateless mode does not", async ({ page }) => {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const requestPath = url.pathname === "/" ? "/test/browser/fixture.html" : decodeURIComponent(url.pathname);
    const filePath = join(rootDir, requestPath.replace(/^\//, ""));
    try {
      const data = await readFile(filePath);
      response.writeHead(200, { "content-type": mimeType(filePath) });
      response.end(data);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });

  await new Promise<void>((resolveServer) => server.listen(0, resolveServer));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve smoke test server address.");
  }

  try {
    await page.goto(`http://127.0.0.1:${address.port}/test/browser/fixture.html`);
    const stateful = await page.evaluate(async () => {
      // @ts-expect-error set on window in the fixture module.
      return window.runStatefulProbe(true);
    });
    expect(stateful.second.exitCode).toBe(0);
    expect(stateful.second.output).toContain("42");

    const stateless = await page.evaluate(async () => {
      // @ts-expect-error set on window in the fixture module.
      return window.runStatefulProbe(false);
    });
    expect(stateless.second.exitCode).toBe(1);
    expect(stateless.second.output).toContain("NameError");
  } finally {
    await new Promise<void>((resolveServer, rejectServer) => {
      server.close((error) => {
        if (error) {
          rejectServer(error);
          return;
        }
        resolveServer();
      });
    });
  }
});
