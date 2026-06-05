import { describe, expect, it } from "vitest";
import type { DiagnosisReport } from "@ci-doctor/core";
import { renderPullRequestComment } from "./pr-comment.js";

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

    expect(body).toContain("<!-- ci-doctor-agent:diagnosis-report -->");
    expect(body).toContain("# CI Doctor Report");
    expect(body).toContain("prepared this diagnosis for human review");
    expect(body).toContain("did not modify the repository");
    expect(body).not.toContain("raw-secret-value");
    expect(body).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
  });
});
