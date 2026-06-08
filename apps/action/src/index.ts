import { appendFile, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createDiagnosisProvider } from "@ci-doctor/agent-core";
import { buildFailureContextPack, buildRepositoryContext } from "@ci-doctor/context-builder";
import type { DiagnosisReport, FailureContextPack, WorkflowJobContext } from "@ci-doctor/core";
import {
  createGitHubClientFromEnv,
  formatGitHubRepositorySlug,
  isFailedWorkflowJob,
  parseGitHubRepositorySlug,
  type GitHubClient,
  type GitHubLogResult,
  type GitHubRepositoryRef,
  type GitHubWorkflowJob
} from "@ci-doctor/github-client";
import {
  PULL_REQUEST_COMMENT_MARKER,
  renderMarkdownReport,
  renderPullRequestCommentBody
} from "@ci-doctor/reporter";

export type ActionMode = "diagnose" | "dry-run";
export type ActionDelivery = "step-summary" | "stdout" | "file" | "pr-comment";

export interface ActionInput {
  mode?: string;
  delivery?: string;
  deliveryMode?: string;
  provider?: string;
  repo?: string;
  runId?: string;
  jobId?: string;
  pr?: string;
  repoRoot?: string;
  outputFile?: string;
}

export interface ActionEventDefaults {
  repo?: string;
  runId?: string;
  pr?: string;
}

export interface ActionRequest {
  mode: ActionMode;
  delivery: ActionDelivery;
  provider: "mock";
  repo?: string;
  runId?: string;
  jobId?: string;
  pr?: string;
  repoRoot?: string;
  outputFile?: string;
  stepSummaryPath?: string;
}

export interface ActionDryRunSummary {
  mode: "dry-run";
  provider: "mock";
  delivery: ActionDelivery;
  created: false;
  posting: false;
  rerunWorkflows: false;
  modifiesRepository: false;
  commandPreview: string;
  notes: string[];
}

export interface ActionDiagnoseResult {
  mode: "diagnose";
  provider: "mock";
  delivery: ActionDelivery;
  repository: string;
  runId?: string;
  jobId?: string;
  pr?: number;
  diffAvailable: boolean;
  reportMarkdown: string;
  workflowJobs: WorkflowJobContext[];
  stepSummaryPath?: string;
  outputFile?: string;
  prComment?: ActionPrCommentStatus;
  created: boolean;
  posting: boolean;
  rerunWorkflows: false;
  modifiesRepository: false;
}

export type ActionPrCommentStatus =
  | {
      attempted: true;
      posted: true;
      action: "created" | "updated";
      commentId: number;
      htmlUrl?: string;
    }
  | {
      attempted: true;
      posted: false;
      unavailableReason: string;
      fallback: "step-summary";
    };

export type ActionRunResult =
  | { mode: "dry-run"; summary: ActionDryRunSummary }
  | { mode: "diagnose"; summary: ActionDiagnoseResult };

export interface RunActionOptions {
  githubClient?: GitHubClient;
  stdout?: (message: string) => void;
}

type SelectedGitHubLogResult = GitHubLogResult & {
  workflowJobs: WorkflowJobContext[];
};

type DiffResult =
  | {
      diff: string;
      pullNumber: number;
      unavailableReason?: undefined;
    }
  | {
      diff?: undefined;
      pullNumber?: number;
      unavailableReason: string;
    };

type ActionDeliveryResult = {
  stepSummaryWritten: boolean;
  outputFileWritten: boolean;
  prComment?: ActionPrCommentStatus;
};

export function readActionInput(env: NodeJS.ProcessEnv = process.env): ActionInput {
  return {
    mode: readInput(env, "mode"),
    delivery: readInput(env, "delivery"),
    deliveryMode: readInput(env, "delivery-mode"),
    provider: readInput(env, "provider"),
    repo: readInput(env, "repo"),
    runId: readInput(env, "run-id"),
    jobId: readInput(env, "job-id"),
    pr: readInput(env, "pr"),
    repoRoot: readInput(env, "repo-root"),
    outputFile: readInput(env, "output-file")
  };
}

export async function resolveActionRequest(
  input: ActionInput = {},
  env: NodeJS.ProcessEnv = process.env
): Promise<ActionRequest> {
  const eventDefaults = await readActionEventDefaults(env);
  return buildActionRequest(input, env, eventDefaults);
}

export function buildActionRequest(
  input: ActionInput = {},
  env: NodeJS.ProcessEnv = process.env,
  eventDefaults: ActionEventDefaults = {}
): ActionRequest {
  const mode = normalizeMode(input.mode ?? "diagnose");
  const delivery = normalizeDelivery(input.delivery ?? input.deliveryMode ?? "step-summary");
  const provider = normalizeProvider(input.provider ?? "mock");
  const explicitRunId = clean(input.runId);
  const explicitJobId = clean(input.jobId);

  if (explicitRunId && explicitJobId) {
    throw new Error("Provide at most one of run-id or job-id.");
  }

  return {
    mode,
    delivery,
    provider,
    repo: clean(input.repo) ?? clean(env.GITHUB_REPOSITORY) ?? eventDefaults.repo,
    runId: explicitJobId ? undefined : explicitRunId ?? eventDefaults.runId,
    jobId: explicitJobId,
    pr: clean(input.pr) ?? eventDefaults.pr,
    repoRoot: clean(input.repoRoot),
    outputFile: clean(input.outputFile),
    stepSummaryPath: clean(env.GITHUB_STEP_SUMMARY)
  };
}

export function buildActionDryRunSummary(
  input: ActionInput = {},
  env: NodeJS.ProcessEnv = process.env,
  eventDefaults: ActionEventDefaults = {}
): ActionDryRunSummary {
  const request = buildActionRequest({ ...input, mode: input.mode ?? "dry-run" }, env, eventDefaults);

  if (request.mode !== "dry-run") {
    throw new Error(`GitHub Action mode "${request.mode}" cannot be used for a dry-run summary.`);
  }

  return {
    mode: "dry-run",
    provider: "mock",
    delivery: request.delivery,
    created: false,
    posting: false,
    rerunWorkflows: false,
    modifiesRepository: false,
    commandPreview: buildCommandPreview(request),
    notes: [
      "Dry-run only: no GitHub API calls are made and no pull request comment is posted.",
      "No workflow is rerun and no branch, commit, pull request, or repository file is modified.",
      "The Action diagnose path uses the deterministic mock provider by default and does not call an LLM provider.",
      "PR comments are only available in diagnose mode with explicit delivery=pr-comment.",
      "If no PR number is available in diagnose mode, CI Doctor still diagnoses logs and marks the PR diff unavailable."
    ]
  };
}

export function runActionDryRun(
  env: NodeJS.ProcessEnv = process.env,
  write: (message: string) => void = defaultStdout
): void {
  const summary = buildActionDryRunSummary(readActionInput(env), env);
  write("# CI Doctor Action Dry Run");
  write(JSON.stringify(summary, null, 2));
}

export async function runAction(
  env: NodeJS.ProcessEnv = process.env,
  options: RunActionOptions = {}
): Promise<ActionRunResult> {
  const input = readActionInput(env);
  const stdout = options.stdout ?? defaultStdout;

  if ((input.mode ?? "").trim().toLowerCase() === "dry-run") {
    const summary = buildActionDryRunSummary(input, env);
    stdout("# CI Doctor Action Dry Run");
    stdout(JSON.stringify(summary, null, 2));
    return { mode: "dry-run", summary };
  }

  const request = await resolveActionRequest(input, env);
  const summary = await runActionDiagnose(request, env, options);
  return { mode: "diagnose", summary };
}

export async function runActionDiagnose(
  request: ActionRequest,
  env: NodeJS.ProcessEnv = process.env,
  options: RunActionOptions = {}
): Promise<ActionDiagnoseResult> {
  if (request.mode !== "diagnose") {
    throw new Error("runActionDiagnose requires mode=diagnose.");
  }
  if (!request.repo) {
    throw new Error("A repository is required. Set the repo input or GITHUB_REPOSITORY.");
  }
  if (!request.runId && !request.jobId) {
    throw new Error(
      "A workflow run or job is required. Set run-id, job-id, or run the Action from a workflow_run event."
    );
  }
  if (request.delivery === "step-summary" && !request.stepSummaryPath) {
    throw new Error("GITHUB_STEP_SUMMARY is required for delivery=step-summary.");
  }
  if (request.delivery === "file" && !request.outputFile) {
    throw new Error("output-file is required for delivery=file.");
  }
  if (request.delivery === "pr-comment" && !request.pr && !request.stepSummaryPath) {
    throw new Error(
      "delivery=pr-comment requires a PR number. GITHUB_STEP_SUMMARY is unavailable, so CI Doctor cannot safely fall back."
    );
  }

  const repository = parseGitHubRepositorySlug(request.repo);
  const pullNumber = request.pr ? parsePositiveInteger(request.pr, "pr") : undefined;
  const githubClient = options.githubClient ?? createGitHubClientFromEnv(env);
  const logResult = request.runId
    ? await fetchSelectedWorkflowRunJobLogs(githubClient, repository, parsePositiveInteger(request.runId, "run-id"))
    : await fetchSingleWorkflowJobLog(githubClient, repository, parsePositiveInteger(request.jobId as string, "job-id"));
  const diffResult = await fetchOptionalPullRequestDiff(githubClient, repository, pullNumber);
  const repositoryContext = diffResult.diff
    ? await buildOptionalRepositoryContext(diffResult.diff, request.repoRoot)
    : undefined;
  const context = buildFailureContextPack({
    rawLog: logResult.logText,
    diff: diffResult.diff,
    repo: formatGitHubRepositorySlug(repository),
    runId: logResult.runId ?? request.runId,
    workflowJobs: logResult.workflowJobs,
    repositoryContext,
    prNumber: diffResult.pullNumber,
    prDiffUnavailableReason: diffResult.unavailableReason,
    source: "github-actions"
  });
  const report = await createDiagnosisProvider({ provider: request.provider }).diagnose(context);
  const reportMarkdown = renderActionReport(report, context, {
    delivery: request.delivery,
    diffUnavailableReason: diffResult.unavailableReason,
    pullNumber: diffResult.pullNumber
  });

  const delivery = await deliverReport(
    reportMarkdown,
    request,
    repository,
    diffResult.pullNumber,
    githubClient,
    options.stdout ?? defaultStdout
  );

  return {
    mode: "diagnose",
    provider: "mock",
    delivery: request.delivery,
    repository: formatGitHubRepositorySlug(repository),
    runId: logResult.runId ?? request.runId,
    jobId: request.jobId,
    pr: diffResult.pullNumber,
    diffAvailable: Boolean(diffResult.diff),
    reportMarkdown,
    workflowJobs: logResult.workflowJobs,
    stepSummaryPath: request.stepSummaryPath,
    outputFile: request.outputFile,
    prComment: delivery.prComment,
    created: delivery.prComment?.posted === true && delivery.prComment.action === "created",
    posting: Boolean(delivery.prComment?.posted),
    rerunWorkflows: false,
    modifiesRepository: false
  };
}

export function parseActionEventDefaults(event: unknown): ActionEventDefaults {
  if (!isObject(event)) {
    return {};
  }

  const rootRepository = repositoryFullName(event.repository);
  const workflowRun = isObject(event.workflow_run) ? event.workflow_run : undefined;
  const pullRequest = isObject(event.pull_request) ? event.pull_request : undefined;

  return {
    repo: repositoryFullName(workflowRun?.repository) ?? rootRepository,
    runId: positiveIdString(workflowRun?.id) ?? positiveIdString(workflowRun?.run_id),
    pr: firstPullRequestNumber(workflowRun?.pull_requests) ?? positiveIdString(pullRequest?.number)
  };
}

async function readActionEventDefaults(env: NodeJS.ProcessEnv): Promise<ActionEventDefaults> {
  const eventPath = clean(env.GITHUB_EVENT_PATH);
  if (!eventPath) {
    return {};
  }

  let text: string;
  try {
    text = await readFile(eventPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read GITHUB_EVENT_PATH at ${eventPath}: ${message}`);
  }

  try {
    return parseActionEventDefaults(JSON.parse(text) as unknown);
  } catch {
    throw new Error(`Unable to parse GITHUB_EVENT_PATH at ${eventPath} as JSON.`);
  }
}

async function fetchOptionalPullRequestDiff(
  client: GitHubClient,
  repository: GitHubRepositoryRef,
  pullNumber: number | undefined
): Promise<DiffResult> {
  if (pullNumber === undefined) {
    return {
      unavailableReason: "no PR number was provided and the workflow event did not include one"
    };
  }

  try {
    const result = await client.fetchPullRequestDiff({ repository, pullNumber });
    return {
      diff: result.diff,
      pullNumber: result.pullNumber
    };
  } catch (error) {
    return {
      pullNumber,
      unavailableReason: safeStatusMessage(error)
    };
  }
}

async function fetchSelectedWorkflowRunJobLogs(
  client: GitHubClient,
  repository: GitHubRepositoryRef,
  runId: number
): Promise<SelectedGitHubLogResult> {
  const jobs = await client.listWorkflowRunJobs({ repository, runId });
  const failedJobs = jobs.filter(isFailedWorkflowJob);

  if (failedJobs.length === 0) {
    throw new Error(`No failed workflow jobs found for run ${runId}.`);
  }

  const logs = await Promise.all(failedJobs.map((job) => client.fetchWorkflowJobLog({ repository, jobId: job.id })));

  return {
    repository,
    logText: combineWorkflowJobLogs(failedJobs, logs),
    source: "workflow-run",
    runId: String(runId),
    workflowJobs: failedJobs.map(toWorkflowJobContext)
  };
}

async function fetchSingleWorkflowJobLog(
  client: GitHubClient,
  repository: GitHubRepositoryRef,
  jobId: number
): Promise<SelectedGitHubLogResult> {
  const result = await client.fetchWorkflowJobLog({ repository, jobId });
  return {
    ...result,
    workflowJobs: [{ id: String(jobId) }]
  };
}

function combineWorkflowJobLogs(jobs: GitHubWorkflowJob[], logs: GitHubLogResult[]): string {
  return jobs
    .map((job, index) => {
      const status = job.conclusion ?? job.status;
      const logText = logs[index]?.logText.trimEnd() ?? "";
      return `===== workflow job ${job.id}: ${job.name} (${status}) =====\n${logText}`;
    })
    .join("\n\n");
}

function toWorkflowJobContext(job: GitHubWorkflowJob): WorkflowJobContext {
  return {
    id: String(job.id),
    name: job.name,
    status: job.status,
    conclusion: job.conclusion,
    htmlUrl: job.htmlUrl,
    workflowName: job.workflowName,
    startedAt: job.startedAt,
    completedAt: job.completedAt
  };
}

async function buildOptionalRepositoryContext(
  diff: string,
  repoRoot: string | undefined
): Promise<FailureContextPack["repositoryContext"] | undefined> {
  if (!repoRoot) {
    return undefined;
  }

  return buildRepositoryContext({ repoRoot, diff });
}

function renderActionReport(
  report: DiagnosisReport,
  context: FailureContextPack,
  metadata: {
    delivery: ActionDelivery;
    pullNumber?: number;
    diffUnavailableReason?: string;
  }
): string {
  return `${renderMarkdownReport(report, { context }).trimEnd()}

## GitHub Action Notes
- Delivery: ${formatDelivery(metadata.delivery)}
- Pull Request Diff: ${formatDiffStatus(metadata)}
- Pull Request Comment: ${formatPullRequestCommentIntent(metadata)}
- Safety: no workflow was rerun, no branch, commit, pull request, or push was created, and no repository files were modified.
`;
}

function formatDiffStatus(metadata: { pullNumber?: number; diffUnavailableReason?: string }): string {
  if (metadata.diffUnavailableReason) {
    return `Unavailable (${metadata.diffUnavailableReason}).`;
  }
  if (metadata.pullNumber !== undefined) {
    return `Loaded for #${metadata.pullNumber}.`;
  }
  return "Unavailable.";
}

function formatPullRequestCommentIntent(metadata: {
  delivery: ActionDelivery;
  pullNumber?: number;
  diffUnavailableReason?: string;
}): string {
  if (metadata.delivery !== "pr-comment") {
    return "Not requested.";
  }
  if (metadata.pullNumber === undefined) {
    return "Requested but unavailable because no PR number was provided.";
  }
  return `Requested for #${metadata.pullNumber}; CI Doctor will create or update one marked diagnosis comment.`;
}

async function deliverReport(
  reportMarkdown: string,
  request: ActionRequest,
  repository: GitHubRepositoryRef,
  pullNumber: number | undefined,
  githubClient: GitHubClient,
  stdout: (message: string) => void
): Promise<ActionDeliveryResult> {
  let stepSummaryWritten = false;
  let outputFileWritten = false;

  if (request.delivery === "step-summary" || (request.delivery === "pr-comment" && request.stepSummaryPath)) {
    await appendFile(request.stepSummaryPath as string, `${reportMarkdown.trimEnd()}\n`, "utf8");
    stepSummaryWritten = true;
  }

  if (request.delivery === "file") {
    await writeFile(request.outputFile as string, reportMarkdown, "utf8");
    outputFileWritten = true;
  }

  if (request.delivery === "stdout") {
    stdout(reportMarkdown.trimEnd());
  }

  if (request.outputFile && request.delivery !== "file") {
    await writeFile(request.outputFile, reportMarkdown, "utf8");
    outputFileWritten = true;
  }

  if (request.delivery !== "pr-comment") {
    stdout(buildStatusLine(request));
    return { stepSummaryWritten, outputFileWritten };
  }

  const prComment = await deliverPullRequestComment(reportMarkdown, request, repository, pullNumber, githubClient);
  if (!prComment.posted && stepSummaryWritten) {
    await appendFile(
      request.stepSummaryPath as string,
      `\n## PR Comment Delivery\nPull Request Comment: Unavailable (${prComment.unavailableReason}). The report was written to GitHub Step Summary instead.\n`,
      "utf8"
    );
  }

  stdout(buildStatusLine(request, prComment));
  return { stepSummaryWritten, outputFileWritten, prComment };
}

async function deliverPullRequestComment(
  reportMarkdown: string,
  request: ActionRequest,
  repository: GitHubRepositoryRef,
  pullNumber: number | undefined,
  githubClient: GitHubClient
): Promise<ActionPrCommentStatus> {
  if (pullNumber === undefined) {
    if (request.stepSummaryPath) {
      return {
        attempted: true,
        posted: false,
        unavailableReason: "no PR number was provided and the workflow event did not include one",
        fallback: "step-summary"
      };
    }
    throw new Error(
      "delivery=pr-comment requires a PR number. GITHUB_STEP_SUMMARY is unavailable, so CI Doctor cannot safely fall back."
    );
  }

  try {
    const result = await githubClient.upsertPullRequestComment({
      repository,
      pullNumber,
      body: renderPullRequestCommentBody(reportMarkdown, {
        fullReportLocation: fullReportLocation(request)
      }),
      marker: PULL_REQUEST_COMMENT_MARKER
    });
    return {
      attempted: true,
      posted: true,
      action: result.action,
      commentId: result.commentId,
      htmlUrl: result.htmlUrl
    };
  } catch (error) {
    const message = safeStatusMessage(error);
    if (request.stepSummaryPath) {
      return {
        attempted: true,
        posted: false,
        unavailableReason: message,
        fallback: "step-summary"
      };
    }
    throw new Error(`PR comment unavailable: ${message}. GITHUB_STEP_SUMMARY is unavailable, so CI Doctor cannot safely fall back.`);
  }
}

function buildStatusLine(request: ActionRequest, prComment?: ActionPrCommentStatus): string {
  const destination = formatDeliveryDestination(request, prComment);
  const target = [request.repo, request.runId ? `run ${request.runId}` : undefined, request.jobId ? `job ${request.jobId}` : undefined]
    .filter(Boolean)
    .join(", ");
  const pr = request.pr ? `, PR #${request.pr}` : ", PR diff unavailable";
  return `CI Doctor Action: diagnosis complete; report written to ${destination}${target ? ` for ${target}` : ""}${pr}.`;
}

function formatDeliveryDestination(request: ActionRequest, prComment?: ActionPrCommentStatus): string {
  if (request.delivery === "step-summary") {
    return "GitHub Step Summary";
  }
  if (request.delivery === "file") {
    return request.outputFile ?? "output file";
  }
  if (request.delivery === "stdout") {
    return "stdout";
  }
  if (prComment?.posted) {
    const action = prComment.action === "created" ? "created" : "updated";
    const copy = request.stepSummaryPath ? " with a GitHub Step Summary copy" : "";
    return `PR comment ${action}${copy}`;
  }

  const fallback = request.stepSummaryPath ? "GitHub Step Summary fallback" : "no fallback";
  const reason = prComment ? ` (${prComment.unavailableReason})` : "";
  return `${fallback}; PR comment unavailable${reason}`;
}

function fullReportLocation(request: ActionRequest): string {
  if (request.stepSummaryPath && request.outputFile) {
    return "the GitHub Actions Step Summary or configured output-file";
  }
  if (request.stepSummaryPath) {
    return "the GitHub Actions Step Summary";
  }
  if (request.outputFile) {
    return "the configured output-file";
  }
  return "the GitHub Actions Step Summary or configured output-file when available";
}

function buildCommandPreview(request: ActionRequest): string {
  const args = ["pnpm", "ci-doctor", "analyze-github"];
  args.push("--repo", request.repo ?? "<owner/repo>");
  if (request.jobId) {
    args.push("--job-id", request.jobId);
  } else {
    args.push("--run-id", request.runId ?? "<run-id>");
  }
  args.push("--pr", request.pr ?? "<pr-number>");
  if (request.repoRoot) {
    args.push("--repo-root", request.repoRoot);
  }
  args.push("--provider", "mock", "--format", "markdown");
  return args.join(" ");
}

function readInput(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = `INPUT_${name.replace(/-/g, "_").toUpperCase()}`;
  return clean(env[key]);
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeMode(value: string): ActionMode {
  const normalized = value.trim().toLowerCase();
  if (normalized === "diagnose" || normalized === "dry-run") {
    return normalized;
  }
  throw new Error(`GitHub Action mode "${normalized}" is not supported. Use diagnose or dry-run.`);
}

function normalizeDelivery(value: string): ActionDelivery {
  const normalized = value.trim().toLowerCase();
  if (normalized === "step-summary" || normalized === "stdout" || normalized === "file" || normalized === "pr-comment") {
    return normalized;
  }
  throw new Error(
    `GitHub Action delivery "${normalized}" is not supported. Use step-summary, stdout, file, or pr-comment. PR comments require explicit delivery=pr-comment; workflow reruns are not available.`
  );
}

function normalizeProvider(value: string): "mock" {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === "mock") {
    return "mock";
  }
  throw new Error(`GitHub Action provider "${normalized}" is not supported. Use provider=mock.`);
}

function parsePositiveInteger(value: string, label: string): number {
  const numberValue = Number(value);
  if (!Number.isInteger(numberValue) || numberValue <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return numberValue;
}

function repositoryFullName(value: unknown): string | undefined {
  if (!isObject(value) || typeof value.full_name !== "string") {
    return undefined;
  }
  return clean(value.full_name);
}

function firstPullRequestNumber(value: unknown): string | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  for (const item of value) {
    if (isObject(item)) {
      const number = positiveIdString(item.number);
      if (number) {
        return number;
      }
    }
  }
  return undefined;
}

function positiveIdString(value: unknown): string | undefined {
  if (typeof value !== "number" && typeof value !== "string") {
    return undefined;
  }
  const numberValue = Number(value);
  return Number.isInteger(numberValue) && numberValue > 0 ? String(numberValue) : undefined;
}

function formatDelivery(value: ActionDelivery): string {
  return value
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function safeStatusMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/Bearer\s+[A-Za-z0-9._-]+/giu, "Bearer [REDACTED]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]+\b/gu, "[REDACTED]")
    .replace(/\bgh[pousr]_[A-Za-z0-9_]+\b/gu, "[REDACTED]")
    .replace(/\b(token|api_key|password)=([^\s]+)/giu, "$1=[REDACTED]");
}

function defaultStdout(message: string): void {
  process.stdout.write(`${message}\n`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAction().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`::error::${escapeAnnotation(message)}\n`);
    process.exitCode = 1;
  });
}

function escapeAnnotation(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
