/// <reference lib="webworker" />

import { mountEntries, snapshotEntries } from "./fs-shared";
import type { WorkerRequest, WorkerResponse } from "./messages";

declare const self: DedicatedWorkerGlobalScope;

type BusyboxModule = {
  FS: any;
  callMain: (args: string[]) => number;
};

type BusyboxFactory = (options: Record<string, unknown>) => Promise<BusyboxModule>;

let busyboxFactory: BusyboxFactory | null = null;
let busyboxWasmUrl = "";

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function isExitStatusError(error: unknown): error is { status: number } {
  return !!error && typeof error === "object" && "status" in error;
}

async function initialize(request: Extract<WorkerRequest, { type: "init" }>): Promise<void> {
  if (!request.payload.busyboxModuleUrl || !request.payload.busyboxWasmUrl) {
    throw new Error("Shell worker requires busyboxModuleUrl and busyboxWasmUrl.");
  }
  const busyboxModule = await import(/* @vite-ignore */ request.payload.busyboxModuleUrl);
  busyboxFactory = busyboxModule.default as BusyboxFactory;
  busyboxWasmUrl = request.payload.busyboxWasmUrl;
}

async function execute(
  request: Extract<WorkerRequest, { type: "execute" }>,
): Promise<WorkerResponse> {
  if (!busyboxFactory) {
    throw new Error("Shell worker is not initialized.");
  }
  const stdout: string[] = [];
  const stderr: string[] = [];
  const stdinBytes = request.payload.stdin ?? null;
  let stdinIndex = 0;
  const module = await busyboxFactory({
    noInitialRun: true,
    noExitRuntime: true,
    thisProgram: "busybox",
    locateFile(path: string) {
      if (path.endsWith(".wasm")) {
        return busyboxWasmUrl;
      }
      return path;
    },
    print(text: string) {
      stdout.push(text);
    },
    printErr(text: string) {
      stderr.push(text);
    },
    stdin() {
      if (!stdinBytes || stdinIndex >= stdinBytes.byteLength) {
        return null;
      }
      const byte = stdinBytes[stdinIndex];
      stdinIndex += 1;
      return byte;
    },
  });

  mountEntries(module.FS, request.payload.entries);
  let exitCode = 0;
  try {
    exitCode = request.payload.argv?.length
      ? module.callMain(["busybox", ...request.payload.argv])
      : module.callMain(["busybox", "sh", "-c", request.payload.command ?? ""]);
  } catch (error) {
    if (isExitStatusError(error)) {
      exitCode = error.status;
    } else {
      throw error;
    }
  }

  return {
    id: request.id,
    type: "result",
    payload: {
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
      exitCode,
      entries: snapshotEntries(module.FS),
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
