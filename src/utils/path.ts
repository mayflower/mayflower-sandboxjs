import type { FileOperationError } from "../types";

const WINDOWS_DRIVE_PATTERN = /^[a-zA-Z]:/;

export class SandboxPathError extends Error {
  readonly code: FileOperationError;

  constructor(message: string, code: FileOperationError = "invalid_path") {
    super(message);
    this.name = "SandboxPathError";
    this.code = code;
  }
}

export function normalizeSandboxPath(input: string): string {
  const raw = input.trim();
  if (!raw) {
    throw new SandboxPathError("Path cannot be empty.");
  }
  if (WINDOWS_DRIVE_PATTERN.test(raw)) {
    throw new SandboxPathError("Windows drive paths are not supported.");
  }
  if (!raw.startsWith("/")) {
    throw new SandboxPathError("Path must be absolute.");
  }
  const normalizedSegments: string[] = [];
  for (const segment of raw.split("/")) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      throw new SandboxPathError("Parent directory traversal is not allowed.");
    }
    normalizedSegments.push(segment);
  }
  const normalized = `/${normalizedSegments.join("/")}`;
  return normalized === "" ? "/" : normalized;
}

export function dirname(path: string): string {
  const normalized = normalizeSandboxPath(path);
  if (normalized === "/") {
    return "/";
  }
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
}

export function basename(path: string): string {
  const normalized = normalizeSandboxPath(path);
  if (normalized === "/") {
    return "/";
  }
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

export function withTrailingSlash(path: string): string {
  const normalized = normalizeSandboxPath(path);
  if (normalized === "/") {
    return "/";
  }
  return normalized.endsWith("/") ? normalized : `${normalized}/`;
}

export function joinSandboxPath(parent: string, child: string): string {
  if (!child) {
    throw new SandboxPathError("Child path cannot be empty.");
  }
  if (child.startsWith("/")) {
    return normalizeSandboxPath(child);
  }
  return normalizeSandboxPath(`${normalizeSandboxPath(parent)}/${child}`);
}

export function isParentPath(parent: string, candidate: string): boolean {
  const normalizedParent = normalizeSandboxPath(parent);
  const normalizedCandidate = normalizeSandboxPath(candidate);
  if (normalizedParent === "/") {
    return normalizedCandidate !== "/";
  }
  return normalizedCandidate.startsWith(`${normalizedParent}/`);
}

export function directChildName(parent: string, candidate: string): string | null {
  const normalizedParent = normalizeSandboxPath(parent);
  const normalizedCandidate = normalizeSandboxPath(candidate);
  if (normalizedParent === normalizedCandidate) {
    return null;
  }
  const prefix = normalizedParent === "/" ? "/" : `${normalizedParent}/`;
  if (!normalizedCandidate.startsWith(prefix)) {
    return null;
  }
  const remainder = normalizedCandidate.slice(prefix.length);
  if (!remainder || remainder.includes("/")) {
    return null;
  }
  return remainder;
}
