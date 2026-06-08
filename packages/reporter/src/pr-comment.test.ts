import { describe, expect, it } from "vitest";
import type { DiagnosisReport } from "@ci-doctor/core";
import {
  PULL_REQUEST_COMMENT_MARKER,
  renderPullRequestComment,
  renderPullRequestCommentBody
} from "./pr-comment.js";

describe("pull request comment renderer", () => {
  it("renders a redacted human-review comment body", () => {
    const report: DiagnosisReport = {
      failureKind: "test",
      confidence: 0.9,
      rootCause: "A test failed with token=raw-secret-value.",
      evidence: [
        {
          title: "pytest failure",
          message: "Assertion failed",
          excerpt: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890",
          confidence: 0.9
        }
      ],
      suggestedFix: "Review the auth behavior.",
      autoFixEligibility: "not_eligible",
      riskLevel: "low"
    };

    const body = renderPullRequestComment(report);

    expect(body).toContain(PULL_REQUEST_COMMENT_MARKER);
    expect(body).toContain("# CI Doctor Report");
    expect(body).toContain("prepared this diagnosis for human review");
    expect(body).toContain("did not modify the repository");
    expect(body).toContain("create branches");
    expect(body).toContain("create pull requests");
    expect(body).not.toContain("raw-secret-value");
    expect(body).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
  });

  it("wraps already-rendered markdown and redacts it before comment delivery", () => {
    const body = renderPullRequestCommentBody(`# CI Doctor Report

token=raw-secret-value
ghr_1234567890abcdefghijklmnopqrstuvwxyz
github_pat_1234567890abcdefghijklmnopqrstuvwxyzABCDE

## Suggested Fix
Review the failing test.`);

    expect(body).toContain(PULL_REQUEST_COMMENT_MARKER);
    expect(body).toContain("Review the failing test.");
    expect(body).not.toContain("raw-secret-value");
    expect(body).not.toContain("ghr_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(body).not.toContain("github_pat_1234567890abcdefghijklmnopqrstuvwxyzABCDE");
  });

  it("limits long comment bodies and points readers to the full report", () => {
    const body = renderPullRequestCommentBody(`# CI Doctor Report

${"Long evidence line.\n".repeat(200)}`, {
      maxBodyChars: 900,
      fullReportLocation: "the GitHub Actions Step Summary"
    });

    expect(body.length).toBeLessThanOrEqual(900);
    expect(body).toContain(PULL_REQUEST_COMMENT_MARKER);
    expect(body).toContain("Comment truncated");
    expect(body).toContain("the GitHub Actions Step Summary");
    expect(body).toContain("did not modify the repository");
  });
});
