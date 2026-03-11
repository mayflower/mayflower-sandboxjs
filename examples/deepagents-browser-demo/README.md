# DeepAgents Browser Demo

This example runs a real LangChain DeepAgent in the browser against `@mayflower/mayflower-sandboxjs`.

How DeepAgents works here:

- `createDeepAgent({ backend: sandbox })` attaches DeepAgents' built-in filesystem tools to the sandbox backend.
- Because the backend extends `BaseSandbox`, the agent also gets the `execute` tool for shell and Python.
- DeepAgents still decides the tool sequence itself. In the sample task it typically calls `ls`, `read_file`, `execute`, and `write_file` in that order.

What this demo does:

- Seeds `/tmp` with a README, CSV file, and Python script.
- Creates a browser `ChatOpenAI` model and passes the sandbox as the DeepAgents backend.
- Runs the agent entirely in the page, then renders the transcript, final report, and live workspace snapshot.
- Bundles a few Node built-in shims because the current `deepagents` package still pulls in some server-oriented imports at build time.

How to run:

```bash
pnpm run example:deepagent:dev
```

If `OPENAI_API_KEY` is present in your shell when Vite starts, the demo prefills the API key field automatically for local testing.

How to build:

```bash
pnpm run example:deepagent:build
```

How to preview the built app:

```bash
pnpm run example:deepagent:preview
```

Notes:

- The example expects you to paste an OpenAI API key at runtime. It is stored in `sessionStorage` only for convenience while the tab is open.
- When started locally with `OPENAI_API_KEY` in the environment, the page will prefill that value. This is still only appropriate for local testing.
- This is for local testing. Running a model directly in the browser exposes the key to the page.
- The sample task writes its output to `/tmp/report.md`.
