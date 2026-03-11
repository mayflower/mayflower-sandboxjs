/// <reference lib="webworker" />

import { mountEntries, snapshotEntries } from "./fs-shared";
import type { WorkerRequest, WorkerResponse } from "./messages";
import type { RuntimeEntry } from "../runtime/workspace";

declare const self: DedicatedWorkerGlobalScope;

let pyodide: any = null;
let allowNetwork = false;
let debugEnabled = false;
let originalFetch = globalThis.fetch?.bind(globalThis);
let syncedWorkspacePaths = new Set<string>();

function createStreamHandler(buffer: { value: string }, decoder: TextDecoder): { write: (chunk: Uint8Array) => number } {
  return {
    write(chunk: Uint8Array) {
      buffer.value += decoder.decode(chunk, { stream: true });
      return chunk.byteLength;
    },
  };
}

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function blockNetworkGlobals(): void {
  if (allowNetwork) {
    return;
  }
  const blocked = async () => {
    throw new Error("Network access is disabled in mayflower-sandboxjs.");
  };
  globalThis.fetch = blocked as typeof fetch;
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    configurable: true,
    writable: true,
    value: class BlockedXmlHttpRequest {
      constructor() {
        throw new Error("XMLHttpRequest is disabled in mayflower-sandboxjs.");
      }
    },
  });
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    writable: true,
    value: class BlockedWebSocket {
      constructor() {
        throw new Error("WebSocket is disabled in mayflower-sandboxjs.");
      }
    },
  });
}

async function hardenPythonRuntime(): Promise<void> {
  if (allowNetwork) {
    return;
  }
  await pyodide.runPythonAsync(`
import sys
import types

def _mayflower_network_blocked(*args, **kwargs):
    raise RuntimeError("Network access is disabled in mayflower-sandboxjs.")

micropip_stub = types.ModuleType("micropip")
micropip_stub.install = _mayflower_network_blocked
sys.modules["micropip"] = micropip_stub

try:
    import pyodide.http as _pyodide_http
    async def _blocked_pyfetch(*args, **kwargs):
        raise RuntimeError("Network access is disabled in mayflower-sandboxjs.")
    _pyodide_http.pyfetch = _blocked_pyfetch
    _pyodide_http.open_url = _mayflower_network_blocked
except Exception:
    pass
`);
}

async function initialize(request: Extract<WorkerRequest, { type: "init" }>): Promise<void> {
  allowNetwork = request.payload.allowNetwork;
  debugEnabled = request.payload.debug;
  const pyodideModuleUrl = request.payload.pyodideModuleUrl;
  if (!pyodideModuleUrl || !request.payload.pyodideIndexUrl) {
    throw new Error("Python worker requires pyodideModuleUrl and pyodideIndexUrl.");
  }
  const pyodideModule = await import(/* @vite-ignore */ pyodideModuleUrl);
  pyodide = await pyodideModule.loadPyodide({
    indexURL: request.payload.pyodideIndexUrl,
  });
  blockNetworkGlobals();
  await hardenPythonRuntime();
}

function removePath(path: string): void {
  try {
    const stat = pyodide.FS.stat(path);
    if (pyodide.FS.isDir(stat.mode)) {
      pyodide.FS.rmdir(path);
      return;
    }
    pyodide.FS.unlink(path);
  } catch {}
}

function syncWorkspace(entries: RuntimeEntry[]): void {
  const nextPaths = new Set(
    entries
      .map((entry) => entry.path)
      .filter((path) => path !== "/"),
  );

  const removals = [...syncedWorkspacePaths]
    .filter((path) => !nextPaths.has(path))
    .sort((left, right) => right.length - left.length);
  for (const path of removals) {
    removePath(path);
    syncedWorkspacePaths.delete(path);
  }

  mountEntries(pyodide.FS, entries);
  syncedWorkspacePaths = nextPaths;
}

async function execute(
  request: Extract<WorkerRequest, { type: "execute" }>,
): Promise<WorkerResponse> {
  if (!pyodide) {
    throw new Error("Python worker is not initialized.");
  }
  if (!request.payload.python) {
    throw new Error("Python worker received a non-python execute request.");
  }
  syncWorkspace(request.payload.entries);
  await pyodide.runPythonAsync("import importlib; importlib.invalidate_caches()");
  if (debugEnabled) {
    console.log("[python.worker] starting execution", request.payload.python.kind);
  }

  const stdinText = request.payload.stdin ? new TextDecoder().decode(request.payload.stdin) : "";
  const stdoutBuffer = { value: "" };
  const stderrBuffer = { value: "" };
  const decoder = new TextDecoder();
  pyodide.setStdout(createStreamHandler(stdoutBuffer, decoder));
  pyodide.setStderr(createStreamHandler(stderrBuffer, decoder));
  pyodide.globals.set("mayflower_request_json", JSON.stringify(request.payload.python));
  pyodide.globals.set("mayflower_stdin", stdinText);

  const executionResult = await pyodide.runPythonAsync(`
import contextlib
import io
import json
import os
import runpy
import sys
import traceback

_request = json.loads(mayflower_request_json)
_stdin = io.StringIO(mayflower_stdin)
_previous_stdin = sys.stdin
sys.stdin = _stdin
_exit_code = 0

try:
    cwd = _request["cwd"]
    os.makedirs(cwd, exist_ok=True)
    os.chdir(cwd)
    sys.argv = list(_request["argv"])
    if _request["kind"] == "code":
        _globals = globals()
        exec(_request["code"], _globals, _globals)
    elif _request["kind"] == "script":
        runpy.run_path(_request["path"], run_name="__main__")
    else:
        runpy.run_module(_request["module"], run_name="__main__", alter_sys=True)
except SystemExit as exc:
    if isinstance(exc.code, int):
        _exit_code = exc.code
    elif exc.code is None:
        _exit_code = 0
    else:
        _exit_code = 1
        print(str(exc.code), file=sys.stderr)
except Exception:
    _exit_code = 1
    traceback.print_exc()
finally:
    sys.stdin = _previous_stdin

{
    "exitCode": _exit_code,
}
`);
  if (debugEnabled) {
    console.log("[python.worker] finished execution wrapper");
  }
  const result = executionResult.toJs ? executionResult.toJs() : executionResult;
  pyodide.globals.delete("mayflower_request_json");
  pyodide.globals.delete("mayflower_stdin");
  executionResult.destroy?.();
  return {
    id: request.id,
    type: "result",
    payload: {
      stdout: stdoutBuffer.value,
      stderr: stderrBuffer.value,
      exitCode: result.exitCode ?? 0,
      entries: snapshotEntries(pyodide.FS),
    },
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    const request = event.data;
    if (request.type === "init") {
      await initialize(request);
      post({
        id: request.id,
        type: "ready",
      });
      return;
    }
    if (request.type === "reset") {
      for (const path of [...syncedWorkspacePaths].sort((left, right) => right.length - left.length)) {
        removePath(path);
      }
      syncedWorkspacePaths = new Set<string>();
      post({
        id: request.id,
        type: "ready",
      });
      return;
    }
    post(await execute(request));
  } catch (error) {
    post({
      id: event.data.id,
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
