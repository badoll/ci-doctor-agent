import { describe, expect, it } from "vitest";
import type { FailureContextPack } from "@ci-doctor/core";
import { MockDiagnosisProvider } from "./mock-provider.js";

describe("MockDiagnosisProvider", () => {
  it("keeps low-value step exit messages out of evidence when better signals exist", async () => {
    const context: FailureContextPack = {
      source: "local-file",
      signals: [
        {
          kind: "test",
          title: "pytest test failure",
          message: "AssertionError: assert 200 == 401",
          file: "tests/test_auth.py",
          rawExcerpt: "E AssertionError: assert 200 == 401",
          confidence: 0.9
        },
        {
          kind: "unknown",
          title: "GitHub Actions step error",
          message: "Process completed with exit code 1.",
          rawExcerpt: "##[error]Process completed with exit code 1.",
          confidence: 0.78
        }
      ],
      compactLogExcerpt: "",
      redactionCount: 0,
      tokenBudget: {
        maxLogChars: 20000,
        maxDiffChars: 12000
      }
    };

    const report = await new MockDiagnosisProvider().diagnose(context);
    expect(report.evidence).toHaveLength(1);
    expect(report.evidence[0]?.title).toBe("pytest test failure");
  });
});
