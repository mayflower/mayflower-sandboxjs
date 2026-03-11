import type {
  ExecuteResponse,
  FileDownloadResponse,
  FileOperationError,
  FileUploadResponse,
} from "deepagents";

export type {
  ExecuteResponse,
  FileDownloadResponse,
  FileOperationError,
  FileUploadResponse,
};

export type PersistenceMode = "memory" | "persistent" | "auto";

export type ResolvedPersistenceMode = "memory" | "opfs" | "indexeddb";

export interface BrowserWasmSandboxOptions {
  id?: string;
  persistence?: PersistenceMode;
  allowNetwork?: boolean;
  statefulPython?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
  maxFileBytes?: number;
  maxWorkspaceBytes?: number;
  assetBaseUrl?: string;
  debug?: boolean;
  logger?: (event: SandboxEvent) => void;
}

export interface BrowserWasmSandboxResolvedOptions {
  id: string;
  persistence: PersistenceMode;
  allowNetwork: boolean;
  statefulPython: boolean;
  timeoutMs: number;
  maxOutputBytes: number;
  maxFileBytes: number;
  maxWorkspaceBytes: number;
  assetBaseUrl?: string;
  debug: boolean;
  logger?: (event: SandboxEvent) => void;
}

export type SandboxEvent =
  | {
      type: "init";
      persistenceMode: ResolvedPersistenceMode;
    }
  | {
      type: "execute:start" | "execute:finish";
      command: string;
      route: "python" | "shell" | "mixed";
      durationMs?: number;
      exitCode?: number | null;
    }
  | {
      type: "worker:respawn";
      worker: "python" | "shell";
      reason: string;
    };

export interface AssetUrls {
  busyboxModuleUrl: string;
  busyboxWasmUrl: string;
  pyodideModuleUrl: string;
  pyodideIndexUrl: string;
}

export interface FileTransferResult {
  path: string;
  error: FileOperationError | null;
}

export interface DownloadTransferResult extends FileTransferResult {
  content: Uint8Array | null;
}

export interface WorkspaceLimits {
  maxFileBytes: number;
  maxWorkspaceBytes: number;
}

export interface NormalizedExecuteResult extends ExecuteResponse {
  stdout: string;
  stderr: string;
}

export type DeepagentsUploadResponse = FileUploadResponse;
export type DeepagentsDownloadResponse = FileDownloadResponse;
