import type { RuntimeEntry } from "../runtime/workspace";

export interface PythonCodeRequest {
  kind: "code";
  code: string;
  argv: string[];
  cwd: string;
}

export interface PythonScriptRequest {
  kind: "script";
  path: string;
  argv: string[];
  cwd: string;
}

export interface PythonModuleRequest {
  kind: "module";
  module: string;
  argv: string[];
  cwd: string;
}

export type PythonExecutionRequest =
  | PythonCodeRequest
  | PythonScriptRequest
  | PythonModuleRequest;

export interface WorkerInitPayload {
  allowNetwork: boolean;
  debug: boolean;
  pyodideModuleUrl?: string;
  pyodideIndexUrl?: string;
  busyboxModuleUrl?: string;
  busyboxWasmUrl?: string;
}

export interface WorkerExecutionPayload {
  command?: string;
  argv?: string[];
  python?: PythonExecutionRequest;
  entries: RuntimeEntry[];
  stdin?: Uint8Array | null;
}

export type WorkerRequest =
  | {
      id: string;
      type: "init";
      payload: WorkerInitPayload;
    }
  | {
      id: string;
      type: "execute";
      payload: WorkerExecutionPayload;
    }
  | {
      id: string;
      type: "reset";
    };

export interface WorkerExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  entries: RuntimeEntry[];
}

export type WorkerResponse =
  | {
      id: string;
      type: "ready";
    }
  | {
      id: string;
      type: "result";
      payload: WorkerExecutionResult;
    }
  | {
      id: string;
      type: "error";
      error: string;
    };
