import type { WorkspaceAdapter } from "./adapter";
import type { PersistedWorkspaceSnapshot } from "./workspace";

const FILE_NAME = "workspace.json";

function hasOpfs(): boolean {
  return typeof navigator !== "undefined" && !!navigator.storage?.getDirectory;
}

export class OpfsWorkspaceAdapter implements WorkspaceAdapter {
  readonly mode = "opfs" as const;

  constructor(private readonly key: string) {
    if (!hasOpfs()) {
      throw new Error("OPFS is not available in this browser.");
    }
  }

  private async fileHandle(): Promise<FileSystemFileHandle> {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("mayflower-sandboxjs", { create: true });
    return directory.getFileHandle(`${this.key}-${FILE_NAME}`, { create: true });
  }

  async load(): Promise<PersistedWorkspaceSnapshot | undefined> {
    try {
      const handle = await this.fileHandle();
      const file = await handle.getFile();
      if (!file.size) {
        return undefined;
      }
      return JSON.parse(await file.text()) as PersistedWorkspaceSnapshot;
    } catch {
      return undefined;
    }
  }

  async save(snapshot: PersistedWorkspaceSnapshot): Promise<void> {
    const handle = await this.fileHandle();
    const writable = await handle.createWritable();
    await writable.write(JSON.stringify(snapshot));
    await writable.close();
  }

  async clear(): Promise<void> {
    const handle = await this.fileHandle();
    const writable = await handle.createWritable();
    await writable.write("");
    await writable.close();
  }

  async close(): Promise<void> {}
}
