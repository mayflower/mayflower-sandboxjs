import { normalizeSandboxPath } from "./path";

export type ConditionalOperator = "&&" | "||" | ";";

export interface ParsedRedirections {
  stdinPath?: string;
  stdoutPath?: string;
  stdoutAppend?: boolean;
  suppressStderr?: boolean;
}

export interface ParsedStage extends ParsedRedirections {
  raw: string;
  commandTokens: string[];
  commandText: string;
  isPython: boolean;
}

export interface ParsedCommandGroup {
  pipeline: ParsedStage[];
  previousOperator?: ConditionalOperator;
}

export interface PythonInvocation {
  kind: "code" | "script" | "module";
  argv: string[];
  code?: string;
  path?: string;
  module?: string;
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t" || char === "\n";
}

export function splitTopLevel(input: string, operators: string[]): string[] {
  const parts: string[] = [];
  const sortedOperators = [...operators].sort((left, right) => right.length - left.length);
  let buffer = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (escaping) {
      buffer += char;
      escaping = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      buffer += char;
      escaping = true;
      continue;
    }
    if (quote) {
      buffer += char;
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      buffer += char;
      quote = char;
      continue;
    }
    const operator = sortedOperators.find((candidate) => input.startsWith(candidate, index));
    if (operator) {
      if (buffer.trim()) {
        parts.push(buffer.trim());
      }
      parts.push(operator);
      buffer = "";
      index += operator.length - 1;
      continue;
    }
    buffer += char;
  }
  if (buffer.trim()) {
    parts.push(buffer.trim());
  }
  return parts;
}

export function tokenizeShell(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  const pushCurrent = () => {
    if (current) {
      tokens.push(current);
      current = "";
    }
  };
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (isWhitespace(char)) {
      pushCurrent();
      continue;
    }
    current += char;
  }
  pushCurrent();
  return tokens;
}

export function shellEscape(token: string): string {
  if (/^[a-zA-Z0-9_./:-]+$/.test(token)) {
    return token;
  }
  return `'${token.replace(/'/g, `'\\''`)}'`;
}

export function parsePythonInvocation(command: string): PythonInvocation | null {
  const tokens = tokenizeShell(command.trim());
  if (tokens[0] !== "python" && tokens[0] !== "python3") {
    return null;
  }
  if (tokens[1] === "-c") {
    return {
      kind: "code",
      argv: ["-c", ...(tokens.slice(3))],
      code: tokens[2] ?? "",
    };
  }
  if (tokens[1] === "-m") {
    if (!tokens[2]) {
      return null;
    }
    return {
      kind: "module",
      module: tokens[2],
      argv: [tokens[2], ...tokens.slice(3)],
    };
  }
  if (tokens[1]?.endsWith(".py")) {
    return {
      kind: "script",
      path: normalizeSandboxPath(tokens[1]),
      argv: [tokens[1], ...tokens.slice(2)],
    };
  }
  return null;
}

export function parseCommandGroups(command: string): ParsedCommandGroup[] {
  const conditionalParts = splitTopLevel(command, ["&&", "||", ";"]);
  const groups: ParsedCommandGroup[] = [];
  let previousOperator: ConditionalOperator | undefined;
  for (const part of conditionalParts) {
    if (part === "&&" || part === "||" || part === ";") {
      previousOperator = part;
      continue;
    }
    const pipeline = splitTopLevel(part, ["|"]).map(parseStage);
    groups.push({
      pipeline,
      previousOperator,
    });
    previousOperator = undefined;
  }
  return groups;
}

export function commandContainsTopLevelPython(command: string): boolean {
  return parseCommandGroups(command).some((group) =>
    group.pipeline.some((stage) => stage.isPython),
  );
}

export function parseStage(stage: string): ParsedStage {
  const tokens = tokenizeShell(stage);
  const commandTokens: string[] = [];
  const parsed: ParsedStage = {
    raw: stage.trim(),
    commandTokens,
    commandText: "",
    isPython: false,
  };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "2>/dev/null") {
      parsed.suppressStderr = true;
      continue;
    }
    if (token === "2>" && tokens[index + 1] === "/dev/null") {
      parsed.suppressStderr = true;
      index += 1;
      continue;
    }
    if (token === "<" && tokens[index + 1]) {
      parsed.stdinPath = normalizeSandboxPath(tokens[index + 1]);
      index += 1;
      continue;
    }
    if (token.startsWith("<") && token.length > 1) {
      parsed.stdinPath = normalizeSandboxPath(token.slice(1));
      continue;
    }
    if (token === ">" && tokens[index + 1]) {
      parsed.stdoutPath = normalizeSandboxPath(tokens[index + 1]);
      parsed.stdoutAppend = false;
      index += 1;
      continue;
    }
    if (token === ">>" && tokens[index + 1]) {
      parsed.stdoutPath = normalizeSandboxPath(tokens[index + 1]);
      parsed.stdoutAppend = true;
      index += 1;
      continue;
    }
    if (token.startsWith(">>") && token.length > 2) {
      parsed.stdoutPath = normalizeSandboxPath(token.slice(2));
      parsed.stdoutAppend = true;
      continue;
    }
    if (token.startsWith(">") && token.length > 1) {
      parsed.stdoutPath = normalizeSandboxPath(token.slice(1));
      parsed.stdoutAppend = false;
      continue;
    }
    commandTokens.push(token);
  }
  parsed.commandText = commandTokens.map(shellEscape).join(" ");
  parsed.isPython = commandTokens[0] === "python" || commandTokens[0] === "python3";
  return parsed;
}
