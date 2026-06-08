import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFailureContextPack, buildRepositoryContext, parseChangedFiles, truncateMiddle } from "./index.js";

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

  it("redacts modern GitHub token prefixes before returning context", () => {
    const rawTokens = [
      "gho_1234567890abcdefghijklmnopqrstuvwxyz",
      "ghu_1234567890abcdefghijklmnopqrstuvwxyz",
      "ghs_1234567890abcdefghijklmnopqrstuvwxyz"
    ];
    const context = buildFailureContextPack({
      rawLog: `FAILED tests/test_auth.py::x - ${rawTokens[0]}`,
      diff: `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
-old
+${rawTokens[1]}`,
      prNumber: 456,
      prDiffUnavailableReason: `Unable to fetch PR diff: 403 Forbidden for token ${rawTokens[2]}`
    });
    const serialized = JSON.stringify(context);

    for (const token of rawTokens) {
      expect(serialized).not.toContain(token);
    }
    expect(context.pr?.number).toBe(456);
    expect(context.pr?.diffUnavailableReason).toContain("[REDACTED:github-token]");
    expect(context.redactionCount).toBeGreaterThanOrEqual(rawTokens.length);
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

  it("builds redacted source context around changed file hunks", async () => {
    const repoRoot = await createTempRepo();
    await mkdir(join(repoRoot, "src"), { recursive: true });
    await writeFile(
      join(repoRoot, "src", "auth.ts"),
      [
        "export function login(password: string) {",
        "  const token = \"raw-secret-value\";",
        "  if (password === \"wrong\") {",
        "    return 200;",
        "  }",
        "  return 401;",
        "}"
      ].join("\n")
    );
    const diff = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -2,3 +2,3 @@
-  if (password === "wrong") {
-    return 401;
+  if (password === "wrong") {
+    return 200;`;

    const context = await buildRepositoryContext({
      repoRoot,
      diff,
      contextLines: 1
    });

    expect(context.files).toHaveLength(1);
    expect(context.files[0]).toMatchObject({
      path: "src/auth.ts",
      status: "included",
      startLine: 1,
      endLine: 5
    });
    expect(context.files[0]?.excerpt).toContain("return 200");
    expect(context.files[0]?.excerpt).not.toContain("raw-secret-value");
    expect(context.redactionCount).toBeGreaterThanOrEqual(1);
  });

  it("truncates repository context using explicit budgets", async () => {
    const repoRoot = await createTempRepo();
    await mkdir(join(repoRoot, "src"), { recursive: true });
    await writeFile(join(repoRoot, "src", "large.ts"), Array.from({ length: 80 }, (_, index) => `line ${index}`).join("\n"));
    const diff = `diff --git a/src/large.ts b/src/large.ts
--- a/src/large.ts
+++ b/src/large.ts
@@ -20,1 +20,1 @@
-old
+new`;

    const context = await buildRepositoryContext({
      repoRoot,
      diff,
      contextLines: 20,
      maxFileChars: 120,
      maxTotalChars: 120
    });

    expect(context.files[0]?.status).toBe("included");
    expect(context.files[0]?.truncated).toBe(true);
    expect(context.files[0]?.excerpt?.length).toBeLessThanOrEqual(120);
  });

  it("records missing files without throwing", async () => {
    const repoRoot = await createTempRepo();
    const diff = `diff --git a/src/missing.ts b/src/missing.ts
--- a/src/missing.ts
+++ b/src/missing.ts
@@ -1 +1 @@
-old
+new`;

    const context = await buildRepositoryContext({ repoRoot, diff });

    expect(context.files).toEqual([
      {
        path: "src/missing.ts",
        status: "missing",
        truncated: false,
        reason: "file not found in local checkout"
      }
    ]);
  });

  it("skips paths that resolve outside the repository root", async () => {
    const repoRoot = await createTempRepo();
    const diff = `diff --git a/../secret.txt b/../secret.txt
--- a/../secret.txt
+++ b/../secret.txt
@@ -1 +1 @@
-old
+new`;

    const context = await buildRepositoryContext({ repoRoot, diff });

    expect(context.files[0]).toMatchObject({
      path: "../secret.txt",
      status: "skipped",
      reason: "path resolves outside repository root"
    });
  });
});

async function createTempRepo(): Promise<string> {
  return mkdtemp(join(tmpdir(), "ci-doctor-repo-"));
}
