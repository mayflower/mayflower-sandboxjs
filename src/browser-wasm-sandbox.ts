import type {
  ExecuteResponse,
  FileData,
  FileDownloadResponse,
  FileInfo,
  FileOperationError,
  FileUploadResponse,
  GrepMatch,
} from "deepagents";

import { BaseSandbox } from "./deepagents-compat";
import { createWorkspaceAdapter } from "./runtime/create-adapter";
import { WorkspaceManager } from "./runtime/adapter";
import { WorkspaceTree, type RuntimeEntry } from "./runtime/workspace";
import type {
  AssetUrls,
  BrowserWasmSandboxOptions,
  BrowserWasmSandboxResolvedOptions,
  DeepagentsDownloadResponse,
  DeepagentsUploadResponse,
  ResolvedPersistenceMode,
} from "./types";
import { bytesToUtf8, truncateOutput, utf8ToBytes } from "./utils/buffer";
import { basename, isParentPath, normalizeSandboxPath, SandboxPathError } from "./utils/path";
import {
  commandContainsTopLevelPython,
  parseCommandGroups,
  parsePythonInvocation,
  type ParsedCommandGroup,
  type ParsedStage,
  type PythonInvocation,
} from "./utils/shell";
import type {
  WorkerExecutionResult,
  WorkerRequest,
  WorkerResponse,
  PythonExecutionRequest,
} from "./workers/messages";

const DEFAULT_OPTIONS = {
  persistence: "memory",
  statefulPython: true,
  allowNetwork: false,
  timeoutMs: 60_000,
  maxOutputBytes: 1_048_576,
  maxFileBytes: 20 * 1024 * 1024,
  maxWorkspaceBytes: 100 * 1024 * 1024,
  debug: false,
} satisfies Omit<BrowserWasmSandboxResolvedOptions, "id" | "logger" | "assetBaseUrl">;

class WorkerTimeoutError extends Error {
  constructor(public readonly workerType: "python" | "shell") {
    super(`${workerType} worker execution timed out.`);
    this.name = "WorkerTimeoutError";
  }
}

function randomId(): string {
  return `sandbox-${Math.random().toString(36).slice(2, 10)}`;
}

function combineOutput(stdout: string, stderr: string): string {
  if (stdout && stderr) {
    return `${stdout}${stdout.endsWith("\n") ? "" : "\n"}${stderr}`;
  }
  return stdout || stderr;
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

function formatNumberedLines(content: string, offset: number, limit: number): string {
  const lines = content.split("\n");
  const safeOffset = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 999_999_999;
  const selected = lines.slice(safeOffset, safeOffset + safeLimit);
  return selected
    .map((line, index) => `${String(safeOffset + index + 1).padStart(6, " ")}\t${line}`)
    .join("\n");
}

function toFileError(error: unknown): FileOperationError {
  if (error instanceof SandboxPathError) {
    return error.code;
  }
  return "invalid_path";
}

function normalizeOptions(
  options: BrowserWasmSandboxOptions = {},
): BrowserWasmSandboxResolvedOptions {
  return {
    id: options.id ?? randomId(),
    persistence: options.persistence ?? DEFAULT_OPTIONS.persistence,
    allowNetwork: options.allowNetwork ?? DEFAULT_OPTIONS.allowNetwork,
    statefulPython: options.statefulPython ?? DEFAULT_OPTIONS.statefulPython,
    timeoutMs: options.timeoutMs ?? DEFAULT_OPTIONS.timeoutMs,
    maxOutputBytes: options.maxOutputBytes ?? DEFAULT_OPTIONS.maxOutputBytes,
    maxFileBytes: options.maxFileBytes ?? DEFAULT_OPTIONS.maxFileBytes,
    maxWorkspaceBytes: options.maxWorkspaceBytes ?? DEFAULT_OPTIONS.maxWorkspaceBytes,
    assetBaseUrl: options.assetBaseUrl,
    debug: options.debug ?? DEFAULT_OPTIONS.debug,
    logger: options.logger,
  };
}

function assetUrl(path: string, assetBaseUrl?: string): string {
  if (assetBaseUrl) {
    const base = assetBaseUrl.endsWith("/") ? assetBaseUrl : `${assetBaseUrl}/`;
    const absoluteBase = new URL(base, globalThis.location?.href ?? import.meta.url);
    return new URL(path, absoluteBase).toString();
  }
  return new URL(path, import.meta.url).toString();
}

function resolveAssets(options: BrowserWasmSandboxResolvedOptions): AssetUrls {
  return {
    busyboxModuleUrl: assetUrl(
      options.assetBaseUrl ? "busybox/busybox.js" : "./assets/busybox/busybox.js",
      options.assetBaseUrl,
    ),
    busyboxWasmUrl: assetUrl(
      options.assetBaseUrl ? "busybox/busybox.wasm" : "./assets/busybox/busybox.wasm",
      options.assetBaseUrl,
    ),
    pyodideModuleUrl: assetUrl(
      options.assetBaseUrl ? "pyodide/pyodide.mjs" : "./assets/pyodide/pyodide.mjs",
      options.assetBaseUrl,
    ),
    pyodideIndexUrl: assetUrl(
      options.assetBaseUrl ? "pyodide/" : "./assets/pyodide/",
      options.assetBaseUrl,
    ),
  };
}

export class BrowserWasmSandbox extends BaseSandbox {
  readonly id: string;

  private readonly options: BrowserWasmSandboxResolvedOptions;
  private readonly assets: AssetUrls;
  private readonly workspace: WorkspaceManager;

  private shellWorker: Worker | null = null;
  private pythonWorker: Worker | null = null;
  private closed = false;
  private requestId = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(options: BrowserWasmSandboxResolvedOptions) {
    super();
    this.id = options.id;
    this.options = options;
    this.assets = resolveAssets(options);
    this.workspace = new WorkspaceManager({
      adapter: createWorkspaceAdapter(options),
      maxFileBytes: options.maxFileBytes,
      maxWorkspaceBytes: options.maxWorkspaceBytes,
    });
  }

  static async create(options: BrowserWasmSandboxOptions = {}): Promise<BrowserWasmSandbox> {
    const sandbox = new BrowserWasmSandbox(normalizeOptions(options));
    await sandbox.initialize();
    return sandbox;
  }

  private emit(event: Parameters<NonNullable<BrowserWasmSandboxResolvedOptions["logger"]>>[0]): void {
    this.options.logger?.(event);
  }

  private async initialize(): Promise<void> {
    await this.workspace.initialize();
    await this.spawnShellWorker();
    if (this.options.statefulPython) {
      await this.spawnPythonWorker();
    }
    this.emit({
      type: "init",
      persistenceMode: this.workspace.mode,
    });
  }

  private nextRequestId(): string {
    this.requestId += 1;
    return `${this.id}-${this.requestId}`;
  }

  private workerUrl(path: string): URL {
    return new URL(path, import.meta.url);
  }

  private async spawnShellWorker(reason = "initialization"): Promise<void> {
    this.shellWorker?.terminate();
    this.shellWorker = new Worker(this.workerUrl("./workers/shell.worker.js"), { type: "module" });
    await this.callWorker(this.shellWorker, {
      id: this.nextRequestId(),
      type: "init",
      payload: {
        allowNetwork: this.options.allowNetwork,
        debug: this.options.debug,
        busyboxModuleUrl: this.assets.busyboxModuleUrl,
        busyboxWasmUrl: this.assets.busyboxWasmUrl,
      },
    });
    if (reason !== "initialization") {
      this.emit({
        type: "worker:respawn",
        worker: "shell",
        reason,
      });
    }
  }

  private async spawnPythonWorker(reason = "initialization"): Promise<void> {
    this.pythonWorker?.terminate();
    this.pythonWorker = new Worker(this.workerUrl("./workers/python.worker.js"), { type: "module" });
    await this.callWorker(this.pythonWorker, {
      id: this.nextRequestId(),
      type: "init",
      payload: {
        allowNetwork: this.options.allowNetwork,
        debug: this.options.debug,
        pyodideModuleUrl: this.assets.pyodideModuleUrl,
        pyodideIndexUrl: this.assets.pyodideIndexUrl,
      },
    });
    if (reason !== "initialization") {
      this.emit({
        type: "worker:respawn",
        worker: "python",
        reason,
      });
    }
  }

  private async callWorker<T extends WorkerResponse>(
    worker: Worker,
    request: WorkerRequest,
    timeoutMs = this.options.timeoutMs,
  ): Promise<T> {
    return await new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new WorkerTimeoutError(request.type === "execute" && request.payload.python ? "python" : "shell"));
      }, timeoutMs);
      const handleMessage = (event: MessageEvent<WorkerResponse>) => {
        if (event.data.id !== request.id) {
          return;
        }
        cleanup();
        if (event.data.type === "error") {
          reject(new Error(event.data.error));
          return;
        }
        resolve(event.data as T);
      };
      const handleError = (event: ErrorEvent) => {
        cleanup();
        reject(event.error ?? new Error(event.message));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        worker.removeEventListener("message", handleMessage);
        worker.removeEventListener("error", handleError);
      };
      worker.addEventListener("message", handleMessage);
      worker.addEventListener("error", handleError);
      worker.postMessage(request);
    });
  }

  private async enqueue<T>(callback: () => Promise<T>): Promise<T> {
    const next = this.queue.then(callback, callback);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw new Error("Sandbox has already been closed.");
    }
  }

  private resultWithTruncation(stdout: string, stderr: string, exitCode: number | null): ExecuteResponse {
    const { output, truncated } = truncateOutput(combineOutput(stdout, stderr), this.options.maxOutputBytes);
    return {
      output,
      exitCode,
      truncated,
    };
  }

  private pythonRequestFromInvocation(invocation: PythonInvocation): PythonExecutionRequest {
    if (invocation.kind === "code") {
      return {
        kind: "code",
        code: invocation.code ?? "",
        argv: invocation.argv.length ? invocation.argv : ["-c"],
        cwd: "/",
      };
    }
    if (invocation.kind === "module") {
      return {
        kind: "module",
        module: invocation.module ?? "",
        argv: invocation.argv,
        cwd: "/",
      };
    }
    return {
      kind: "script",
      path: invocation.path ?? "/",
      argv: invocation.argv,
      cwd: "/",
    };
  }

  private async runPythonWorker(
    tree: WorkspaceTree,
    python: PythonExecutionRequest,
    stdin?: Uint8Array | null,
  ): Promise<WorkerExecutionResult> {
    const ephemeral = !this.options.statefulPython;
    let worker = this.pythonWorker;
    if (ephemeral || !worker) {
      worker = new Worker(this.workerUrl("./workers/python.worker.js"), { type: "module" });
      await this.callWorker(worker, {
        id: this.nextRequestId(),
        type: "init",
        payload: {
          allowNetwork: this.options.allowNetwork,
          debug: this.options.debug,
          pyodideModuleUrl: this.assets.pyodideModuleUrl,
          pyodideIndexUrl: this.assets.pyodideIndexUrl,
        },
      });
    }
    try {
      const response = await this.callWorker<Extract<WorkerResponse, { type: "result" }>>(worker, {
        id: this.nextRequestId(),
        type: "execute",
        payload: {
          python,
          entries: tree.runtimeEntries(),
          stdin: stdin ?? undefined,
        },
      });
      return response.payload;
    } catch (error) {
      if (!ephemeral) {
        await this.spawnPythonWorker(error instanceof Error ? error.message : "python worker failure");
      }
      throw error;
    } finally {
      if (ephemeral) {
        worker.terminate();
      }
    }
  }

  private async runShellWorker(
    tree: WorkspaceTree,
    command: string,
    stdin?: Uint8Array | null,
    argv?: string[],
  ): Promise<WorkerExecutionResult> {
    if (!this.shellWorker) {
      await this.spawnShellWorker("worker missing");
    }
    try {
      const response = await this.callWorker<Extract<WorkerResponse, { type: "result" }>>(this.shellWorker!, {
        id: this.nextRequestId(),
        type: "execute",
        payload: {
          command,
          argv,
          entries: tree.runtimeEntries(),
          stdin: stdin ?? undefined,
        },
      });
      return response.payload;
    } catch (error) {
      await this.spawnShellWorker(error instanceof Error ? error.message : "shell worker failure");
      throw error;
    }
  }

  private async executePureShell(tree: WorkspaceTree, command: string): Promise<{
    tree: WorkspaceTree;
    stdout: string;
    stderr: string;
    exitCode: number;
  }> {
    const result = await this.runShellWorker(tree, command);
    return {
      tree: WorkspaceTree.fromRuntimeEntries(result.entries),
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  }

  private async executeDirectPython(tree: WorkspaceTree, command: string): Promise<{
    tree: WorkspaceTree;
    stdout: string;
    stderr: string;
    exitCode: number;
  }> {
    const sentinelPrefix = "__PYTHON__\n";
    const invocation = command.startsWith(sentinelPrefix)
      ? ({
          kind: "code",
          argv: [],
          code: command.slice(sentinelPrefix.length),
        } satisfies PythonInvocation)
      : parsePythonInvocation(command);
    if (!invocation) {
      throw new Error("Expected python invocation.");
    }
    const result = await this.runPythonWorker(tree, this.pythonRequestFromInvocation(invocation));
    return {
      tree: WorkspaceTree.fromRuntimeEntries(result.entries),
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  }

  private readStdin(tree: WorkspaceTree, stage: ParsedStage, pipedInput: Uint8Array | null): Uint8Array | null {
    if (stage.stdinPath) {
      return new Uint8Array(tree.getFile(stage.stdinPath)!.content);
    }
    return pipedInput;
  }

  private applyStdoutRedirect(
    tree: WorkspaceTree,
    stage: ParsedStage,
    stdout: string,
  ): void {
    if (!stage.stdoutPath) {
      return;
    }
    if (stage.stdoutAppend) {
      tree.appendFile(stage.stdoutPath, utf8ToBytes(stdout));
      return;
    }
    tree.writeFile(stage.stdoutPath, utf8ToBytes(stdout));
  }

  private async executeMixed(tree: WorkspaceTree, command: string): Promise<{
    tree: WorkspaceTree;
    stdout: string;
    stderr: string;
    exitCode: number;
  }> {
    const groups = parseCommandGroups(command);
    let currentTree = tree.clone();
    const stdoutParts: string[] = [];
    const stderrParts: string[] = [];
    let lastExitCode = 0;

    for (const group of groups) {
      if (group.previousOperator === "&&" && lastExitCode !== 0) {
        continue;
      }
      if (group.previousOperator === "||" && lastExitCode === 0) {
        continue;
      }
      const groupResult = await this.executePipelineGroup(currentTree, group);
      currentTree = groupResult.tree;
      if (groupResult.stdout) {
        stdoutParts.push(groupResult.stdout);
      }
      if (groupResult.stderr) {
        stderrParts.push(groupResult.stderr);
      }
      lastExitCode = groupResult.exitCode;
    }

    return {
      tree: currentTree,
      stdout: stdoutParts.join(""),
      stderr: stderrParts.join(""),
      exitCode: lastExitCode,
    };
  }

  private async executePipelineGroup(tree: WorkspaceTree, group: ParsedCommandGroup): Promise<{
    tree: WorkspaceTree;
    stdout: string;
    stderr: string;
    exitCode: number;
  }> {
    let currentTree = tree.clone();
    let pipeInput: Uint8Array | null = null;
    let visibleStdout = "";
    let visibleStderr = "";
    let exitCode = 0;

    for (let index = 0; index < group.pipeline.length; index += 1) {
      const stage = group.pipeline[index];
      if (!stage.commandTokens.length) {
        continue;
      }
      const stdin = this.readStdin(currentTree, stage, pipeInput);
      const stageResult = stage.isPython
        ? await this.runPythonWorker(
            currentTree,
            this.pythonRequestFromInvocation(parsePythonInvocation(stage.commandText)!),
            stdin,
          )
        : await this.runShellWorker(
            currentTree,
            stage.commandText,
            stdin,
            stage.commandTokens,
          );
      currentTree = WorkspaceTree.fromRuntimeEntries(stageResult.entries);
      this.applyStdoutRedirect(currentTree, stage, stageResult.stdout);
      pipeInput = stage.stdoutPath ? null : utf8ToBytes(stageResult.stdout);
      exitCode = stageResult.exitCode;
      if (!stage.suppressStderr && stageResult.stderr) {
        visibleStderr += stageResult.stderr;
      }
      if (index === group.pipeline.length - 1 && !stage.stdoutPath) {
        visibleStdout += stageResult.stdout;
      }
    }

    return {
      tree: currentTree,
      stdout: visibleStdout,
      stderr: visibleStderr,
      exitCode,
    };
  }

  async execute(command: string): Promise<ExecuteResponse> {
    this.ensureOpen();
    return this.enqueue(async () => {
      const startedAt = performance.now();
      const tree = this.workspace.cloneTree();
      const groups = parseCommandGroups(command);
      const sentinel = command.startsWith("__PYTHON__\n");
      const directPython = !sentinel ? parsePythonInvocation(command) : null;
      const isDirectPython = sentinel || (
        !!directPython &&
        groups.length === 1 &&
        groups[0]?.pipeline.length === 1 &&
        groups[0]?.pipeline[0]?.isPython
      );
      const hasTopLevelPython = sentinel || commandContainsTopLevelPython(command);
      const route = isDirectPython
        ? "python"
        : hasTopLevelPython
          ? "mixed"
          : "shell";
      this.emit({
        type: "execute:start",
        command,
        route,
      });
      try {
        const result = route === "python"
          ? await this.executeDirectPython(tree, command)
          : route === "shell"
            ? await this.executePureShell(tree, command)
            : await this.executeMixed(tree, command);
        await this.workspace.replaceTree(result.tree);
        const response = this.resultWithTruncation(result.stdout, result.stderr, result.exitCode);
        this.emit({
          type: "execute:finish",
          command,
          route,
          durationMs: performance.now() - startedAt,
          exitCode: response.exitCode,
        });
        return response;
      } catch (error) {
        const message = error instanceof WorkerTimeoutError
          ? `${error.workerType} worker timed out after ${this.options.timeoutMs}ms.`
          : error instanceof Error
            ? error.message
            : String(error);
        const response = this.resultWithTruncation("", message, null);
        this.emit({
          type: "execute:finish",
          command,
          route,
          durationMs: performance.now() - startedAt,
          exitCode: null,
        });
        return response;
      }
    });
  }

  async lsInfo(path: string): Promise<FileInfo[]> {
    this.ensureOpen();
    return this.enqueue(async () => {
      try {
        const tree = this.workspace.cloneTree();
        return tree.listDirectory(path).map((node) => ({
          path: tree.fileInfoPath(node),
          is_dir: node.kind === "directory",
          size: tree.fileSize(node),
          modified_at: node.modifiedAt,
        }));
      } catch (error) {
        if (error instanceof SandboxPathError) {
          return [];
        }
        throw error;
      }
    });
  }

  async read(filePath: string, offset = 0, limit = 500): Promise<string> {
    this.ensureOpen();
    return this.enqueue(async () => {
      if (limit === 0) {
        return "";
      }
      try {
        const file = this.workspace.cloneTree().getFile(filePath)!;
        if (file.content.byteLength === 0) {
          return "System reminder: File exists but has empty contents";
        }
        return formatNumberedLines(bytesToUtf8(file.content), offset, limit);
      } catch {
        return `Error: File '${filePath}' not found`;
      }
    });
  }

  async readRaw(filePath: string): Promise<FileData> {
    this.ensureOpen();
    return this.enqueue(async () => {
      const file = this.workspace.cloneTree().getFile(filePath)!;
      return {
        content: bytesToUtf8(file.content).split("\n"),
        created_at: file.createdAt,
        modified_at: file.modifiedAt,
      };
    });
  }

  async grepRaw(pattern: string, path = "/", glob: string | null = null): Promise<GrepMatch[] | string> {
    this.ensureOpen();
    return this.enqueue(async () => {
      const normalizedPath = normalizeSandboxPath(path);
      const basenameMatcher = glob ? globToPathRegex(glob) : null;
      const matches: GrepMatch[] = [];

      for (const node of this.workspace.cloneTree().entries()) {
        if (node.kind !== "file") {
          continue;
        }
        if (normalizedPath !== "/" && node.path !== normalizedPath && !isParentPath(normalizedPath, node.path)) {
          continue;
        }
        if (basenameMatcher && !basenameMatcher.test(basename(node.path))) {
          continue;
        }
        const lines = bytesToUtf8(node.content).split("\n");
        for (let index = 0; index < lines.length; index += 1) {
          if (lines[index]?.includes(pattern)) {
            matches.push({
              path: node.path,
              line: index + 1,
              text: lines[index] ?? "",
            });
          }
        }
      }

      return matches;
    });
  }

  async globInfo(pattern: string, path = "/"): Promise<FileInfo[]> {
    this.ensureOpen();
    return this.enqueue(async () => {
      const normalizedPath = normalizeSandboxPath(path);
      const regex = globToPathRegex(pattern);
      const basePath = normalizedPath.endsWith("/") && normalizedPath !== "/"
        ? normalizedPath.slice(0, -1)
        : normalizedPath;

      return this.workspace
        .cloneTree()
        .entries()
        .filter((node) => node.path !== normalizedPath)
        .filter((node) => normalizedPath === "/" || isParentPath(normalizedPath, node.path))
        .map((node) => {
          const relPath = basePath === "/"
            ? node.path.slice(1)
            : node.path.startsWith(`${basePath}/`)
              ? node.path.slice(basePath.length + 1)
              : node.path;
          return { node, relPath };
        })
        .filter(({ relPath }) => regex.test(relPath))
        .map(({ node, relPath }) => ({
          path: node.kind === "directory" ? `${relPath}/` : relPath,
          is_dir: node.kind === "directory",
          size: node.kind === "file" ? node.content.byteLength : undefined,
          modified_at: node.modifiedAt,
        }));
    });
  }

  async uploadFiles(files: Array<[string, Uint8Array]>): Promise<DeepagentsUploadResponse[]> {
    this.ensureOpen();
    return this.enqueue(async () => {
      let workingTree = this.workspace.cloneTree();
      const results: DeepagentsUploadResponse[] = [];
      let changed = false;
      for (const [path, content] of files) {
        try {
          const nextTree = workingTree.clone();
          nextTree.writeFile(normalizeSandboxPath(path), content);
          nextTree.validateLimits({
            maxFileBytes: this.options.maxFileBytes,
            maxWorkspaceBytes: this.options.maxWorkspaceBytes,
          });
          workingTree = nextTree;
          changed = true;
          results.push({
            path,
            error: null,
          });
        } catch (error) {
          results.push({
            path,
            error: toFileError(error),
          });
        }
      }
      if (changed) {
        await this.workspace.replaceTree(workingTree);
      }
      return results;
    });
  }

  async downloadFiles(paths: string[]): Promise<DeepagentsDownloadResponse[]> {
    this.ensureOpen();
    return this.enqueue(async () => {
      const tree = this.workspace.cloneTree();
      return paths.map((path) => {
        try {
          const file = tree.getFile(path)!;
          return {
            path,
            content: new Uint8Array(file.content),
            error: null,
          } satisfies FileDownloadResponse;
        } catch (error) {
          return {
            path,
            content: null,
            error: toFileError(error),
          } satisfies FileDownloadResponse;
        }
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.shellWorker?.terminate();
    this.pythonWorker?.terminate();
    await this.workspace.close();
  }

  async clearWorkspace(): Promise<void> {
    this.ensureOpen();
    await this.enqueue(async () => {
      await this.workspace.clear();
    });
  }

  get resolvedPersistenceMode(): ResolvedPersistenceMode {
    return this.workspace.mode;
  }
}
