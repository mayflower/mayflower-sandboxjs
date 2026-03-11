import { ChatOpenAI } from "@langchain/openai";
import { Buffer } from "buffer";
import { createDeepAgent } from "deepagents";
import process from "process";

import type { BrowserWasmSandbox as BrowserWasmSandboxType } from "../../src";

declare const __DEMO_OPENAI_API_KEY__: string;

type BrowserWasmSandboxModule = typeof import("../../src");
type PersistenceMode = "memory" | "auto" | "persistent";
const WORKSPACE_ROOT = "/tmp";
const REPORT_PATH = `${WORKSPACE_ROOT}/report.md`;

const SAMPLE_TASK = [
  "This is a tiny, bounded demo task.",
  "Do not use the task tool.",
  "Do not use write_todos.",
  `Use the sandbox tools to inspect ${WORKSPACE_ROOT} before answering.`,
  `1. List the files in ${WORKSPACE_ROOT}.`,
  `2. Read ${WORKSPACE_ROOT}/README.md.`,
  "3. Execute the recommended analysis workflow to compute total revenue.",
  `4. Write ${REPORT_PATH} with the total revenue and one sentence describing how you verified it.`,
  "5. Reply with the total revenue and confirm the report path.",
].join("\n");

const SYSTEM_PROMPT = [
  "You are a browser-only DeepAgent demo running inside a WebAssembly sandbox.",
  "This demo task is intentionally short and should be completed directly.",
  "Do not call the task tool unless the user explicitly asks for delegation.",
  "Do not call write_todos for this bounded demo task.",
  "Use filesystem tools instead of guessing file contents.",
  "Use the execute tool once for shell or Python when the task calls for computation.",
  "When asked to create a report, write it to the requested sandbox path before finishing.",
].join(" ");

const SAMPLE_FILES: Array<[string, string]> = [
  [
    `${WORKSPACE_ROOT}/README.md`,
    [
      "# Browser Sandbox Revenue Task",
      "",
      "The workspace contains a CSV file and a Python script.",
      `Use \`python ${WORKSPACE_ROOT}/analyze.py ${WORKSPACE_ROOT}/data.csv\` to compute the total revenue.`,
      "The script prints the total in `TOTAL_REVENUE=<amount>` format.",
      `Write your final markdown summary to \`${REPORT_PATH}\`.`,
    ].join("\n"),
  ],
  [
    `${WORKSPACE_ROOT}/data.csv`,
    [
      "item,units,unit_price",
      "apples,4,3.50",
      "coffee,2,8.25",
      "notebook,3,6.00",
    ].join("\n"),
  ],
  [
    `${WORKSPACE_ROOT}/analyze.py`,
    [
      "from __future__ import annotations",
      "",
      "import csv",
      "import sys",
      "from decimal import Decimal",
      "",
      `path = sys.argv[1] if len(sys.argv) > 1 else '${WORKSPACE_ROOT}/data.csv'`,
      "total = Decimal('0')",
      "with open(path, newline='', encoding='utf-8') as handle:",
      "    reader = csv.DictReader(handle)",
      "    for row in reader:",
      "        total += Decimal(row['units']) * Decimal(row['unit_price'])",
      "print(f'TOTAL_REVENUE={total:.2f}')",
    ].join("\n"),
  ],
];

function queryRequired<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return node;
}

const apiKeyInput = queryRequired<HTMLInputElement>("#apiKey");
const modelInput = queryRequired<HTMLInputElement>("#model");
const persistenceSelect = queryRequired<HTMLSelectElement>("#persistence");
const taskInput = queryRequired<HTMLTextAreaElement>("#task");
const runButton = queryRequired<HTMLButtonElement>("#run");
const sampleTaskButton = queryRequired<HTMLButtonElement>("#sampleTask");
const statusNode = queryRequired<HTMLDivElement>("#status");
const reportNode = queryRequired<HTMLPreElement>("#report");
const reportMetaNode = queryRequired<HTMLSpanElement>("#reportMeta");
const workspaceNode = queryRequired<HTMLPreElement>("#workspace");
const workspaceMetaNode = queryRequired<HTMLSpanElement>("#workspaceMeta");
const transcriptNode = queryRequired<HTMLDivElement>("#transcript");

const decoder = new TextDecoder();

(globalThis as typeof globalThis & { Buffer?: typeof Buffer; process?: typeof process }).Buffer ??=
  Buffer;
(globalThis as typeof globalThis & { Buffer?: typeof Buffer; process?: typeof process }).process ??=
  process;

taskInput.value = SAMPLE_TASK;
apiKeyInput.value = sessionStorage.getItem("deepagents-demo:apiKey") ?? __DEMO_OPENAI_API_KEY__ ?? "";
modelInput.value = sessionStorage.getItem("deepagents-demo:model") ?? modelInput.value;
persistenceSelect.value =
  (sessionStorage.getItem("deepagents-demo:persistence") as PersistenceMode | null) ?? "memory";

apiKeyInput.addEventListener("input", () => {
  sessionStorage.setItem("deepagents-demo:apiKey", apiKeyInput.value);
});
modelInput.addEventListener("input", () => {
  sessionStorage.setItem("deepagents-demo:model", modelInput.value);
});
persistenceSelect.addEventListener("change", () => {
  sessionStorage.setItem("deepagents-demo:persistence", persistenceSelect.value);
});

sampleTaskButton.addEventListener("click", () => {
  taskInput.value = SAMPLE_TASK;
});

runButton.addEventListener("click", async () => {
  runButton.disabled = true;
  sampleTaskButton.disabled = true;

  clearOutputs();

  try {
    const apiKey = apiKeyInput.value.trim();
    const modelName = modelInput.value.trim();
    const persistence = persistenceSelect.value as PersistenceMode;
    const task = taskInput.value.trim();

    if (!apiKey) {
      throw new Error("Enter an OpenAI API key.");
    }
    if (!modelName) {
      throw new Error("Enter a model name.");
    }
    if (!task) {
      throw new Error("Enter a task for the agent.");
    }

    setStatus("Booting sandbox and seeding workspace...");

    const sandboxModuleUrl = new URL("/index.js", window.location.origin).toString();
    const { BrowserWasmSandbox } = (await import(
      /* @vite-ignore */ sandboxModuleUrl
    )) as BrowserWasmSandboxModule;

    const sandbox: BrowserWasmSandboxType = await BrowserWasmSandbox.create({
      persistence,
      allowNetwork: false,
      statefulPython: true,
    });

    try {
      const seedResult = await sandbox.execute(buildSeedCommand());
      if (seedResult.exitCode !== 0) {
        throw new Error(`Sandbox seeding failed:\n${seedResult.output}`);
      }

      const seededEntries = await sandbox.lsInfo(WORKSPACE_ROOT);
      workspaceNode.textContent =
        seededEntries.length === 0
          ? "(empty after seed)"
          : seededEntries.map((entry) => `${(entry.is_dir ? "directory" : "file").padEnd(10)} ${entry.path}`).join("\n");
      workspaceMetaNode.textContent = `${seededEntries.length} seeded entries`;

      if (seededEntries.length === 0) {
        throw new Error(`Sandbox seeding failed: ${WORKSPACE_ROOT} is empty after seeding.`);
      }

      setStatus("Running DeepAgent...");

      const agent = createDeepAgent({
        model: new ChatOpenAI({
          apiKey,
          model: modelName,
          temperature: 0,
        }),
        backend: sandbox,
        systemPrompt: SYSTEM_PROMPT,
      });

      const result = await agent.invoke({
        messages: [{ role: "user", content: task }],
      });

      renderTranscript(result.messages ?? []);
      renderTodos(result.todos ?? []);

      const [report] = await sandbox.downloadFiles([REPORT_PATH]);
      if (report?.content) {
        reportNode.textContent = decoder.decode(report.content);
        reportMetaNode.textContent = "generated";
      } else {
        reportNode.textContent = report?.error
          ? `report unavailable: ${report.error}`
          : "report not generated";
        reportMetaNode.textContent = "missing";
      }

      const workspaceEntries = await sandbox.lsInfo(WORKSPACE_ROOT);
      workspaceNode.textContent =
        workspaceEntries.length === 0
          ? "(empty)"
          : workspaceEntries
              .map((entry) => {
                const kind = entry.is_dir ? "directory" : "file";
                return `${kind.padEnd(10)} ${entry.path}`;
              })
              .join("\n");
      workspaceMetaNode.textContent = `${workspaceEntries.length} entries`;

      const finalText = formatContent(result.messages?.at(-1)?.content ?? "");
      setStatus(finalText ? `Completed. Final answer: ${finalText}` : "Completed.");
    } finally {
      await sandbox.close();
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    runButton.disabled = false;
    sampleTaskButton.disabled = false;
  }
});

function clearOutputs(): void {
  statusNode.textContent = "Preparing run...";
  statusNode.style.color = "";
  reportNode.textContent = "Waiting for the agent...";
  reportMetaNode.textContent = "not generated";
  workspaceNode.textContent = "";
  workspaceMetaNode.textContent = "0 files";
  transcriptNode.replaceChildren();
}

function setStatus(message: string, isError = false): void {
  statusNode.textContent = message;
  statusNode.style.color = isError ? "#8b1f1f" : "";
}

function renderTodos(
  todos: Array<{ content: string; status: "pending" | "in_progress" | "completed" }>,
): void {
  if (todos.length === 0) {
    return;
  }

  const section = document.createElement("article");
  section.className = "message";
  section.innerHTML = [
    "<header><strong>Planner</strong><span class='pill'>write_todos</span></header>",
    `<pre>${todos.map((todo) => `- [${todo.status}] ${todo.content}`).join("\n")}</pre>`,
  ].join("");
  transcriptNode.append(section);
}

function renderTranscript(messages: unknown[]): void {
  if (messages.length === 0) {
    const empty = document.createElement("article");
    empty.className = "message";
    empty.innerHTML = "<header><strong>No transcript</strong></header><pre>The agent returned no messages.</pre>";
    transcriptNode.append(empty);
    return;
  }

  for (const [index, message] of messages.entries()) {
    const record = message as {
      name?: string;
      content?: unknown;
      tool_calls?: Array<{ name?: string; args?: unknown }>;
      getType?: () => string;
      constructor?: { name?: string };
    };
    const role = record.getType?.() ?? record.constructor?.name ?? "message";
    const wrapper = document.createElement("article");
    wrapper.className = "message";

    const header = document.createElement("header");
    const title = document.createElement("strong");
    title.textContent = `${index + 1}. ${role}`;
    const meta = document.createElement("span");
    meta.className = "pill";
    meta.textContent = record.name ?? role;
    header.append(title, meta);

    const body = document.createElement("pre");
    const fragments = [formatContent(record.content)];
    if (Array.isArray(record.tool_calls) && record.tool_calls.length > 0) {
      fragments.push(
        "",
        "tool_calls:",
        ...record.tool_calls.map((toolCall) =>
          `- ${toolCall.name ?? "tool"} ${JSON.stringify(toolCall.args ?? {}, null, 2)}`,
        ),
      );
    }
    body.textContent = fragments.filter(Boolean).join("\n");

    wrapper.append(header, body);
    transcriptNode.append(wrapper);
  }
}

function formatContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") {
          return block;
        }
        if (block && typeof block === "object" && "type" in block && "text" in block) {
          return String((block as { text: unknown }).text ?? "");
        }
        return JSON.stringify(block, null, 2);
      })
      .join("\n");
  }
  if (content == null) {
    return "";
  }
  return JSON.stringify(content, null, 2);
}

function buildSeedCommand(): string {
  const payload = JSON.stringify(Object.fromEntries(SAMPLE_FILES));
  const pythonCode = [
    "from pathlib import Path",
    `files = ${payload}`,
    "for path, content in files.items():",
    "    target = Path(path)",
    "    target.parent.mkdir(parents=True, exist_ok=True)",
    "    target.write_text(content, encoding='utf-8')",
    "print('seeded workspace')",
  ].join("\n");
  return `python -c ${toShellSingleQuoted(pythonCode)}`;
}

function toShellSingleQuoted(value: string): string {
  return `'${value.replaceAll("'", `'\"'\"'`)}'`;
}
