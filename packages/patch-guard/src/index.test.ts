import { describe, expect, it } from "vitest";
import { analyzePatch } from "./index.js";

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
});
