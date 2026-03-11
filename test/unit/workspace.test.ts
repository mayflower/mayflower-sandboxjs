import { describe, expect, it } from "vitest";

import { createWorkspaceAdapter } from "../../src/runtime/create-adapter";
import { WorkspaceManager } from "../../src/runtime/adapter";
import { WorkspaceTree } from "../../src/runtime/workspace";
import { utf8ToBytes } from "../../src/utils/buffer";

describe("WorkspaceTree", () => {
  it("writes files, creates directories, and round-trips persisted snapshots", () => {
    const tree = WorkspaceTree.empty();
    tree.writeFile("/tmp/hello.txt", utf8ToBytes("hello"));
    const listed = tree.listDirectory("/tmp");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.path).toBe("/tmp/hello.txt");

    const restored = WorkspaceTree.fromPersisted(tree.toPersisted());
    expect(restored.getFile("/tmp/hello.txt")?.content).toEqual(utf8ToBytes("hello"));
  });
});

describe("workspace adapter selection", () => {
  it("falls back to indexeddb for auto mode when opfs is unavailable", async () => {
    const adapter = createWorkspaceAdapter({
      id: "test",
      persistence: "auto",
      allowNetwork: false,
      statefulPython: true,
      timeoutMs: 60_000,
      maxOutputBytes: 1024,
      maxFileBytes: 1024,
      maxWorkspaceBytes: 4096,
      debug: false,
    });
    expect(adapter.mode).toBe("indexeddb");

    const manager = new WorkspaceManager({
      adapter,
      maxFileBytes: 1024,
      maxWorkspaceBytes: 4096,
    });
    await manager.initialize();
    const tree = manager.cloneTree();
    tree.writeFile("/tmp/demo.txt", utf8ToBytes("demo"));
    await manager.replaceTree(tree);
    const loaded = manager.cloneTree();
    expect(loaded.getFile("/tmp/demo.txt")?.content).toEqual(utf8ToBytes("demo"));
    await manager.close();
  });
});
