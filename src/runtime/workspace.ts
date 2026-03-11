import type { WorkspaceLimits } from "../types";
import { bytesFromBase64, base64FromBytes } from "../utils/buffer";
import {
  SandboxPathError,
  basename,
  directChildName,
  dirname,
  isParentPath,
  normalizeSandboxPath,
  withTrailingSlash,
} from "../utils/path";

export type WorkspaceNode = WorkspaceDirectoryNode | WorkspaceFileNode;

export interface WorkspaceDirectoryNode {
  kind: "directory";
  path: string;
  createdAt: string;
  modifiedAt: string;
}

export interface WorkspaceFileNode {
  kind: "file";
  path: string;
  createdAt: string;
  modifiedAt: string;
  content: Uint8Array;
}

export interface SerializedWorkspaceDirectoryNode {
  kind: "directory";
  path: string;
  createdAt: string;
  modifiedAt: string;
}

export interface SerializedWorkspaceFileNode {
  kind: "file";
  path: string;
  createdAt: string;
  modifiedAt: string;
  contentBase64: string;
}

export interface PersistedWorkspaceSnapshot {
  version: 1;
  nodes: Array<SerializedWorkspaceDirectoryNode | SerializedWorkspaceFileNode>;
}

export interface RuntimeEntry {
  kind: "directory" | "file";
  path: string;
  content?: Uint8Array;
}

function nowIso(): string {
  return new Date().toISOString();
}

function cloneNode(node: WorkspaceNode): WorkspaceNode {
  if (node.kind === "directory") {
    return { ...node };
  }
  return {
    ...node,
    content: new Uint8Array(node.content),
  };
}

export class WorkspaceTree {
  private readonly nodes = new Map<string, WorkspaceNode>();

  private constructor() {
    const timestamp = nowIso();
    this.nodes.set("/", {
      kind: "directory",
      path: "/",
      createdAt: timestamp,
      modifiedAt: timestamp,
    });
  }

  static empty(): WorkspaceTree {
    return new WorkspaceTree();
  }

  static fromPersisted(snapshot?: PersistedWorkspaceSnapshot): WorkspaceTree {
    const tree = WorkspaceTree.empty();
    if (!snapshot) {
      return tree;
    }
    for (const serialized of snapshot.nodes) {
      if (serialized.path === "/") {
        continue;
      }
      if (serialized.kind === "directory") {
        tree.nodes.set(serialized.path, { ...serialized });
        continue;
      }
      tree.nodes.set(serialized.path, {
        kind: "file",
        path: serialized.path,
        createdAt: serialized.createdAt,
        modifiedAt: serialized.modifiedAt,
        content: bytesFromBase64(serialized.contentBase64),
      });
    }
    return tree;
  }

  static fromRuntimeEntries(entries: RuntimeEntry[]): WorkspaceTree {
    const tree = WorkspaceTree.empty();
    for (const entry of entries) {
      if (entry.kind === "directory") {
        tree.ensureDirectory(entry.path);
      } else {
        tree.writeFile(entry.path, entry.content ?? new Uint8Array());
      }
    }
    return tree;
  }

  clone(): WorkspaceTree {
    const clone = WorkspaceTree.empty();
    clone.nodes.clear();
    for (const [path, node] of this.nodes.entries()) {
      clone.nodes.set(path, cloneNode(node));
    }
    return clone;
  }

  toPersisted(): PersistedWorkspaceSnapshot {
    return {
      version: 1,
      nodes: [...this.nodes.values()]
        .sort((left, right) => left.path.localeCompare(right.path))
        .map((node) => {
          if (node.kind === "directory") {
            return { ...node };
          }
          return {
            kind: "file" as const,
            path: node.path,
            createdAt: node.createdAt,
            modifiedAt: node.modifiedAt,
            contentBase64: base64FromBytes(node.content),
          };
        }),
    };
  }

  ensureDirectory(path: string): void {
    const normalized = normalizeSandboxPath(path);
    if (normalized === "/") {
      return;
    }
    const parent = dirname(normalized);
    this.ensureDirectory(parent);
    const existing = this.nodes.get(normalized);
    if (existing && existing.kind !== "directory") {
      throw new SandboxPathError(`Path ${normalized} is not a directory.`, "invalid_path");
    }
    if (!existing) {
      const timestamp = nowIso();
      this.nodes.set(normalized, {
        kind: "directory",
        path: normalized,
        createdAt: timestamp,
        modifiedAt: timestamp,
      });
    }
  }

  writeFile(path: string, content: Uint8Array): void {
    const normalized = normalizeSandboxPath(path);
    const parent = dirname(normalized);
    this.ensureDirectory(parent);
    const timestamp = nowIso();
    const previous = this.nodes.get(normalized);
    const createdAt = previous?.createdAt ?? timestamp;
    this.nodes.set(normalized, {
      kind: "file",
      path: normalized,
      createdAt,
      modifiedAt: timestamp,
      content: new Uint8Array(content),
    });
  }

  appendFile(path: string, content: Uint8Array): void {
    const normalized = normalizeSandboxPath(path);
    const existing = this.getFile(normalized, false);
    if (!existing) {
      this.writeFile(normalized, content);
      return;
    }
    const merged = new Uint8Array(existing.content.byteLength + content.byteLength);
    merged.set(existing.content);
    merged.set(content, existing.content.byteLength);
    this.writeFile(normalized, merged);
  }

  getFile(path: string, required = true): WorkspaceFileNode | null {
    const normalized = normalizeSandboxPath(path);
    const node = this.nodes.get(normalized);
    if (!node) {
      if (required) {
        throw new SandboxPathError(`File ${normalized} not found.`, "file_not_found");
      }
      return null;
    }
    if (node.kind !== "file") {
      throw new SandboxPathError(`Path ${normalized} is a directory.`, "is_directory");
    }
    return node;
  }

  hasPath(path: string): boolean {
    return this.nodes.has(normalizeSandboxPath(path));
  }

  listDirectory(path: string): WorkspaceNode[] {
    const normalized = normalizeSandboxPath(path);
    const node = this.nodes.get(normalized);
    if (!node) {
      throw new SandboxPathError(`Directory ${normalized} not found.`, "file_not_found");
    }
    if (node.kind !== "directory") {
      throw new SandboxPathError(`Path ${normalized} is not a directory.`, "invalid_path");
    }
    const directChildren: WorkspaceNode[] = [];
    for (const candidate of this.nodes.values()) {
      if (candidate.path === normalized) {
        continue;
      }
      const childName = directChildName(normalized, candidate.path);
      if (childName) {
        directChildren.push(candidate);
      }
    }
    return directChildren.sort((left, right) => left.path.localeCompare(right.path));
  }

  entries(): WorkspaceNode[] {
    return [...this.nodes.values()].sort((left, right) => left.path.localeCompare(right.path));
  }

  runtimeEntries(): RuntimeEntry[] {
    return this.entries().map((node) => {
      if (node.kind === "directory") {
        return {
          kind: "directory" as const,
          path: node.path,
        };
      }
      return {
        kind: "file" as const,
        path: node.path,
        content: new Uint8Array(node.content),
      };
    });
  }

  validateLimits(limits: WorkspaceLimits): void {
    let workspaceSize = 0;
    for (const node of this.nodes.values()) {
      if (node.kind !== "file") {
        continue;
      }
      if (node.content.byteLength > limits.maxFileBytes) {
        throw new Error(`File ${node.path} exceeds maxFileBytes.`);
      }
      workspaceSize += node.content.byteLength;
    }
    if (workspaceSize > limits.maxWorkspaceBytes) {
      throw new Error("Workspace exceeds maxWorkspaceBytes.");
    }
  }

  removePrefix(prefix: string): void {
    const normalized = normalizeSandboxPath(prefix);
    if (normalized === "/") {
      this.nodes.clear();
      const timestamp = nowIso();
      this.nodes.set("/", {
        kind: "directory",
        path: "/",
        createdAt: timestamp,
        modifiedAt: timestamp,
      });
      return;
    }
    for (const path of [...this.nodes.keys()]) {
      if (path === normalized || isParentPath(normalized, path)) {
        this.nodes.delete(path);
      }
    }
  }

  fileInfoPath(node: WorkspaceNode): string {
    if (node.kind === "directory") {
      return withTrailingSlash(node.path);
    }
    return node.path;
  }

  fileSize(node: WorkspaceNode): number | undefined {
    if (node.kind === "directory") {
      return undefined;
    }
    return node.content.byteLength;
  }

  childName(path: string): string {
    return basename(path);
  }
}
