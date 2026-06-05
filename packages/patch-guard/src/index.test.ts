import { describe, expect, it } from "vitest";
import { analyzePatch, evaluatePatchProposal } from "./index.js";

describe("patch guard", () => {
  it("detects skipped tests and disabled tests", () => {
    const findings = analyzePatch(`diff --git a/tests/auth.test.ts b/tests/auth.test.ts
--- a/tests/auth.test.ts
+++ b/tests/auth.test.ts
@@ -1 +1,3 @@
+test.skip("rejects bad passwords", () => {})
+pytestmark = pytest.mark.skip(reason="broken")
+@Disabled`);

    expect(findings.map((finding) => finding.ruleId)).toEqual(
      expect.arrayContaining(["add-js-test-skip", "add-pytest-skip", "add-disabled-test"])
    );
  });

  it("detects focused tests and expected-failure markers", () => {
    const findings = analyzePatch(`diff --git a/tests/auth.test.ts b/tests/auth.test.ts
--- a/tests/auth.test.ts
+++ b/tests/auth.test.ts
@@ -1 +1,4 @@
+describe.only("auth", () => {})
+fit("only this case", () => {})
+pytestmark = pytest.mark.xfail(reason="still broken")
+it.only("accepts legacy behavior", () => {})`);

    expect(findings.map((finding) => finding.ruleId)).toEqual(
      expect.arrayContaining(["add-focused-js-test", "add-pytest-xfail"])
    );
  });

  it("detects lint and typecheck suppressions", () => {
    const findings = analyzePatch(`diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1,3 @@
+// eslint-disable-next-line no-explicit-any
+// @ts-ignore
+const value: any = legacyInput`);

    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ruleId: "add-eslint-disable", severity: "warning" }),
        expect.objectContaining({ ruleId: "add-typescript-suppression", severity: "warning" })
      ])
    );
  });

  it("detects CI bypasses, deleted tests, removed steps, and coverage lowering", () => {
    const findings = analyzePatch(`diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -1,6 +1,5 @@
-      - name: Typecheck
-        run: pnpm typecheck
+      - run: pnpm test || true
+        continue-on-error: true
diff --git a/tests/session.test.ts b/tests/session.test.ts
deleted file mode 100644
--- a/tests/session.test.ts
+++ /dev/null
@@ -1 +0,0 @@
-test("x", () => {})
diff --git a/vitest.config.ts b/vitest.config.ts
--- a/vitest.config.ts
+++ b/vitest.config.ts
@@ -1 +1 @@
+coverage: { lines: 50 }`);

    expect(findings.map((finding) => finding.ruleId)).toEqual(
      expect.arrayContaining([
        "remove-ci-quality-step",
        "add-command-or-true",
        "add-continue-on-error",
        "delete-test-file",
        "lower-coverage-threshold"
      ])
    );
  });

  it("detects command flags that bypass test discovery or execution", () => {
    const findings = analyzePatch(`diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -1 +1,5 @@
+      - run: vitest --passWithNoTests
+      - run: pytest --continue-on-collection-errors
+      - run: mvn test -DskipTests
+      - run: ./gradlew build -x test
+      - run: pytest --ignore tests/auth`);

    expect(findings.map((finding) => finding.ruleId)).toEqual(
      expect.arrayContaining([
        "add-pass-with-no-tests",
        "add-pytest-ignore-failure",
        "add-maven-test-skip",
        "add-gradle-test-skip"
      ])
    );
  });

  it("detects deleted workflow files", () => {
    const findings = analyzePatch(`diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
deleted file mode 100644
--- a/.github/workflows/ci.yml
+++ /dev/null
@@ -1 +0,0 @@
-name: CI`);

    expect(findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ ruleId: "delete-workflow-file", severity: "blocker" })])
    );
  });

  it("summarizes proposal guard results without applying patches", () => {
    const blocked = evaluatePatchProposal(`diff --git a/tests/auth.test.ts b/tests/auth.test.ts
--- a/tests/auth.test.ts
+++ b/tests/auth.test.ts
@@ -1 +1 @@
+test.skip("broken", () => {})`);
    const needsReview = evaluatePatchProposal(`diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
+// @ts-expect-error legacy behavior`);
    const allowed = evaluatePatchProposal(`diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1 +1 @@
-return 200
+return 401`);

    expect(blocked.status).toBe("blocked");
    expect(needsReview.status).toBe("needs_review");
    expect(allowed).toEqual({
      status: "allowed",
      findings: [],
      summary: "Patch proposal passed Patch Guard heuristic checks."
    });
  });
});
