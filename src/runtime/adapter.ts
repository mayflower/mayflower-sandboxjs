import type { ResolvedPersistenceMode, WorkspaceLimits } from "../types";
import { PersistedWorkspaceSnapshot, WorkspaceTree } from "./workspace";

export interface WorkspaceAdapter {
  readonly mode: ResolvedPersistenceMode;
  load(): Promise<PersistedWorkspaceSnapshot | undefined>;
  save(snapshot: PersistedWorkspaceSnapshot): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;
}

export interface WorkspaceManagerOptions extends WorkspaceLimits {
  adapter: WorkspaceAdapter;
}

export class WorkspaceManager {
  private tree = WorkspaceTree.empty();

  constructor(private readonly options: WorkspaceManagerOptions) {}

  async initialize(): Promise<void> {
    const snapshot = await this.options.adapter.load();
    this.tree = WorkspaceTree.fromPersisted(snapshot);
    this.tree.validateLimits(this.options);
  }

  get mode(): ResolvedPersistenceMode {
    return this.options.adapter.mode;
  }

  cloneTree(): WorkspaceTree {
    return this.tree.clone();
  }

  runtimeEntries() {
    return this.tree.runtimeEntries();
  }

  async replaceTree(nextTree: WorkspaceTree): Promise<void> {
    nextTree.validateLimits(this.options);
    this.tree = nextTree;
    await this.options.adapter.save(nextTree.toPersisted());
  }

  async clear(): Promise<void> {
    this.tree = WorkspaceTree.empty();
    await this.options.adapter.clear();
  }

  async close(): Promise<void> {
    await this.options.adapter.close();
  }
}
