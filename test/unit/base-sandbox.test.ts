import { describe, expect, it } from "vitest";
import type { ExecuteResponse, FileDownloadResponse, FileUploadResponse } from "deepagents";

import { BaseSandbox } from "../../src/deepagents-compat";

class FakeSandbox extends BaseSandbox {
  readonly id = "fake";
  private readonly files = new Map<string, Uint8Array>([
    ["/tmp/existing.txt", new TextEncoder().encode("line one\nline two\nline three")],
  ]);

  async execute(command: string): Promise<ExecuteResponse> {
    if (command.includes("-maxdepth 1")) {
      return {
        output: "12\t1710000000\tf\t/tmp/existing.txt\n0\t1710000001\td\t/tmp/subdir",
        exitCode: 0,
        truncated: false,
      };
    }
    if (command.includes("awk 'NR >=")) {
      return {
        output: "     1\tline one\n     2\tline two",
        exitCode: 0,
        truncated: false,
      };
    }
    if (command.includes("grep -rHnF")) {
      return {
        output: "/tmp/existing.txt:2:line two",
        exitCode: 0,
        truncated: false,
      };
    }
    if (command.includes("find '/tmp' -not -path '/tmp'")) {
      return {
        output: "12\t1710000000\tf\t/tmp/existing.txt\n0\t1710000001\td\t/tmp/subdir\n4\t1710000002\tf\t/tmp/subdir/nested.ts",
        exitCode: 0,
        truncated: false,
      };
    }
    return {
      output: "",
      exitCode: 0,
      truncated: false,
    };
  }

  async uploadFiles(files: Array<[string, Uint8Array]>): Promise<FileUploadResponse[]> {
    return files.map(([path, content]) => {
      this.files.set(path, content);
      return { path, error: null };
    });
  }

  async downloadFiles(paths: string[]): Promise<FileDownloadResponse[]> {
    return paths.map((path) => {
      const content = this.files.get(path);
      return {
        path,
        content: content ? new Uint8Array(content) : null,
        error: content ? null : "file_not_found",
      };
    });
  }
}

describe("BaseSandbox compatibility layer", () => {
  it("provides ls/read/grep/glob behavior compatible with deepagents", async () => {
    const sandbox = new FakeSandbox();

    const listing = await sandbox.lsInfo("/tmp");
    expect(listing.map((entry) => entry.path)).toEqual(["/tmp/existing.txt", "/tmp/subdir/"]);

    const read = await sandbox.read("/tmp/existing.txt", 0, 2);
    expect(read).toContain("line one");
    expect(read).toContain("line two");

    const grep = await sandbox.grepRaw("line two", "/tmp");
    expect(grep).toEqual([{ path: "/tmp/existing.txt", line: 2, text: "line two" }]);

    const glob = await sandbox.globInfo("**/*.ts", "/tmp");
    expect(glob).toEqual([
      {
        path: "subdir/nested.ts",
        is_dir: false,
        size: 4,
        modified_at: new Date(1710000002 * 1000).toISOString(),
      },
    ]);
  });

  it("provides write/edit semantics through upload/download", async () => {
    const sandbox = new FakeSandbox();

    const write = await sandbox.write("/tmp/new.txt", "hello");
    expect(write.error).toBeUndefined();

    const duplicateWrite = await sandbox.write("/tmp/new.txt", "nope");
    expect(duplicateWrite.error).toContain("already exists");

    const edit = await sandbox.edit("/tmp/new.txt", "hello", "updated");
    expect(edit.occurrences).toBe(1);

    const edited = await sandbox.readRaw("/tmp/new.txt");
    expect(edited.content.join("\n")).toBe("updated");
  });
});
