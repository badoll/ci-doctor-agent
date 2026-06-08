import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeGitHubClient, githubFixtureKey } from "@ci-doctor/github-client";
import { describe, expect, it } from "vitest";
import { buildCliProgram, runAnalyze, runAnalyzeGithub } from "./index.js";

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

  it("can include read-only local repository context for changed files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ci-doctor-"));
    const logPath = join(dir, "pytest.log");
    const diffPath = join(dir, "pr.diff");
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(logPath, "FAILED tests/test_auth.py::test_login - AssertionError: assert 200 == 401");
    await writeFile(
      diffPath,
      `diff --git a/src/auth.py b/src/auth.py
--- a/src/auth.py
+++ b/src/auth.py
@@ -1,2 +1,2 @@
-def login():
-    return 401
+def login():
+    return 200`
    );
    await writeFile(
      join(dir, "src", "auth.py"),
      ["token=raw-secret-value", "def login():", "    return 200"].join("\n")
    );

    const output = await captureStdout(() =>
      runAnalyze({
        logs: logPath,
        diff: diffPath,
        repoRoot: dir,
        sourceContextLines: "1",
        format: "markdown"
      })
    );

    expect(output).toContain("## Repository Context");
    expect(output).toContain("src/auth.py");
    expect(output).toContain("return 200");
    expect(output).not.toContain("raw-secret-value");
  });

  it("rejects unsupported diagnosis providers without external calls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ci-doctor-"));
    const logPath = join(dir, "pytest.log");
    await writeFile(logPath, "FAILED tests/test_auth.py::test_login - AssertionError");

    await expect(
      runAnalyze({
        logs: logPath,
        provider: "openai",
        format: "markdown"
      })
    ).rejects.toThrow('Diagnosis provider "openai" is not available in this release preview');
  });

  it("prints stable help for local and read-only GitHub commands", async () => {
    const rootHelp = await captureCommanderOutput(["--help"]);
    const analyzeHelp = await captureCommanderOutput(["analyze", "--help"]);
    const githubHelp = await captureCommanderOutput(["analyze-github", "--help"]);

    expect(rootHelp.exitCode).toBe(0);
    expect(rootHelp.stdout).toContain("Diagnose failed CI logs from local files or read-only GitHub ingestion.");
    expect(rootHelp.stdout).toContain("analyze [options]");
    expect(rootHelp.stdout).toContain("analyze-github [options]");
    expect(analyzeHelp.stdout).toContain("Diagnose a local CI log and optional unified diff.");
    expect(analyzeHelp.stdout).toContain("--json");
    expect(githubHelp.stdout).toContain("without posting");
    expect(githubHelp.stdout).toContain("--job-name <name>");
  });

  it("returns a clear commander error for invalid arguments", async () => {
    const output = await captureCommanderOutput(["analyze"]);

    expect(output.exitCode).toBe(1);
    expect(output.stderr).toContain("required option '--logs <path>' not specified");
    expect(output.stderr).toContain("(add --help for usage)");
  });

  it("rejects unreadable local files with a clear message", async () => {
    await expect(
      runAnalyze({
        logs: join(process.cwd(), "examples", "fixtures", "missing.log"),
        format: "markdown"
      })
    ).rejects.toThrow("Unable to read log file");
  });

  it("prints stable JSON output for local fixture analysis", async () => {
    const output = await captureStdout(() =>
      runAnalyze({
        logs: join(process.cwd(), "examples", "fixtures", "pytest-failure.log"),
        diff: join(process.cwd(), "examples", "fixtures", "pr-auth.diff"),
        json: true
      })
    );
    const parsed = JSON.parse(output) as {
      context: { source: string; signals: unknown[]; pr?: { changedFiles: string[] } };
      report: { failureKind: string; rootCause: string; evidence: unknown[] };
    };

    expect(parsed.context.source).toBe("local-file");
    expect(parsed.context.signals.length).toBeGreaterThan(0);
    expect(parsed.context.pr?.changedFiles).toEqual(["src/auth/service.py", "tests/test_auth.py"]);
    expect(parsed.report.failureKind).toBe("test");
    expect(parsed.report.rootCause).toContain("test failure");
    expect(parsed.report.evidence.length).toBeGreaterThan(0);
    expect(output).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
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

  it("prints a markdown report from a fake read-only GitHub client", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 100, runId: 123, name: "build", status: "completed", conclusion: "success" },
          { id: 101, runId: 123, name: "test", status: "completed", conclusion: "failure" }
        ]
      },
      workflowJobLogs: {
        [githubFixtureKey(repository, 101)]: `________________ test_login ________________
> assert response.status_code == 401
E AssertionError: assert 200 == 401
tests/test_auth.py:42: AssertionError
token=raw-secret-value`
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: `diff --git a/tests/test_auth.py b/tests/test_auth.py
--- a/tests/test_auth.py
+++ b/tests/test_auth.py
@@ -1 +1 @@
-old
+new`
      }
    });

    const output = await captureStdout(() =>
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          pr: "456",
          format: "markdown"
        },
        client
      )
    );

    expect(output).toContain("# CI Doctor Report");
    expect(output).toContain("Failure Kind: Test");
    expect(output).toContain("Source: GitHub Actions");
    expect(output).toContain("Repository: octo-org/octo-repo");
    expect(output).toContain("Workflow Run: 123");
    expect(output).toContain("Pull Request: #456");
    expect(output).toContain("Jobs: test (#101, failure)");
    expect(output).toContain("Changed Files: tests/test_auth.py");
    expect(output).not.toContain("build (#100");
    expect(output).not.toContain("raw-secret-value");
  });

  it("can select a workflow job by name from a fake GitHub client", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 100, runId: 123, name: "test", status: "completed", conclusion: "success" },
          { id: 101, runId: 123, name: "lint", status: "completed", conclusion: "success" }
        ]
      },
      workflowJobLogs: {
        [githubFixtureKey(repository, 101)]: `/home/runner/work/app/src/auth.ts
  42:8  error  'user' is assigned a value but never used  no-unused-vars`
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
-old
+new`
      }
    });

    const output = await captureStdout(() =>
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          jobName: ["lint"],
          pr: "456",
          format: "markdown"
        },
        client
      )
    );

    expect(output).toContain("Failure Kind: Lint");
    expect(output).toContain("ESLint error");
    expect(output).toContain("Jobs: lint (#101, success)");
    expect(output).toContain("Changed Files: src/auth.ts");
  });

  it("can explicitly include all workflow jobs from a fake GitHub client", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 100, runId: 123, name: "build", status: "completed", conclusion: "success" },
          { id: 101, runId: 123, name: "lint", status: "completed", conclusion: "failure" }
        ]
      },
      workflowJobLogs: {
        [githubFixtureKey(repository, 100)]: "Build finished successfully.",
        [githubFixtureKey(repository, 101)]: `/home/runner/work/app/src/auth.ts
  42:8  error  'user' is assigned a value but never used  no-unused-vars`
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
-old
+new`
      }
    });

    const output = await captureStdout(() =>
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          allJobs: true,
          pr: "456",
          format: "markdown"
        },
        client
      )
    );

    expect(output).toContain("Failure Kind: Lint");
    expect(output).toContain("Jobs: build (#100, success), lint (#101, failure)");
  });

  it("records job id metadata for a direct workflow job log", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowJobLogs: {
        [githubFixtureKey(repository, 777)]: "FAILED tests/test_auth.py::test_login - AssertionError"
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: "diff --git a/tests/test_auth.py b/tests/test_auth.py\n+new"
      }
    });

    const output = await captureStdout(() =>
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          jobId: "777",
          pr: "456",
          json: true
        },
        client
      )
    );
    const parsed = JSON.parse(output) as { context: { workflowJobs?: Array<{ id: string }> } };

    expect(parsed.context.workflowJobs).toEqual([{ id: "777" }]);
  });

  it("can include local checkout context during fake GitHub analysis", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const repoRoot = await mkdtemp(join(tmpdir(), "ci-doctor-repo-"));
    await mkdir(join(repoRoot, "src"), { recursive: true });
    await writeFile(join(repoRoot, "src", "auth.ts"), ["export function login() {", "  return 200;", "}"].join("\n"));
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,2 +1,2 @@
-export function login() {
-  return 401;
+export function login() {
+  return 200;`;
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 101, runId: 123, name: "test", status: "completed", conclusion: "failure" }
        ]
      },
      workflowJobLogs: {
        [githubFixtureKey(repository, 101)]: "FAILED tests/test_auth.py::test_login - AssertionError"
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: diff
      }
    });

    const output = await captureStdout(() =>
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          pr: "456",
          repoRoot,
          sourceContextLines: "1",
          format: "markdown"
        },
        client
      )
    );

    expect(output).toContain("Jobs: test (#101, failure)");
    expect(output).toContain("## Repository Context");
    expect(output).toContain("src/auth.ts");
    expect(output).toContain("return 200");
  });

  it("rejects missing named workflow jobs with a clear message", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 100, runId: 123, name: "test", status: "completed", conclusion: "failure" }
        ]
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: "diff --git a/a.py b/a.py\n+new"
      }
    });

    await expect(
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          jobName: ["lint"],
          pr: "456"
        },
        client
      )
    ).rejects.toThrow("Workflow run 123 did not include job name(s): lint.");
  });

  it("rejects default run analysis when no failed jobs are available", async () => {
    const repository = { owner: "octo-org", repo: "octo-repo" };
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 100, runId: 123, name: "build", status: "completed", conclusion: "success" }
        ]
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: "diff --git a/a.py b/a.py\n+new"
      }
    });

    await expect(
      runAnalyzeGithub(
        {
          repo: "octo-org/octo-repo",
          runId: "123",
          pr: "456"
        },
        client
      )
    ).rejects.toThrow("No failed workflow jobs found for run 123.");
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

async function captureCommanderOutput(argv: string[]): Promise<{ stdout: string; stderr: string; exitCode?: number }> {
  let stdout = "";
  let stderr = "";
  const program = buildCliProgram();
  program.exitOverride();
  for (const command of program.commands) {
    command.exitOverride();
  }
  program.configureOutput({
    writeOut: (value) => {
      stdout += value;
    },
    writeErr: (value) => {
      stderr += value;
    }
  });

  try {
    await program.parseAsync(argv, { from: "user" });
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    if (isCommanderError(error)) {
      return { stdout, stderr, exitCode: error.exitCode };
    }
    throw error;
  }
}

function isCommanderError(error: unknown): error is { exitCode: number } {
  return typeof error === "object" && error !== null && "exitCode" in error;
}
