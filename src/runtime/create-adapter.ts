import type {
  BrowserWasmSandboxResolvedOptions,
  ResolvedPersistenceMode,
} from "../types";
import type { WorkspaceAdapter } from "./adapter";
import { IndexedDbWorkspaceAdapter } from "./indexeddb-adapter";
import { MemoryWorkspaceAdapter } from "./memory-adapter";
import { OpfsWorkspaceAdapter } from "./opfs-adapter";

function hasOpfs(): boolean {
  return typeof navigator !== "undefined" && !!navigator.storage?.getDirectory;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function createPersistentAdapter(id: string): WorkspaceAdapter {
  if (hasOpfs()) {
    return new OpfsWorkspaceAdapter(id);
  }
  if (hasIndexedDb()) {
    return new IndexedDbWorkspaceAdapter(id);
  }
  throw new Error("Persistent mode requires OPFS or IndexedDB support.");
}

export function createWorkspaceAdapter(
  options: BrowserWasmSandboxResolvedOptions,
): WorkspaceAdapter {
  if (options.persistence === "memory") {
    return new MemoryWorkspaceAdapter();
  }
  if (options.persistence === "persistent") {
    return createPersistentAdapter(options.id);
  }
  if (hasOpfs()) {
    return new OpfsWorkspaceAdapter(options.id);
  }
  if (hasIndexedDb()) {
    return new IndexedDbWorkspaceAdapter(options.id);
  }
  return new MemoryWorkspaceAdapter();
}

export function resolvedPersistenceMode(adapter: WorkspaceAdapter): ResolvedPersistenceMode {
  return adapter.mode;
}
