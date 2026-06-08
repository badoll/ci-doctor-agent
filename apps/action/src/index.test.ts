import { describe, expect, it } from "vitest";
import { buildActionDryRunSummary, readActionDryRunInput, runActionDryRun } from "./index.js";

describe("GitHub Action dry-run boundary", () => {
  it("builds a safe dry-run summary without posting or modifying repositories", () => {
    const summary = buildActionDryRunSummary({
      repo: "octo-org/octo-repo",
      runId: "123",
      pr: "456",
      repoRoot: ".",
      format: "json"
    });

    expect(summary).toEqual(
      expect.objectContaining({
        mode: "dry-run",
        provider: "mock",
        deliveryMode: "dry-run",
        format: "json",
        created: false,
        posting: false,
        rerunWorkflows: false,
        modifiesRepository: false
      })
    );
    expect(summary.commandPreview).toBe(
      "pnpm ci-doctor analyze-github --repo octo-org/octo-repo --run-id 123 --pr 456 --repo-root . --provider mock --format json"
    );
  });

  it("reads GitHub Action INPUT values for a job-id dry-run preview", () => {
    const input = readActionDryRunInput({
      INPUT_MODE: "dry-run",
      INPUT_DELIVERY_MODE: "dry-run",
      INPUT_PROVIDER: "mock",
      INPUT_REPO: "octo-org/octo-repo",
      INPUT_JOB_ID: "789",
      INPUT_PR: "456"
    });
    const summary = buildActionDryRunSummary(input);

    expect(summary.commandPreview).toBe(
      "pnpm ci-doctor analyze-github --repo octo-org/octo-repo --job-id 789 --pr 456 --provider mock --format markdown"
    );
  });

  it("prints a dry-run summary through the action runner", () => {
    const output: string[] = [];

    runActionDryRun(
      {
        INPUT_REPO: "octo-org/octo-repo",
        INPUT_RUN_ID: "123",
        INPUT_PR: "456"
      },
      (message) => output.push(message)
    );

    expect(output[0]).toBe("# CI Doctor Action Dry Run");
    expect(output.join("\n")).toContain('"posting": false');
    expect(output.join("\n")).toContain("pnpm ci-doctor analyze-github");
  });

  it("rejects unavailable posting, provider, and ambiguous command modes locally", () => {
    expect(() => buildActionDryRunSummary({ deliveryMode: "post" })).toThrow(
      'GitHub Action delivery mode "post" is not available'
    );
    expect(() => buildActionDryRunSummary({ provider: "openai" })).toThrow(
      'GitHub Action provider "openai" is not available'
    );
    expect(() => buildActionDryRunSummary({ runId: "123", jobId: "789" })).toThrow(
      "Provide at most one of run-id or job-id"
    );
  });
});
