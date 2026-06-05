import { describe, expect, it } from "vitest";
import { buildFailureContextPack, parseChangedFiles, truncateMiddle } from "./index.js";

describe("context builder", () => {
  it("parses changed files from unified diffs", () => {
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
index 123..456 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
-old
+new
diff --git a/tests/auth.test.ts b/tests/auth.test.ts
index 123..456 100644
--- a/tests/auth.test.ts
+++ b/tests/auth.test.ts`;

    expect(parseChangedFiles(diff)).toEqual(["src/auth.ts", "tests/auth.test.ts"]);
  });

  it("redacts before building compact context", () => {
    const context = buildFailureContextPack({
      rawLog: "FAILED tests/test_auth.py::x - token=raw-secret-value",
      diff: "+OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz123456"
    });

    expect(context.compactLogExcerpt).not.toContain("raw-secret-value");
    expect(context.pr?.diffExcerpt).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
    expect(context.redactionCount).toBeGreaterThanOrEqual(2);
  });

  it("truncates context deterministically", () => {
    const text = `${"a".repeat(100)}important-tail`;
    expect(truncateMiddle(text, 60)).toHaveLength(60);

    const context = buildFailureContextPack({
      rawLog: "x".repeat(1000),
      maxLogChars: 120
    });

    expect(context.compactLogExcerpt.length).toBeLessThanOrEqual(120);
    expect(context.tokenBudget.maxLogChars).toBe(120);
  });

  it("carries bounded workflow job metadata into GitHub context", () => {
    const context = buildFailureContextPack({
      rawLog: "FAILED tests/test_auth.py::test_login - AssertionError",
      source: "github-actions",
      repo: "octo-org/octo-repo",
      runId: "123",
      workflowJobs: [
        {
          id: "101",
          name: "test",
          status: "completed",
          conclusion: "failure",
          workflowName: "CI",
          htmlUrl: "https://github.com/octo-org/octo-repo/actions/runs/123/job/101"
        }
      ]
    });

    expect(context.workflowJobs).toEqual([
      {
        id: "101",
        name: "test",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        htmlUrl: "https://github.com/octo-org/octo-repo/actions/runs/123/job/101"
      }
    ]);
  });
});
