import { describe, expect, it } from "vitest";

import {
  commandContainsTopLevelPython,
  parseCommandGroups,
  parsePythonInvocation,
} from "../../src/utils/shell";

describe("parsePythonInvocation", () => {
  it("parses python -c invocations", () => {
    expect(parsePythonInvocation(`python -c "print('hello')"`)).toEqual({
      kind: "code",
      argv: ["-c"],
      code: "print('hello')",
    });
  });

  it("parses python script invocations", () => {
    expect(parsePythonInvocation("python /tmp/script.py one two")).toEqual({
      kind: "script",
      path: "/tmp/script.py",
      argv: ["/tmp/script.py", "one", "two"],
    });
  });
});

describe("parseCommandGroups", () => {
  it("splits mixed shell and python commands", () => {
    const groups = parseCommandGroups(`python -c "print('ok')" && grep ok /tmp/out.txt ; echo done`);
    expect(groups).toHaveLength(3);
    expect(groups[0]?.pipeline[0]?.isPython).toBe(true);
    expect(groups[1]?.previousOperator).toBe("&&");
    expect(groups[2]?.previousOperator).toBe(";");
    expect(commandContainsTopLevelPython(`python -c "print('ok')" ; echo done`)).toBe(true);
  });
});
