import type {
  EditResult,
  ExecuteResponse,
  FileData,
  FileDownloadResponse,
  FileInfo,
  FileUploadResponse,
  GrepMatch,
  WriteResult,
} from "deepagents";

const STAT_C_SCRIPT =
  "for f; do if [ -d \"$f\" ]; then t=d; elif [ -L \"$f\" ]; then t=l; else t=f; fi; sz=$(stat -c %s \"$f\" 2>/dev/null) || continue; mt=$(stat -c %Y \"$f\" 2>/dev/null) || continue; printf \"%s\\t%s\\t%s\\t%s\\n\" \"$sz\" \"$mt\" \"$t\" \"$f\"; done";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function globToPathRegex(pattern: string): RegExp {
  let regex = "^";
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 2;
        if (pattern[index] === "/") {
          regex += "(.*/)?";
          index += 1;
        } else {
          regex += ".*";
        }
      } else {
        regex += "[^/]*";
        index += 1;
      }
      continue;
    }
    if (char === "?") {
      regex += "[^/]";
      index += 1;
      continue;
    }
    if (char === "[") {
      let end = index + 1;
      while (end < pattern.length && pattern[end] !== "]") {
        end += 1;
      }
      regex += pattern.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (".+^${}()|\\".includes(char)) {
      regex += `\\${char}`;
      index += 1;
      continue;
    }
    regex += char;
    index += 1;
  }
  regex += "$";
  return new RegExp(regex);
}

function parseStatLine(line: string): {
  size: number;
  mtime: number;
  isDir: boolean;
  fullPath: string;
} | null {
  const firstTab = line.indexOf("\t");
  const secondTab = line.indexOf("\t", firstTab + 1);
  const thirdTab = line.indexOf("\t", secondTab + 1);
  if (firstTab === -1 || secondTab === -1 || thirdTab === -1) {
    return null;
  }
  const size = parseInt(line.slice(0, firstTab), 10);
  const mtime = parseInt(line.slice(firstTab + 1, secondTab), 10);
  if (Number.isNaN(size) || Number.isNaN(mtime)) {
    return null;
  }
  const fileType = line.slice(secondTab + 1, thirdTab);
  return {
    size,
    mtime,
    isDir: fileType === "d" || fileType === "directory" || fileType.startsWith("d"),
    fullPath: line.slice(thirdTab + 1),
  };
}

function buildLsCommand(dirPath: string): string {
  const quotedPath = shellQuote(dirPath);
  const findBase = `find ${quotedPath} -maxdepth 1 -not -path ${quotedPath}`;
  return `if find /dev/null -maxdepth 0 -printf '' 2>/dev/null; then ${findBase} -printf '%s\\t%T@\\t%y\\t%p\\n' 2>/dev/null; elif stat -c %s /dev/null >/dev/null 2>&1; then ${findBase} -exec sh -c '${STAT_C_SCRIPT}' _ {} +; else ${findBase} -exec stat -f '%z\t%m\t%Sp\t%N' {} + 2>/dev/null; fi || true`;
}

function buildFindCommand(searchPath: string): string {
  const quotedPath = shellQuote(searchPath);
  const findBase = `find ${quotedPath} -not -path ${quotedPath}`;
  return `if find /dev/null -maxdepth 0 -printf '' 2>/dev/null; then ${findBase} -printf '%s\\t%T@\\t%y\\t%p\\n' 2>/dev/null; elif stat -c %s /dev/null >/dev/null 2>&1; then ${findBase} -exec sh -c '${STAT_C_SCRIPT}' _ {} +; else ${findBase} -exec stat -f '%z\t%m\t%Sp\t%N' {} + 2>/dev/null; fi || true`;
}

function buildReadCommand(filePath: string, offset: number, limit: number): string {
  const quotedPath = shellQuote(filePath);
  const safeOffset = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 999999999) : 999999999;
  const start = safeOffset + 1;
  const end = safeOffset + safeLimit;
  return [
    `if [ ! -f ${quotedPath} ]; then echo "Error: File not found"; exit 1; fi`,
    `if [ ! -s ${quotedPath} ]; then echo "System reminder: File exists but has empty contents"; exit 0; fi`,
    `awk 'NR >= ${start} && NR <= ${end} { printf "%6d\\t%s\\n", NR, $0 }' ${quotedPath}`,
  ].join("; ");
}

function buildGrepCommand(pattern: string, searchPath: string, globPattern?: string | null): string {
  const escapedPattern = shellQuote(pattern);
  const escapedSearchPath = shellQuote(searchPath);
  if (globPattern) {
    return `find ${escapedSearchPath} -type f -name ${shellQuote(globPattern)} -exec grep -HnF -e ${escapedPattern} {} + 2>/dev/null || true`;
  }
  return `grep -rHnF -e ${escapedPattern} ${escapedSearchPath} 2>/dev/null || true`;
}

export abstract class BaseSandbox {
  abstract readonly id: string;
  abstract execute(command: string): Promise<ExecuteResponse> | ExecuteResponse;
  abstract uploadFiles(files: Array<[string, Uint8Array]>): Promise<FileUploadResponse[]> | FileUploadResponse[];
  abstract downloadFiles(paths: string[]): Promise<FileDownloadResponse[]> | FileDownloadResponse[];

  async lsInfo(path: string): Promise<FileInfo[]> {
    const command = buildLsCommand(path);
    const result = await this.execute(command);
    return result.output
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(parseStatLine)
      .filter((entry): entry is NonNullable<typeof entry> => !!entry)
      .map((entry) => ({
        path: entry.isDir ? `${entry.fullPath}/` : entry.fullPath,
        is_dir: entry.isDir,
        size: entry.size,
        modified_at: new Date(entry.mtime * 1000).toISOString(),
      }));
  }

  async read(filePath: string, offset = 0, limit = 500): Promise<string> {
    if (limit === 0) {
      return "";
    }
    const result = await this.execute(buildReadCommand(filePath, offset, limit));
    if (result.exitCode !== 0) {
      return `Error: File '${filePath}' not found`;
    }
    return result.output;
  }

  async readRaw(filePath: string): Promise<FileData> {
    const [result] = await this.downloadFiles([filePath]);
    if (result.error || !result.content) {
      throw new Error(`File '${filePath}' not found`);
    }
    const now = new Date().toISOString();
    return {
      content: new TextDecoder().decode(result.content).split("\n"),
      created_at: now,
      modified_at: now,
    };
  }

  async grepRaw(pattern: string, path = "/", glob: string | null = null): Promise<GrepMatch[] | string> {
    const output = (await this.execute(buildGrepCommand(pattern, path, glob))).output.trim();
    if (!output) {
      return [];
    }
    return output
      .split("\n")
      .map((line) => {
        const parts = line.split(":");
        if (parts.length < 3) {
          return null;
        }
        const lineNumber = Number.parseInt(parts[1] ?? "", 10);
        if (Number.isNaN(lineNumber)) {
          return null;
        }
        return {
          path: parts[0] ?? "",
          line: lineNumber,
          text: parts.slice(2).join(":"),
        };
      })
      .filter((entry): entry is GrepMatch => !!entry);
  }

  async globInfo(pattern: string, path = "/"): Promise<FileInfo[]> {
    const result = await this.execute(buildFindCommand(path));
    const regex = globToPathRegex(pattern);
    const basePath = path.endsWith("/") ? path.slice(0, -1) : path;
    return result.output
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(parseStatLine)
      .filter((entry): entry is NonNullable<typeof entry> => !!entry)
      .map((entry) => {
        const relPath = entry.fullPath.startsWith(`${basePath}/`)
          ? entry.fullPath.slice(basePath.length + 1)
          : entry.fullPath;
        return {
          relPath,
          entry,
        };
      })
      .filter(({ relPath }) => regex.test(relPath))
      .map(({ relPath, entry }) => ({
        path: relPath,
        is_dir: entry.isDir,
        size: entry.size,
        modified_at: new Date(entry.mtime * 1000).toISOString(),
      }));
  }

  async write(filePath: string, content: string): Promise<WriteResult> {
    try {
      const [existing] = await this.downloadFiles([filePath]);
      if (existing.content !== null && existing.error === null) {
        return {
          error: `Cannot write to ${filePath} because it already exists. Read and then make an edit, or write to a new path.`,
        };
      }
    } catch {}
    const [result] = await this.uploadFiles([[filePath, new TextEncoder().encode(content)]]);
    if (result.error) {
      return {
        error: `Failed to write to ${filePath}: ${result.error}`,
      };
    }
    return {
      path: filePath,
      filesUpdate: null,
    };
  }

  async edit(filePath: string, oldString: string, newString: string, replaceAll = false): Promise<EditResult> {
    const [existing] = await this.downloadFiles([filePath]);
    if (existing.error || !existing.content) {
      return {
        error: `Error: File '${filePath}' not found`,
      };
    }
    const text = new TextDecoder().decode(existing.content);
    if (!oldString.length) {
      if (text.length !== 0) {
        return {
          error: "oldString must not be empty unless the file is empty",
        };
      }
      if (!newString.length) {
        return {
          path: filePath,
          filesUpdate: null,
          occurrences: 0,
        };
      }
      const [uploadResult] = await this.uploadFiles([[filePath, new TextEncoder().encode(newString)]]);
      if (uploadResult.error) {
        return {
          error: `Failed to write edited file '${filePath}': ${uploadResult.error}`,
        };
      }
      return {
        path: filePath,
        filesUpdate: null,
        occurrences: 1,
      };
    }
    const firstIndex = text.indexOf(oldString);
    if (firstIndex === -1) {
      return {
        error: `String not found in file '${filePath}'`,
      };
    }
    if (oldString === newString) {
      return {
        path: filePath,
        filesUpdate: null,
        occurrences: 1,
      };
    }
    let updatedText = text;
    let occurrences = 1;
    if (replaceAll) {
      updatedText = text.replaceAll(oldString, newString);
      occurrences = text.split(oldString).length - 1;
    } else if (text.indexOf(oldString, firstIndex + oldString.length) !== -1) {
      return {
        error: `Multiple occurrences found in '${filePath}'. Use replaceAll=true to replace all.`,
      };
    } else {
      updatedText = text.slice(0, firstIndex) + newString + text.slice(firstIndex + oldString.length);
    }
    const [uploadResult] = await this.uploadFiles([[filePath, new TextEncoder().encode(updatedText)]]);
    if (uploadResult.error) {
      return {
        error: `Failed to write edited file '${filePath}': ${uploadResult.error}`,
      };
    }
    return {
      path: filePath,
      filesUpdate: null,
      occurrences,
    };
  }
}
