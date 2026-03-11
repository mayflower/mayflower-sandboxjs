import type { WorkspaceAdapter } from "./adapter";
import type { PersistedWorkspaceSnapshot } from "./workspace";

const DB_NAME = "mayflower-sandboxjs";
const STORE_NAME = "workspaces";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
  });
}

export class IndexedDbWorkspaceAdapter implements WorkspaceAdapter {
  readonly mode = "indexeddb" as const;

  private databasePromise?: Promise<IDBDatabase>;

  constructor(private readonly key: string) {}

  private get database(): Promise<IDBDatabase> {
    this.databasePromise ??= openDatabase();
    return this.databasePromise;
  }

  async load(): Promise<PersistedWorkspaceSnapshot | undefined> {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(this.key);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result as PersistedWorkspaceSnapshot | undefined);
    });
  }

  async save(snapshot: PersistedWorkspaceSnapshot): Promise<void> {
    const database = await this.database;
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(snapshot, this.key);
      tx.onerror = () => reject(tx.error);
      tx.oncomplete = () => resolve();
    });
  }

  async clear(): Promise<void> {
    const database = await this.database;
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(this.key);
      tx.onerror = () => reject(tx.error);
      tx.oncomplete = () => resolve();
    });
  }

  async close(): Promise<void> {
    const database = await this.database;
    database.close();
    this.databasePromise = undefined;
  }
}
