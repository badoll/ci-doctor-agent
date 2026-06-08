import { pathToFileURL } from "node:url";

export interface ActionDryRunInput {
  mode?: string;
  deliveryMode?: string;
  provider?: string;
  format?: string;
  repo?: string;
  runId?: string;
  jobId?: string;
  pr?: string;
  repoRoot?: string;
}

export interface ActionDryRunSummary {
  mode: "dry-run";
  provider: "mock";
  deliveryMode: "dry-run";
  format: "markdown" | "json";
  created: false;
  posting: false;
  rerunWorkflows: false;
  modifiesRepository: false;
  commandPreview: string;
  notes: string[];
}

export function buildActionDryRunSummary(input: ActionDryRunInput = {}): ActionDryRunSummary {
  const mode = normalizeInput(input.mode ?? "dry-run");
  const deliveryMode = normalizeInput(input.deliveryMode ?? "dry-run");
  const provider = normalizeInput(input.provider ?? "mock");
  const format = normalizeInput(input.format ?? "markdown");

  if (mode !== "dry-run") {
    throw new Error(`GitHub Action mode "${mode}" is not available in this release preview. Use mode=dry-run.`);
  }
  if (deliveryMode !== "dry-run") {
    throw new Error(
      `GitHub Action delivery mode "${deliveryMode}" is not available in this release preview. Use delivery-mode=dry-run.`
    );
  }
  if (provider !== "mock") {
    throw new Error(`GitHub Action provider "${provider}" is not available in this release preview. Use provider=mock.`);
  }
  if (format !== "markdown" && format !== "json") {
    throw new Error(`GitHub Action format "${format}" is not supported. Use markdown or json.`);
  }
  if (input.runId && input.jobId) {
    throw new Error("Provide at most one of run-id or job-id for the dry-run command preview.");
  }

  return {
    mode: "dry-run",
    provider: "mock",
    deliveryMode: "dry-run",
    format,
    created: false,
    posting: false,
    rerunWorkflows: false,
    modifiesRepository: false,
    commandPreview: buildCommandPreview(input, format),
    notes: [
      "Dry-run only: no pull request comment is posted.",
      "No workflow is rerun and no branch, commit, pull request, or repository file is modified.",
      "The release preview action does not call an LLM provider."
    ]
  };
}

export function readActionDryRunInput(env: NodeJS.ProcessEnv = process.env): ActionDryRunInput {
  return {
    mode: readInput(env, "mode"),
    deliveryMode: readInput(env, "delivery-mode"),
    provider: readInput(env, "provider"),
    format: readInput(env, "format"),
    repo: readInput(env, "repo"),
    runId: readInput(env, "run-id"),
    jobId: readInput(env, "job-id"),
    pr: readInput(env, "pr"),
    repoRoot: readInput(env, "repo-root")
  };
}

export function runActionDryRun(
  env: NodeJS.ProcessEnv = process.env,
  write: (message: string) => void = (message) => {
    process.stdout.write(`${message}\n`);
  }
): void {
  const summary = buildActionDryRunSummary(readActionDryRunInput(env));
  write("# CI Doctor Action Dry Run");
  write(JSON.stringify(summary, null, 2));
}

function buildCommandPreview(input: ActionDryRunInput, format: "markdown" | "json"): string {
  const args = ["pnpm", "ci-doctor", "analyze-github"];
  args.push("--repo", input.repo?.trim() || "<owner/repo>");
  if (input.jobId?.trim()) {
    args.push("--job-id", input.jobId.trim());
  } else {
    args.push("--run-id", input.runId?.trim() || "<run-id>");
  }
  args.push("--pr", input.pr?.trim() || "<pr-number>");
  if (input.repoRoot?.trim()) {
    args.push("--repo-root", input.repoRoot.trim());
  }
  args.push("--provider", "mock", "--format", format);
  return args.join(" ");
}

function readInput(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = `INPUT_${name.replace(/-/g, "_").toUpperCase()}`;
  const value = env[key]?.trim();
  return value || undefined;
}

function normalizeInput(value: string): string {
  return value.trim().toLowerCase();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runActionDryRun();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`::error::${escapeAnnotation(message)}\n`);
    process.exitCode = 1;
  }
}

function escapeAnnotation(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
