import type { RuntimeEntry } from "../runtime/workspace";

const SYSTEM_PREFIXES = ["/dev", "/proc", "/sys", "/lib", "/usr", "/site-packages"];

function shouldIgnore(path: string): boolean {
  return SYSTEM_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function ensureDirectory(fs: any, path: string): void {
  if (!path || path === "/") {
    return;
  }
  fs.mkdirTree(path);
}

export function mountEntries(fs: any, entries: RuntimeEntry[]): void {
  const directories = entries
    .filter((entry) => entry.kind === "directory")
    .sort((left, right) => left.path.localeCompare(right.path));
  const files = entries.filter((entry) => entry.kind === "file");

  for (const entry of directories) {
    if (entry.path === "/") {
      continue;
    }
    ensureDirectory(fs, entry.path);
  }
  for (const entry of files) {
    const parent = entry.path.slice(0, entry.path.lastIndexOf("/")) || "/";
    ensureDirectory(fs, parent);
    fs.writeFile(entry.path, entry.content ?? new Uint8Array());
  }
}

function collect(fs: any, path: string, results: RuntimeEntry[]): void {
  if (shouldIgnore(path)) {
    return;
  }
  let stat: any;
  try {
    stat = fs.stat(path);
  } catch {
    return;
  }
  if (fs.isDir(stat.mode)) {
    results.push({ kind: "directory", path });
    for (const entry of fs.readdir(path)) {
      if (entry === "." || entry === "..") {
        continue;
      }
      const childPath = path === "/" ? `/${entry}` : `${path}/${entry}`;
      collect(fs, childPath, results);
    }
    return;
  }
  results.push({
    kind: "file",
    path,
    content: fs.readFile(path),
  });
}

export function snapshotEntries(fs: any): RuntimeEntry[] {
  const results: RuntimeEntry[] = [];
  collect(fs, "/", results);
  return results.sort((left, right) => left.path.localeCompare(right.path));
}
