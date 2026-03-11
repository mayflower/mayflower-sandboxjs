import type { WorkspaceAdapter } from "./adapter";
import type { PersistedWorkspaceSnapshot } from "./workspace";

export class MemoryWorkspaceAdapter implements WorkspaceAdapter {
  readonly mode = "memory" as const;

  private snapshot: PersistedWorkspaceSnapshot | undefined;

  async load(): Promise<PersistedWorkspaceSnapshot | undefined> {
    return this.snapshot;
  }

  async save(snapshot: PersistedWorkspaceSnapshot): Promise<void> {
    this.snapshot = snapshot;
  }

  async clear(): Promise<void> {
    this.snapshot = undefined;
  }

  async close(): Promise<void> {}
}
