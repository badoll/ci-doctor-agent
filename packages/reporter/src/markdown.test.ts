import { describe, expect, it } from "vitest";
import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";
import { renderMarkdownReport } from "./markdown.js";

describe("markdown reporter", () => {
  it("renders required sections and redacts secrets", () => {
    const report: DiagnosisReport = {
      failureKind: "test",
      confidence: 0.9,
      rootCause: "A test failed with token=raw-secret-value and gho_1234567890abcdefghijklmnopqrstuvwxyz",
      evidence: [
        {
          title: "pytest failure",
          message: "Assertion failed",
          file: "tests/test_auth.py",
          line: 42,
          excerpt: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890 ghu_1234567890abcdefghijklmnopqrstuvwxyz",
          confidence: 0.9
        }
      ],
      suggestedFix: "Fix the auth branch.",
      autoFixEligibility: "not_eligible",
      riskLevel: "low"
    };

    const markdown = renderMarkdownReport(report);
    expect(markdown).toContain("# CI Doctor Report");
    expect(markdown).toContain("## Summary");
    expect(markdown).toContain("## Root Cause");
    expect(markdown).toContain("## Evidence");
    expect(markdown).toContain("## Suggested Fix");
    expect(markdown).toContain("## Auto-fix Eligibility");
    expect(markdown).toContain("## Risk");
    expect(markdown).not.toContain("raw-secret-value");
    expect(markdown).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
    expect(markdown).not.toContain("gho_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(markdown).not.toContain("ghu_1234567890abcdefghijklmnopqrstuvwxyz");
  });

  it("includes local context summary when provided", () => {
    const report: DiagnosisReport = {
      failureKind: "dependency",
      confidence: 0.8,
      rootCause: "CI could not resolve a dependency.",
      evidence: [],
      suggestedFix: "Check the lockfile.",
      autoFixEligibility: "not_eligible",
      riskLevel: "medium"
    };
    const context: FailureContextPack = {
      source: "local-file",
      pr: {
        changedFiles: ["packages/api/package.json", "pnpm-lock.yaml"]
      },
      signals: [],
      compactLogExcerpt: "",
      redactionCount: 2,
      tokenBudget: {
        maxLogChars: 20000,
        maxDiffChars: 12000
      }
    };

    const markdown = renderMarkdownReport(report, { context });
    expect(markdown).toContain("Failure Kind: Dependency");
    expect(markdown).toContain("Changed Files: packages/api/package.json, pnpm-lock.yaml");
    expect(markdown).toContain("Redactions Applied: 2");
  });

  it("includes bounded GitHub job metadata when provided", () => {
    const report: DiagnosisReport = {
      failureKind: "test",
      confidence: 0.9,
      rootCause: "A GitHub Actions test job failed.",
      evidence: [],
      suggestedFix: "Inspect the failing job.",
      autoFixEligibility: "not_eligible",
      riskLevel: "low"
    };
    const context: FailureContextPack = {
      source: "github-actions",
      repo: "octo-org/octo-repo",
      runId: "123",
      workflowJobs: [
        {
          id: "101",
          name: "test",
          status: "completed",
          conclusion: "failure",
          workflowName: "CI"
        }
      ],
      pr: {
        number: 456,
        changedFiles: ["tests/test_auth.py"],
        diffUnavailableReason: "403 for ghs_1234567890abcdefghijklmnopqrstuvwxyz"
      },
      signals: [],
      compactLogExcerpt: "",
      redactionCount: 0,
      tokenBudget: {
        maxLogChars: 20000,
        maxDiffChars: 12000
      }
    };

    const markdown = renderMarkdownReport(report, { context });
    expect(markdown).toContain("Source: GitHub Actions");
    expect(markdown).toContain("Repository: octo-org/octo-repo");
    expect(markdown).toContain("Workflow Run: 123");
    expect(markdown).toContain("Pull Request: #456");
    expect(markdown).toContain("Pull Request Diff: Unavailable");
    expect(markdown).not.toContain("ghs_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(markdown).toContain("Jobs: CI / test (#101, failure)");
  });

  it("renders repository context snippets and redacts them", () => {
    const report: DiagnosisReport = {
      failureKind: "test",
      confidence: 0.9,
      rootCause: "A nearby source change appears related.",
      evidence: [],
      suggestedFix: "Review the changed source.",
      autoFixEligibility: "not_eligible",
      riskLevel: "low"
    };
    const context: FailureContextPack = {
      source: "local-file",
      repositoryContext: {
        redactionCount: 1,
        tokenBudget: {
          maxFiles: 8,
          maxFileChars: 4000,
          maxTotalChars: 16000,
          contextLines: 20
        },
        files: [
          {
            path: "src/auth.ts",
            status: "included",
            startLine: 10,
            endLine: 12,
            excerpt: "10 | const token = raw-secret-value;\n11 | return 200;",
            truncated: false
          },
          {
            path: "src/missing.ts",
            status: "missing",
            truncated: false,
            reason: "file not found in local checkout"
          }
        ]
      },
      signals: [],
      compactLogExcerpt: "",
      redactionCount: 1,
      tokenBudget: {
        maxLogChars: 20000,
        maxDiffChars: 12000
      }
    };

    const markdown = renderMarkdownReport(report, { context });
    expect(markdown).toContain("## Repository Context");
    expect(markdown).toContain("src/auth.ts");
    expect(markdown).toContain("Status: Included");
    expect(markdown).toContain("src/missing.ts");
    expect(markdown).not.toContain("raw-secret-value");
  });
});
