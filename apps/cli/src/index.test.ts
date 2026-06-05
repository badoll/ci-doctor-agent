import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runAnalyze } from "./index.js";

describe("CLI analyze", () => {
  it("prints a markdown report for local files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ci-doctor-"));
    const logPath = join(dir, "pytest.log");
    const diffPath = join(dir, "pr.diff");
    await writeFile(
      logPath,
      `________________ test_login ________________
> assert response.status_code == 401
E AssertionError: assert 200 == 401
tests/test_auth.py:42: AssertionError`
    );
    await writeFile(
      diffPath,
      `diff --git a/tests/test_auth.py b/tests/test_auth.py
--- a/tests/test_auth.py
+++ b/tests/test_auth.py`
    );

    const output = await captureStdout(() => runAnalyze({ logs: logPath, diff: diffPath, format: "markdown" }));

    expect(output).toContain("# CI Doctor Report");
    expect(output).toContain("Root Cause");
    expect(output).toContain("pytest");
  });

  it.each([
    ["pytest-failure.log", "Test", "pytest test failure"],
    ["vitest-failure.log", "Test", "Vitest/Jest test failure"],
    ["typescript-failure.log", "Typecheck", "TypeScript TS2322"],
    ["eslint-failure.log", "Lint", "ESLint error"],
    ["dependency-failure.log", "Dependency", "Module not found"],
    ["build-failure.log", "Build", "Build tool error"],
    ["infra-timeout.log", "Infra", "CI job timeout or cancellation"]
  ])("prints a %s markdown diagnosis from fixtures", async (fixture, failureKind, evidenceTitle) => {
    const output = await captureStdout(() =>
      runAnalyze({
        logs: join(process.cwd(), "examples", "fixtures", fixture),
        diff: join(process.cwd(), "examples", "fixtures", "pr-auth.diff"),
        format: "markdown"
      })
    );

    expect(output).toContain("# CI Doctor Report");
    expect(output).toContain(`Failure Kind: ${failureKind}`);
    expect(output).toContain("Changed Files: src/auth/service.py, tests/test_auth.py");
    expect(output).toContain(evidenceTitle);
    expect(output).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
  });
});

async function captureStdout(run: () => Promise<void>): Promise<string> {
  let output = "";
  const originalWrite = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    output += chunk.toString();
    return true;
  }) as typeof process.stdout.write;

  try {
    await run();
  } finally {
    process.stdout.write = originalWrite;
  }

  return output;
}
