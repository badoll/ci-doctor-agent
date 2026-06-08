import { describe, expect, it } from "vitest";
import type { FailureContextPack } from "@ci-doctor/core";
import { createDiagnosisProvider, DiagnosisProviderSelectionError, renderModelReadyContext } from "./index.js";
import { MockDiagnosisProvider } from "./providers/mock-provider.js";

describe("provider boundary", () => {
  it("uses the mock provider by default", () => {
    expect(createDiagnosisProvider()).toBeInstanceOf(MockDiagnosisProvider);
    expect(createDiagnosisProvider({ provider: "mock" })).toBeInstanceOf(MockDiagnosisProvider);
  });

  it("rejects unavailable real providers locally", () => {
    expect(() => createDiagnosisProvider({ provider: "openai" })).toThrow(DiagnosisProviderSelectionError);
    expect(() => createDiagnosisProvider({ provider: "anthropic" })).toThrow(
      'Diagnosis provider "anthropic" is not available in this release preview'
    );
  });

  it("renders deterministic redacted model-ready context", () => {
    const context: FailureContextPack = {
      source: "github-actions",
      repo: "octo-org/octo-repo",
      runId: "123",
      workflowJobs: [{ id: "101", name: "test", conclusion: "failure" }],
      pr: {
        number: 456,
        changedFiles: ["src/auth.ts"],
        diffExcerpt: "+OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz123456\n+ghu_1234567890abcdefghijklmnopqrstuvwxyz"
      },
      repositoryContext: {
        redactionCount: 0,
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
            startLine: 1,
            endLine: 2,
            excerpt: "1 | ghs_1234567890abcdefghijklmnopqrstuvwxyz\n2 | return 200",
            truncated: false
          }
        ]
      },
      signals: [
        {
          kind: "test",
          title: "pytest test failure",
          message: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890",
          file: "tests/test_auth.py",
          rawExcerpt: "FAILED with ghr_1234567890abcdefghijklmnopqrstuvwxyz",
          confidence: 0.9
        }
      ],
      compactLogExcerpt:
        "GITHUB_TOKEN=github_pat_1234567890abcdefghijklmnopqrstuvwxyzABCDE\nTOKEN=gho_1234567890abcdefghijklmnopqrstuvwxyz",
      redactionCount: 0,
      tokenBudget: {
        maxLogChars: 20000,
        maxDiffChars: 12000
      }
    };

    const rendered = renderModelReadyContext(context);

    expect(rendered).toContain("# CI Doctor Model Context");
    expect(rendered).toContain("Workflow Jobs: test (#101, failure)");
    expect(rendered).toContain("Changed Files: src/auth.ts");
    expect(rendered).toContain("File 1: src/auth.ts lines 1-2");
    expect(rendered).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
    expect(rendered).not.toContain("gho_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(rendered).not.toContain("ghu_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(rendered).not.toContain("ghs_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(rendered).not.toContain("ghr_1234567890abcdefghijklmnopqrstuvwxyz");
    expect(rendered).not.toContain("github_pat_1234567890abcdefghijklmnopqrstuvwxyzABCDE");
    expect(rendered).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
  });
});
