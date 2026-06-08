import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeGitHubClient, githubFixtureKey } from "@ci-doctor/github-client";
import { describe, expect, it } from "vitest";
import {
  buildActionDryRunSummary,
  buildActionRequest,
  parseActionEventDefaults,
  readActionInput,
  resolveActionRequest,
  runAction
} from "./index.js";

describe("GitHub Action safe diagnose boundary", () => {
  const repository = { owner: "octo-org", repo: "octo-repo" };

  it("reads GitHub Action INPUT values and safe defaults", () => {
    const input = readActionInput({
      INPUT_MODE: "diagnose",
      INPUT_DELIVERY: "step-summary",
      INPUT_PROVIDER: "mock",
      INPUT_REPO: "octo-org/octo-repo",
      INPUT_RUN_ID: "123",
      INPUT_PR: "456",
      INPUT_REPO_ROOT: ".",
      INPUT_OUTPUT_FILE: "ci-doctor.md"
    });
    const request = buildActionRequest(input, { GITHUB_STEP_SUMMARY: "/tmp/summary.md" });

    expect(input).toEqual({
      mode: "diagnose",
      delivery: "step-summary",
      deliveryMode: undefined,
      provider: "mock",
      repo: "octo-org/octo-repo",
      runId: "123",
      jobId: undefined,
      pr: "456",
      repoRoot: ".",
      outputFile: "ci-doctor.md"
    });
    expect(request).toEqual(
      expect.objectContaining({
        mode: "diagnose",
        delivery: "step-summary",
        provider: "mock",
        repo: "octo-org/octo-repo",
        runId: "123",
        pr: "456"
      })
    );
  });

  it("parses workflow_run events for repository, run id, and PR number", async () => {
    const event = {
      repository: { full_name: "fallback/repo" },
      workflow_run: {
        id: 123,
        repository: { full_name: "octo-org/octo-repo" },
        pull_requests: [{ number: 456 }]
      }
    };
    const dir = await createTempDir();
    const eventPath = join(dir, "event.json");
    await writeFile(eventPath, JSON.stringify(event), "utf8");

    expect(parseActionEventDefaults(event)).toEqual({
      repo: "octo-org/octo-repo",
      runId: "123",
      pr: "456"
    });
    await expect(
      resolveActionRequest(
        readActionInput({ INPUT_MODE: "diagnose" }),
        {
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_STEP_SUMMARY: join(dir, "summary.md")
        }
      )
    ).resolves.toEqual(
      expect.objectContaining({
        repo: "octo-org/octo-repo",
        runId: "123",
        pr: "456"
      })
    );
  });

  it("lets explicit inputs override env and workflow_run event values", () => {
    const request = buildActionRequest(
      {
        repo: "explicit/repo",
        runId: "222",
        pr: "333"
      },
      {
        GITHUB_REPOSITORY: "env/repo",
        GITHUB_STEP_SUMMARY: "/tmp/summary.md"
      },
      {
        repo: "event/repo",
        runId: "111",
        pr: "444"
      }
    );
    const jobRequest = buildActionRequest(
      {
        jobId: "999"
      },
      {
        GITHUB_REPOSITORY: "env/repo",
        GITHUB_STEP_SUMMARY: "/tmp/summary.md"
      },
      {
        runId: "111",
        pr: "444"
      }
    );

    expect(request).toEqual(
      expect.objectContaining({
        repo: "explicit/repo",
        runId: "222",
        pr: "333"
      })
    );
    expect(jobRequest).toEqual(
      expect.objectContaining({
        repo: "env/repo",
        runId: undefined,
        jobId: "999",
        pr: "444"
      })
    );
  });

  it("keeps dry-run mode as a command preview and safety summary", () => {
    const summary = buildActionDryRunSummary({
      delivery: "stdout",
      repo: "octo-org/octo-repo",
      runId: "123",
      pr: "456",
      repoRoot: "."
    });

    expect(summary).toEqual(
      expect.objectContaining({
        mode: "dry-run",
        provider: "mock",
        delivery: "stdout",
        created: false,
        posting: false,
        rerunWorkflows: false,
        modifiesRepository: false
      })
    );
    expect(summary.commandPreview).toBe(
      "pnpm ci-doctor analyze-github --repo octo-org/octo-repo --run-id 123 --pr 456 --repo-root . --provider mock --format markdown"
    );
  });

  it("runs fake GitHub diagnosis and writes the full report to Step Summary", async () => {
    const dir = await createTempDir();
    const summaryPath = join(dir, "step-summary.md");
    await writeFile(summaryPath, "", "utf8");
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
    const stdout: string[] = [];

    const result = await runAction(
      {
        INPUT_MODE: "diagnose",
        INPUT_DELIVERY: "step-summary",
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_RUN_ID: "123",
        INPUT_PR: "456",
        GITHUB_STEP_SUMMARY: summaryPath
      },
      {
        githubClient: client,
        stdout: (message) => stdout.push(message)
      }
    );
    const summary = await readFile(summaryPath, "utf8");

    expect(result.summary).toEqual(
      expect.objectContaining({
        mode: "diagnose",
        delivery: "step-summary",
        repository: "octo-org/octo-repo",
        runId: "123",
        pr: 456,
        diffAvailable: true,
        posting: false,
        rerunWorkflows: false,
        modifiesRepository: false
      })
    );
    expect(summary).toContain("# CI Doctor Report");
    expect(summary).toContain("Failure Kind: Test");
    expect(summary).toContain("Pull Request: #456");
    expect(summary).toContain("Changed Files: tests/test_auth.py");
    expect(summary).toContain("Pull Request Diff: Loaded for #456.");
    expect(summary).toContain("Safety: no pull request comment was posted");
    expect(summary).not.toContain("raw-secret-value");
    expect(stdout.join("\n")).toContain("diagnosis complete; report written to GitHub Step Summary");
    expect(stdout.join("\n")).not.toContain("# CI Doctor Report");
  });

  it("continues with log diagnosis when no PR number is available and writes an optional output file", async () => {
    const dir = await createTempDir();
    const summaryPath = join(dir, "step-summary.md");
    const outputFile = join(dir, "report.md");
    await writeFile(summaryPath, "", "utf8");
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [githubFixtureKey(repository, 123)]: [
          { id: 101, runId: 123, name: "test", status: "completed", conclusion: "failure" }
        ]
      },
      workflowJobLogs: {
        [githubFixtureKey(repository, 101)]: "FAILED tests/test_auth.py::test_login - AssertionError"
      }
    });

    const result = await runAction(
      {
        INPUT_MODE: "diagnose",
        INPUT_DELIVERY: "step-summary",
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_RUN_ID: "123",
        INPUT_OUTPUT_FILE: outputFile,
        GITHUB_STEP_SUMMARY: summaryPath
      },
      { githubClient: client, stdout: () => undefined }
    );
    const summary = await readFile(summaryPath, "utf8");
    const fileReport = await readFile(outputFile, "utf8");

    expect(result.summary).toEqual(
      expect.objectContaining({
        diffAvailable: false,
        pr: undefined
      })
    );
    expect(summary).toContain("Pull Request Diff: Unavailable");
    expect(summary).toContain("Changed Files: None detected");
    expect(fileReport).toContain("Pull Request Diff: Unavailable");
  });

  it("supports stdout and file report delivery without posting", async () => {
    const dir = await createTempDir();
    const outputFile = join(dir, "report.md");
    const client = new FakeGitHubClient({
      workflowJobLogs: {
        [githubFixtureKey(repository, 777)]: "FAILED tests/test_auth.py::test_login - AssertionError"
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: "diff --git a/tests/test_auth.py b/tests/test_auth.py\n+new"
      }
    });
    const stdout: string[] = [];

    await runAction(
      {
        INPUT_MODE: "diagnose",
        INPUT_DELIVERY: "stdout",
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_JOB_ID: "777",
        INPUT_PR: "456"
      },
      { githubClient: client, stdout: (message) => stdout.push(message) }
    );
    await runAction(
      {
        INPUT_MODE: "diagnose",
        INPUT_DELIVERY: "file",
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_JOB_ID: "777",
        INPUT_PR: "456",
        INPUT_OUTPUT_FILE: outputFile
      },
      { githubClient: client, stdout: () => undefined }
    );

    expect(stdout.join("\n")).toContain("# CI Doctor Report");
    expect(await readFile(outputFile, "utf8")).toContain("# CI Doctor Report");
  });

  it("rejects unsupported providers and unsafe delivery/posting modes before diagnosis", async () => {
    await expect(
      runAction({
        INPUT_MODE: "diagnose",
        INPUT_PROVIDER: "openai",
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_RUN_ID: "123",
        GITHUB_STEP_SUMMARY: "/tmp/summary.md"
      })
    ).rejects.toThrow('GitHub Action provider "openai" is not supported');
    expect(() => buildActionRequest({ delivery: "post-comment" })).toThrow("PR comments");
    expect(() => buildActionRequest({ deliveryMode: "post" })).toThrow("PR comments");
    expect(() => buildActionRequest({ runId: "123", jobId: "777" })).toThrow("Provide at most one");
  });
});

async function createTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "ci-doctor-action-"));
}
