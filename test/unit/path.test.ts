import { describe, expect, it } from "vitest";

import { dirname, normalizeSandboxPath } from "../../src/utils/path";

describe("normalizeSandboxPath", () => {
  it("normalizes absolute POSIX paths", () => {
    expect(normalizeSandboxPath("/tmp//hello/./world")).toBe("/tmp/hello/world");
    expect(dirname("/tmp/hello/world.txt")).toBe("/tmp/hello");
  });

  it("rejects traversal and windows paths", () => {
    expect(() => normalizeSandboxPath("/tmp/../secret")).toThrow();
    expect(() => normalizeSandboxPath("C:\\temp\\file.txt")).toThrow();
    expect(() => normalizeSandboxPath("relative.txt")).toThrow();
  });
});
