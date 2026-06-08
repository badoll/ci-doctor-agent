import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workspaceRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("bundled GitHub Action runtime", () => {
  it("matches action.yml and points to an existing bundled runtime", async () => {
    const actionYaml = await readFile(resolve(workspaceRoot, "action.yml"), "utf8");
    const using = matchYamlValue(actionYaml, "using");
    const main = matchYamlValue(actionYaml, "main");

    expect(using).toBe("node20");
    expect(main).toBe("apps/action/dist/index.js");
    expect(existsSync(resolve(workspaceRoot, main))).toBe(true);
  });

  it("starts the bundled runtime in dry-run mode without GitHub APIs", async () => {
    const result = await runBundledAction({
      INPUT_MODE: "dry-run",
      INPUT_DELIVERY: "stdout",
      INPUT_PROVIDER: "mock",
      INPUT_REPO: "octo-org/octo-repo",
      INPUT_RUN_ID: "123",
      INPUT_PR: "456"
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("# CI Doctor Action Dry Run");
    expect(result.stdout).toContain('"mode": "dry-run"');
    expect(result.stdout).toContain("no GitHub API calls are made");
    expect(result.stdout).toContain("delivery=pr-comment");
  });

  it("rejects unsupported providers in the bundled runtime before GitHub APIs", async () => {
    const result = await runBundledAction({
      INPUT_MODE: "dry-run",
      INPUT_PROVIDER: "openai"
    });

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain('::error::GitHub Action provider "openai" is not supported');
    expect(result.stderr).not.toContain("GITHUB_TOKEN");
  });
});

function matchYamlValue(yaml: string, key: string): string {
  const match = yaml.match(new RegExp(`^\\s*${key}:\\s*(\\S+)\\s*$`, "mu"));
  if (!match?.[1]) {
    throw new Error(`Unable to find ${key} in action.yml.`);
  }
  return match[1];
}

function runBundledAction(env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const runtimePath = resolve(workspaceRoot, "apps/action/dist/index.js");
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [runtimePath], {
      cwd: workspaceRoot,
      env: {
        PATH: process.env.PATH ?? "",
        ...env
      }
    });
    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolveResult({ code, stdout, stderr });
    });
  });
}
