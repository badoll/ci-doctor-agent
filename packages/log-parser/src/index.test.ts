import { describe, expect, it } from "vitest";
import { parseLog, redactSecrets, stripAnsi } from "./index.js";

describe("log parser", () => {
  it("strips ANSI color codes", () => {
    expect(stripAnsi("\u001b[31mFAILED\u001b[0m")).toBe("FAILED");
  });

  it("redacts common secrets", () => {
    const modernGitHubTokens = [
      "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
      "gho_1234567890abcdefghijklmnopqrstuvwxyz",
      "ghu_1234567890abcdefghijklmnopqrstuvwxyz",
      "ghs_1234567890abcdefghijklmnopqrstuvwxyz",
      "ghr_1234567890abcdefghijklmnopqrstuvwxyz",
      "github_pat_1234567890abcdefghijklmnopqrstuvwxyzABCDE"
    ];
    const input = [
      ...modernGitHubTokens,
      "sk-abcdefghijklmnopqrstuvwxyz123456",
      "AKIA1234567890ABCDEF",
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234567890",
      "password=hunter2",
      "token=plain-token",
      "api_key=plain-api-key",
      "OPENAI_API_KEY=sk-anothersecretvalue1234567890"
    ].join("\n");

    const result = redactSecrets(input);
    expect(result.redactionCount).toBeGreaterThanOrEqual(8);
    for (const token of modernGitHubTokens) {
      expect(result.text).not.toContain(token);
    }
    expect(result.text).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
    expect(result.text).not.toContain("AKIA1234567890ABCDEF");
    expect(result.text).not.toContain("abcdefghijklmnopqrstuvwxyz1234567890");
    expect(result.text).not.toContain("hunter2");
    expect(result.text).toContain("[REDACTED:github-token]");
    expect(result.text).toContain("[REDACTED:openai-key]");
    expect(result.text).toContain("[REDACTED:aws-key]");
    expect(result.text).toContain("[REDACTED:bearer-token]");
    expect(result.text).toContain("[REDACTED:secret-assignment]");
  });

  it("does not redact equality comparisons as assignments", () => {
    const result = redactSecrets("if password == user.password_hash:\n  return user");
    expect(result.text).toContain("password == user.password_hash");
    expect(result.redactionCount).toBe(0);
  });

  it("extracts pytest failures", () => {
    const signals = parseLog(`================ FAILURES ================
________________________ test_login_rejects_bad_password ________________________
>       assert response.status_code == 401
E       AssertionError: assert 200 == 401
tests/test_auth.py:42: AssertionError
FAILED tests/test_auth.py::test_login_rejects_bad_password - AssertionError: assert 200 == 401`);

    expect(signals[0]?.kind).toBe("test");
    expect(signals[0]?.title).toContain("pytest");
    expect(signals[0]?.file).toBe("tests/test_auth.py");
  });

  it("extracts Vitest or Jest failures", () => {
    const signals = parseLog(` FAIL  src/auth/session.test.ts > rejects expired refresh token
AssertionError: expected 200 to be 401
 ❯ src/auth/session.test.ts:18:31`);

    expect(signals[0]?.kind).toBe("test");
    expect(signals[0]?.title).toContain("Vitest");
  });

  it("extracts TypeScript compiler errors", () => {
    const signals = parseLog("src/auth/service.ts(57,14): error TS2322: Type 'null' is not assignable to type 'User'.");

    expect(signals[0]).toMatchObject({
      kind: "typecheck",
      title: "TypeScript TS2322",
      file: "src/auth/service.ts",
      line: 57
    });
  });

  it("extracts ESLint errors", () => {
    const signals = parseLog(`/repo/src/auth/controller.ts
  12:7  error  'session' is assigned a value but never used  @typescript-eslint/no-unused-vars`);

    expect(signals[0]).toMatchObject({
      kind: "lint",
      title: "ESLint error",
      file: "/repo/src/auth/controller.ts",
      line: 12
    });
  });

  it("returns unknown fallback for unclassified logs", () => {
    const signals = parseLog("something failed but no known pattern appears");
    expect(signals[0]?.kind).toBe("unknown");
  });

  it("extracts dependency failures", () => {
    const signals = parseLog(`ERR_PNPM_OUTDATED_LOCKFILE Cannot install with "frozen-lockfile"
Error: Cannot find module '@badoll/auth-client'`);

    expect(signals[0]?.kind).toBe("dependency");
    expect(signals.map((signal) => signal.title)).toEqual(
      expect.arrayContaining(["Module not found", "pnpm dependency error"])
    );
  });

  it("extracts build failures", () => {
    const signals = parseLog(`error during build:
src/routes/admin.ts:4:10: "loadAdminSession" is not exported by "src/auth/session.ts"`);

    expect(signals[0]).toMatchObject({
      kind: "build",
      title: "Build tool error",
      file: "src/routes/admin.ts",
      message:
        'src/routes/admin.ts:4:10: "loadAdminSession" is not exported by "src/auth/session.ts"'
    });
  });

  it("extracts infrastructure failures", () => {
    const signals = parseLog("The job running on runner GitHub Actions 54 exceeded the maximum execution time of 360 minutes.");

    expect(signals[0]).toMatchObject({
      kind: "infra",
      title: "CI job timeout or cancellation"
    });
  });
});
