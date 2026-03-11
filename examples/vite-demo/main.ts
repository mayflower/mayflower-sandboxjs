import { BrowserWasmSandbox } from "../../src";

const output = document.querySelector<HTMLPreElement>("#output");
const commandInput = document.querySelector<HTMLTextAreaElement>("#command");
const runButton = document.querySelector<HTMLButtonElement>("#run");

if (!output || !commandInput || !runButton) {
  throw new Error("Demo UI failed to initialize.");
}

const sandbox = await BrowserWasmSandbox.create({
  persistence: "memory",
  allowNetwork: false,
  statefulPython: true,
  debug: true,
});

await sandbox.uploadFiles([
  [
    "/tmp/demo.py",
    new TextEncoder().encode(
      [
        "from pathlib import Path",
        "Path('/tmp/output.txt').write_text('hello from python\\n')",
        "print('hello from pyodide')",
      ].join("\n"),
    ),
  ],
]);

runButton.addEventListener("click", async () => {
  runButton.disabled = true;
  try {
    const result = await sandbox.execute(commandInput.value);
    output.textContent = `exitCode=${result.exitCode}\ntruncated=${result.truncated}\n\n${result.output}`;
  } catch (error) {
    output.textContent = error instanceof Error ? error.stack ?? error.message : String(error);
  } finally {
    runButton.disabled = false;
  }
});
