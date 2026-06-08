import * as __external_node_fs_promises from "node:fs/promises";
import * as __external_node_url from "node:url";
import * as __external_node_path from "node:path";
import * as __external_node_zlib from "node:zlib";

const __modules = new Map();
const __cache = new Map();

function __require(moduleId) {
  const cached = __cache.get(moduleId);
  if (cached) {
    return cached;
  }
  const factory = __modules.get(moduleId);
  if (!factory) {
    throw new Error(`Bundled module not found: ${moduleId}`);
  }
  const exports = {};
  __cache.set(moduleId, exports);
  factory(exports);
  return exports;
}

__modules.set("apps/action/dist-tsc/index.js", (exports) => {
  const { appendFile, readFile, writeFile } = __external_node_fs_promises;
  const { pathToFileURL } = __external_node_url;
  const { createDiagnosisProvider } = __require("packages/agent-core/dist/index.js");
  const { buildFailureContextPack, buildRepositoryContext } = __require("packages/context-builder/dist/index.js");
  const { createGitHubClientFromEnv, formatGitHubRepositorySlug, isFailedWorkflowJob, parseGitHubRepositorySlug } = __require("packages/github-client/dist/index.js");
  const { PULL_REQUEST_COMMENT_MARKER, renderMarkdownReport, renderPullRequestCommentBody } = __require("packages/reporter/dist/index.js");
  function readActionInput(env = process.env) {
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
  async function resolveActionRequest(input = {}, env = process.env) {
      const eventDefaults = await readActionEventDefaults(env);
      return buildActionRequest(input, env, eventDefaults);
  }
  function buildActionRequest(input = {}, env = process.env, eventDefaults = {}) {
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
  function buildActionDryRunSummary(input = {}, env = process.env, eventDefaults = {}) {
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
  function runActionDryRun(env = process.env, write = defaultStdout) {
      const summary = buildActionDryRunSummary(readActionInput(env), env);
      write("# CI Doctor Action Dry Run");
      write(JSON.stringify(summary, null, 2));
  }
  async function runAction(env = process.env, options = {}) {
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
  async function runActionDiagnose(request, env = process.env, options = {}) {
      if (request.mode !== "diagnose") {
          throw new Error("runActionDiagnose requires mode=diagnose.");
      }
      if (!request.repo) {
          throw new Error("A repository is required. Set the repo input or GITHUB_REPOSITORY.");
      }
      if (!request.runId && !request.jobId) {
          throw new Error("A workflow run or job is required. Set run-id, job-id, or run the Action from a workflow_run event.");
      }
      if (request.delivery === "step-summary" && !request.stepSummaryPath) {
          throw new Error("GITHUB_STEP_SUMMARY is required for delivery=step-summary.");
      }
      if (request.delivery === "file" && !request.outputFile) {
          throw new Error("output-file is required for delivery=file.");
      }
      if (request.delivery === "pr-comment" && !request.pr && !request.stepSummaryPath) {
          throw new Error("delivery=pr-comment requires a PR number. GITHUB_STEP_SUMMARY is unavailable, so CI Doctor cannot safely fall back.");
      }
      const repository = parseGitHubRepositorySlug(request.repo);
      const pullNumber = request.pr ? parsePositiveInteger(request.pr, "pr") : undefined;
      const githubClient = options.githubClient ?? createGitHubClientFromEnv(env);
      const logResult = request.runId
          ? await fetchSelectedWorkflowRunJobLogs(githubClient, repository, parsePositiveInteger(request.runId, "run-id"))
          : await fetchSingleWorkflowJobLog(githubClient, repository, parsePositiveInteger(request.jobId, "job-id"));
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
      const delivery = await deliverReport(reportMarkdown, request, repository, diffResult.pullNumber, githubClient, options.stdout ?? defaultStdout);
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
  function parseActionEventDefaults(event) {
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
  async function readActionEventDefaults(env) {
      const eventPath = clean(env.GITHUB_EVENT_PATH);
      if (!eventPath) {
          return {};
      }
      let text;
      try {
          text = await readFile(eventPath, "utf8");
      }
      catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Unable to read GITHUB_EVENT_PATH at ${eventPath}: ${message}`);
      }
      try {
          return parseActionEventDefaults(JSON.parse(text));
      }
      catch {
          throw new Error(`Unable to parse GITHUB_EVENT_PATH at ${eventPath} as JSON.`);
      }
  }
  async function fetchOptionalPullRequestDiff(client, repository, pullNumber) {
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
      }
      catch (error) {
          return {
              pullNumber,
              unavailableReason: safeStatusMessage(error)
          };
      }
  }
  async function fetchSelectedWorkflowRunJobLogs(client, repository, runId) {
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
  async function fetchSingleWorkflowJobLog(client, repository, jobId) {
      const result = await client.fetchWorkflowJobLog({ repository, jobId });
      return {
          ...result,
          workflowJobs: [{ id: String(jobId) }]
      };
  }
  function combineWorkflowJobLogs(jobs, logs) {
      return jobs
          .map((job, index) => {
          const status = job.conclusion ?? job.status;
          const logText = logs[index]?.logText.trimEnd() ?? "";
          return `===== workflow job ${job.id}: ${job.name} (${status}) =====\n${logText}`;
      })
          .join("\n\n");
  }
  function toWorkflowJobContext(job) {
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
  async function buildOptionalRepositoryContext(diff, repoRoot) {
      if (!repoRoot) {
          return undefined;
      }
      return buildRepositoryContext({ repoRoot, diff });
  }
  function renderActionReport(report, context, metadata) {
      return `${renderMarkdownReport(report, { context }).trimEnd()}

  ## GitHub Action Notes
  - Delivery: ${formatDelivery(metadata.delivery)}
  - Pull Request Diff: ${formatDiffStatus(metadata)}
  - Pull Request Comment: ${formatPullRequestCommentIntent(metadata)}
  - Safety: no workflow was rerun, no branch, commit, pull request, or push was created, and no repository files were modified.
  `;
  }
  function formatDiffStatus(metadata) {
      if (metadata.diffUnavailableReason) {
          return `Unavailable (${metadata.diffUnavailableReason}).`;
      }
      if (metadata.pullNumber !== undefined) {
          return `Loaded for #${metadata.pullNumber}.`;
      }
      return "Unavailable.";
  }
  function formatPullRequestCommentIntent(metadata) {
      if (metadata.delivery !== "pr-comment") {
          return "Not requested.";
      }
      if (metadata.pullNumber === undefined) {
          return "Requested but unavailable because no PR number was provided.";
      }
      return `Requested for #${metadata.pullNumber}; CI Doctor will create or update one marked diagnosis comment.`;
  }
  async function deliverReport(reportMarkdown, request, repository, pullNumber, githubClient, stdout) {
      let stepSummaryWritten = false;
      let outputFileWritten = false;
      if (request.delivery === "step-summary" || (request.delivery === "pr-comment" && request.stepSummaryPath)) {
          await appendFile(request.stepSummaryPath, `${reportMarkdown.trimEnd()}\n`, "utf8");
          stepSummaryWritten = true;
      }
      if (request.delivery === "file") {
          await writeFile(request.outputFile, reportMarkdown, "utf8");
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
          await appendFile(request.stepSummaryPath, `\n## PR Comment Delivery\nPull Request Comment: Unavailable (${prComment.unavailableReason}). The report was written to GitHub Step Summary instead.\n`, "utf8");
      }
      stdout(buildStatusLine(request, prComment));
      return { stepSummaryWritten, outputFileWritten, prComment };
  }
  async function deliverPullRequestComment(reportMarkdown, request, repository, pullNumber, githubClient) {
      if (pullNumber === undefined) {
          if (request.stepSummaryPath) {
              return {
                  attempted: true,
                  posted: false,
                  unavailableReason: "no PR number was provided and the workflow event did not include one",
                  fallback: "step-summary"
              };
          }
          throw new Error("delivery=pr-comment requires a PR number. GITHUB_STEP_SUMMARY is unavailable, so CI Doctor cannot safely fall back.");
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
      }
      catch (error) {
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
  function buildStatusLine(request, prComment) {
      const destination = formatDeliveryDestination(request, prComment);
      const target = [request.repo, request.runId ? `run ${request.runId}` : undefined, request.jobId ? `job ${request.jobId}` : undefined]
          .filter(Boolean)
          .join(", ");
      const pr = request.pr ? `, PR #${request.pr}` : ", PR diff unavailable";
      return `CI Doctor Action: diagnosis complete; report written to ${destination}${target ? ` for ${target}` : ""}${pr}.`;
  }
  function formatDeliveryDestination(request, prComment) {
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
  function fullReportLocation(request) {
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
  function buildCommandPreview(request) {
      const args = ["pnpm", "ci-doctor", "analyze-github"];
      args.push("--repo", request.repo ?? "<owner/repo>");
      if (request.jobId) {
          args.push("--job-id", request.jobId);
      }
      else {
          args.push("--run-id", request.runId ?? "<run-id>");
      }
      args.push("--pr", request.pr ?? "<pr-number>");
      if (request.repoRoot) {
          args.push("--repo-root", request.repoRoot);
      }
      args.push("--provider", "mock", "--format", "markdown");
      return args.join(" ");
  }
  function readInput(env, name) {
      const key = `INPUT_${name.replace(/-/g, "_").toUpperCase()}`;
      return clean(env[key]);
  }
  function clean(value) {
      const trimmed = value?.trim();
      return trimmed ? trimmed : undefined;
  }
  function normalizeMode(value) {
      const normalized = value.trim().toLowerCase();
      if (normalized === "diagnose" || normalized === "dry-run") {
          return normalized;
      }
      throw new Error(`GitHub Action mode "${normalized}" is not supported. Use diagnose or dry-run.`);
  }
  function normalizeDelivery(value) {
      const normalized = value.trim().toLowerCase();
      if (normalized === "step-summary" || normalized === "stdout" || normalized === "file" || normalized === "pr-comment") {
          return normalized;
      }
      throw new Error(`GitHub Action delivery "${normalized}" is not supported. Use step-summary, stdout, file, or pr-comment. PR comments require explicit delivery=pr-comment; workflow reruns are not available.`);
  }
  function normalizeProvider(value) {
      const normalized = value.trim().toLowerCase();
      if (!normalized || normalized === "mock") {
          return "mock";
      }
      throw new Error(`GitHub Action provider "${normalized}" is not supported. Use provider=mock.`);
  }
  function parsePositiveInteger(value, label) {
      const numberValue = Number(value);
      if (!Number.isInteger(numberValue) || numberValue <= 0) {
          throw new Error(`${label} must be a positive integer.`);
      }
      return numberValue;
  }
  function repositoryFullName(value) {
      if (!isObject(value) || typeof value.full_name !== "string") {
          return undefined;
      }
      return clean(value.full_name);
  }
  function firstPullRequestNumber(value) {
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
  function positiveIdString(value) {
      if (typeof value !== "number" && typeof value !== "string") {
          return undefined;
      }
      const numberValue = Number(value);
      return Number.isInteger(numberValue) && numberValue > 0 ? String(numberValue) : undefined;
  }
  function formatDelivery(value) {
      return value
          .split("-")
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(" ");
  }
  function safeStatusMessage(error) {
      const message = error instanceof Error ? error.message : String(error);
      return message
          .replace(/Bearer\s+[A-Za-z0-9._-]+/giu, "Bearer [REDACTED]")
          .replace(/\bgithub_pat_[A-Za-z0-9_]+\b/gu, "[REDACTED]")
          .replace(/\bgh[pousr]_[A-Za-z0-9_]+\b/gu, "[REDACTED]")
          .replace(/\b(token|api_key|password)=([^\s]+)/giu, "$1=[REDACTED]");
  }
  function defaultStdout(message) {
      process.stdout.write(`${message}\n`);
  }
  function isObject(value) {
      return typeof value === "object" && value !== null;
  }
  if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
      runAction().catch((error) => {
          const message = error instanceof Error ? error.message : String(error);
          process.stderr.write(`::error::${escapeAnnotation(message)}\n`);
          process.exitCode = 1;
      });
  }
  function escapeAnnotation(value) {
      return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  }
  exports.readActionInput = readActionInput;
  exports.resolveActionRequest = resolveActionRequest;
  exports.buildActionRequest = buildActionRequest;
  exports.buildActionDryRunSummary = buildActionDryRunSummary;
  exports.runActionDryRun = runActionDryRun;
  exports.runAction = runAction;
  exports.runActionDiagnose = runActionDiagnose;
  exports.parseActionEventDefaults = parseActionEventDefaults;
});

__modules.set("packages/agent-core/dist/index.js", (exports) => {
  const { MockDiagnosisProvider } = __require("packages/agent-core/dist/providers/mock-provider.js");
  class DiagnosisProviderSelectionError extends Error {
      constructor(message) {
          super(message);
          this.name = "DiagnosisProviderSelectionError";
      }
  }
  function createDiagnosisProvider(options = {}) {
      const provider = (options.provider ?? "mock").trim().toLowerCase();
      if (!provider || provider === "mock") {
          return new MockDiagnosisProvider();
      }
      throw new DiagnosisProviderSelectionError(`Diagnosis provider "${provider}" is not available in this release preview. The mock provider is the only offline default; real LLM providers require a future explicit opt-in implementation.`);
  }
  const __reexport0 = __require("packages/agent-core/dist/model-context.js");
  exports.renderModelReadyContext = __reexport0.renderModelReadyContext;
  const __reexport1 = __require("packages/agent-core/dist/providers/mock-provider.js");
  exports.MockDiagnosisProvider = __reexport1.MockDiagnosisProvider;
  exports.DiagnosisProviderSelectionError = DiagnosisProviderSelectionError;
  exports.createDiagnosisProvider = createDiagnosisProvider;
});

__modules.set("packages/agent-core/dist/providers/mock-provider.js", (exports) => {
  class MockDiagnosisProvider {
      async diagnose(context) {
          const topSignal = context.signals[0] ?? fallbackSignal(context);
          const evidence = selectEvidence(context.signals, topSignal).map(toEvidence);
          return {
              failureKind: topSignal.kind,
              confidence: topSignal.confidence,
              rootCause: rootCauseFor(topSignal),
              evidence: evidence.length > 0 ? evidence : [toEvidence(topSignal)],
              suggestedFix: suggestedFixFor(topSignal, context.pr?.changedFiles ?? []),
              autoFixEligibility: "not_eligible",
              riskLevel: riskLevelFor(topSignal)
          };
      }
  }
  function toEvidence(signal) {
      return {
          title: signal.title,
          message: signal.message,
          file: signal.file,
          line: signal.line,
          testName: signal.testName,
          excerpt: signal.rawExcerpt,
          confidence: signal.confidence
      };
  }
  function fallbackSignal(context) {
      return {
          kind: "unknown",
          title: "Unclassified CI failure",
          message: "No parser signal was available.",
          rawExcerpt: context.compactLogExcerpt.slice(0, 1000),
          confidence: 0.1
      };
  }
  function rootCauseFor(signal) {
      const location = [signal.file, signal.line ? `line ${signal.line}` : undefined].filter(Boolean).join(": ");
      switch (signal.kind) {
          case "test":
              return `A test failure was detected${location ? ` near ${location}` : ""}: ${signal.message}`;
          case "lint":
              return `A lint rule failed${location ? ` near ${location}` : ""}: ${signal.message}`;
          case "typecheck":
              return `TypeScript reported a type-checking error${location ? ` near ${location}` : ""}: ${signal.message}`;
          case "dependency":
              return `CI could not resolve a dependency or import${location ? ` near ${location}` : ""}: ${signal.message}`;
          case "build":
              return `The build step failed${location ? ` near ${location}` : ""}: ${signal.message}`;
          case "infra":
              return `The CI runner or environment appears to have failed: ${signal.message}`;
          case "unknown":
              return `The failure could not be classified deterministically: ${signal.message}`;
      }
  }
  function suggestedFixFor(signal, changedFiles) {
      const changedFileHint = changedFiles.length > 0 ? ` Review the related PR changes: ${changedFiles.slice(0, 5).join(", ")}.` : "";
      switch (signal.kind) {
          case "test":
              return `Inspect the failing test expectation and the code path it covers.${changedFileHint}`;
          case "lint":
              return `Fix the reported lint violation without disabling the rule or skipping checks.${changedFileHint}`;
          case "typecheck":
              return `Update the affected TypeScript types or call site so the compiler error is resolved.${changedFileHint}`;
          case "dependency":
              return `Verify the missing package, import path, workspace dependency, and lockfile entry before changing CI behavior.${changedFileHint}`;
          case "build":
              return `Reproduce the build locally, fix the first reported build error, and keep the build command unchanged.${changedFileHint}`;
          case "infra":
              return "Check runner availability, permissions, and transient infrastructure conditions before changing application code.";
          case "unknown":
              return `Read the compact log excerpt and reproduce the failing command locally.${changedFileHint}`;
      }
  }
  function selectEvidence(signals, fallback) {
      const hasNonGithubSignal = signals.some((signal) => signal.title !== "GitHub Actions step error");
      const meaningfulSignals = signals.filter((signal) => !isLowValueStepExit(signal, hasNonGithubSignal));
      const candidates = meaningfulSignals.length > 0 ? meaningfulSignals : signals;
      const selected = uniqueEvidence(candidates).slice(0, 4);
      return selected.length > 0 ? selected : [fallback];
  }
  function isLowValueStepExit(signal, hasNonGithubSignal) {
      if (hasNonGithubSignal && signal.title === "GitHub Actions step error") {
          return true;
      }
      return (signal.title === "GitHub Actions step error" &&
          /^Process completed with exit code \d+\.$/.test(signal.message) &&
          signal.kind === "unknown");
  }
  function uniqueEvidence(signals) {
      const seen = new Set();
      const result = [];
      for (const signal of signals) {
          const key = [signal.title, normalizeEvidenceText(signal.rawExcerpt)].join("|");
          if (!seen.has(key)) {
              seen.add(key);
              result.push(signal);
          }
      }
      return result;
  }
  function normalizeEvidenceText(value) {
      return value.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 500);
  }
  function riskLevelFor(signal) {
      if (signal.kind === "infra" || signal.kind === "unknown") {
          return "unknown";
      }
      if (signal.kind === "dependency" || signal.kind === "build") {
          return "medium";
      }
      return "low";
  }
  exports.MockDiagnosisProvider = MockDiagnosisProvider;
});

__modules.set("packages/agent-core/dist/model-context.js", (exports) => {
  const defaultModelReadyContextOptions = {
      maxSignalExcerptChars: 1_200,
      maxLogChars: 8_000,
      maxDiffChars: 6_000,
      maxRepositoryExcerptChars: 2_000
  };
  function renderModelReadyContext(context, options = {}) {
      const limits = {
          ...defaultModelReadyContextOptions,
          ...options
      };
      const sections = [
          renderMetadata(context),
          renderSignals(context, limits.maxSignalExcerptChars),
          renderCompactLog(context, limits.maxLogChars),
          renderPullRequest(context, limits.maxDiffChars),
          renderRepositoryContext(context, limits.maxRepositoryExcerptChars)
      ].filter(Boolean);
      return redactProviderBoundarySecrets(sections.join("\n\n"));
  }
  function renderMetadata(context) {
      const lines = [
          "# CI Doctor Model Context",
          `Source: ${context.source}`,
          context.repo ? `Repository: ${context.repo}` : undefined,
          context.runId ? `Workflow Run: ${context.runId}` : undefined,
          context.pr?.number ? `Pull Request: #${context.pr.number}` : undefined,
          context.workflowJobs && context.workflowJobs.length > 0
              ? `Workflow Jobs: ${context.workflowJobs.map(formatWorkflowJob).join(", ")}`
              : undefined,
          `Redactions Applied Before Provider Boundary: ${context.redactionCount}`
      ].filter(Boolean);
      return lines.join("\n");
  }
  function renderSignals(context, maxExcerptChars) {
      if (context.signals.length === 0) {
          return "## Signals\nNo structured signals were detected.";
      }
      const signals = context.signals
          .slice(0, 6)
          .map((signal, index) => {
          const location = [signal.file, signal.line ? `line ${signal.line}` : undefined].filter(Boolean).join(": ");
          const testName = signal.testName ? `\nTest: ${signal.testName}` : "";
          return [
              `Signal ${index + 1}: ${signal.title}`,
              `Kind: ${signal.kind}`,
              `Confidence: ${Math.round(signal.confidence * 100)}%`,
              location ? `Location: ${location}` : undefined,
              testName ? testName.trimStart() : undefined,
              `Message: ${signal.message}`,
              "Excerpt:",
              truncate(signal.rawExcerpt, maxExcerptChars)
          ]
              .filter(Boolean)
              .join("\n");
      })
          .join("\n\n");
      return `## Signals\n${signals}`;
  }
  function renderCompactLog(context, maxChars) {
      if (!context.compactLogExcerpt.trim()) {
          return "";
      }
      return `## Compact Log Excerpt\n${truncate(context.compactLogExcerpt, maxChars)}`;
  }
  function renderPullRequest(context, maxDiffChars) {
      if (!context.pr) {
          return "";
      }
      const changedFiles = context.pr.changedFiles.length > 0 ? context.pr.changedFiles.join(", ") : "None detected";
      const diffUnavailable = context.pr.diffUnavailableReason
          ? `\nDiff: Unavailable (${context.pr.diffUnavailableReason})`
          : "";
      const diff = context.pr.diffExcerpt ? `\nDiff Excerpt:\n${truncate(context.pr.diffExcerpt, maxDiffChars)}` : "";
      return `## Pull Request Context\nChanged Files: ${changedFiles}${diffUnavailable}${diff}`;
  }
  function renderRepositoryContext(context, maxExcerptChars) {
      const repositoryContext = context.repositoryContext;
      if (!repositoryContext || repositoryContext.files.length === 0) {
          return "";
      }
      const files = repositoryContext.files.map((file, index) => renderRepositoryFile(file, index, maxExcerptChars)).join("\n\n");
      return `## Repository Context\n${files}`;
  }
  function renderRepositoryFile(file, index, maxExcerptChars) {
      const location = file.startLine && file.endLine ? ` lines ${file.startLine}-${file.endLine}` : "";
      const base = [`File ${index + 1}: ${file.path}${location}`, `Status: ${file.status}`];
      if (file.reason) {
          base.push(`Reason: ${file.reason}`);
      }
      if (file.excerpt) {
          base.push("Excerpt:", truncate(file.excerpt, maxExcerptChars));
      }
      return base.join("\n");
  }
  function formatWorkflowJob(job) {
      const name = job.name ?? `job ${job.id}`;
      const state = job.conclusion ?? job.status;
      return state ? `${name} (#${job.id}, ${state})` : `${name} (#${job.id})`;
  }
  function truncate(text, maxChars) {
      if (text.length <= maxChars) {
          return text;
      }
      if (maxChars <= 32) {
          return text.slice(0, maxChars);
      }
      const marker = `\n...[truncated ${text.length - maxChars} chars]...\n`;
      const side = Math.max(1, Math.floor((maxChars - marker.length) / 2));
      return `${text.slice(0, side)}${marker}${text.slice(text.length - side)}`.slice(0, maxChars);
  }
  function redactProviderBoundarySecrets(input) {
      return input
          .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED:github-token]")
          .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED:openai-key]")
          .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:aws-key]")
          .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, "Bearer [REDACTED:bearer-token]")
          .replace(/\b(password|token|api_key)\s*=(?!=)\s*(['"]?)[^'"\s;&]+(\2)/gi, "$1=[REDACTED:secret-assignment]")
          .replace(/^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(['"]?)[^'"\r\n]+(\2)$/gim, "$1[REDACTED:secret-assignment]");
  }
  exports.renderModelReadyContext = renderModelReadyContext;
});

__modules.set("packages/context-builder/dist/index.js", (exports) => {
  const { readFile } = __external_node_fs_promises;
  const { resolve, sep } = __external_node_path;
  const { parseLog, redactSecrets } = __require("packages/log-parser/dist/index.js");
  const defaultContextBudgets = {
      maxLogChars: 20_000,
      maxDiffChars: 12_000
  };
  const defaultRepositoryContextBudgets = {
      maxFiles: 8,
      maxFileChars: 4_000,
      maxTotalChars: 16_000,
      contextLines: 20
  };
  function buildFailureContextPack(input) {
      const maxLogChars = input.maxLogChars ?? defaultContextBudgets.maxLogChars;
      const maxDiffChars = input.maxDiffChars ?? defaultContextBudgets.maxDiffChars;
      const redactedLog = redactSecrets(input.rawLog);
      const redactedDiff = input.diff ? redactSecrets(input.diff) : undefined;
      const redactedDiffUnavailableReason = input.prDiffUnavailableReason
          ? redactSecrets(input.prDiffUnavailableReason)
          : undefined;
      const compactLogExcerpt = truncateMiddle(redactedLog.text, maxLogChars);
      const compactDiffExcerpt = redactedDiff ? truncateMiddle(redactedDiff.text, maxDiffChars) : undefined;
      const changedFiles = input.diff ? parseChangedFiles(input.diff) : [];
      const pr = buildPullRequestContext(input, changedFiles, compactDiffExcerpt, redactedDiffUnavailableReason?.text);
      const repositoryContext = input.repositoryContext ? copyAndRedactRepositoryContext(input.repositoryContext) : undefined;
      return {
          source: input.source ?? "local-file",
          repo: input.repo,
          runId: input.runId,
          workflowJobs: input.workflowJobs?.map(copyWorkflowJobContext),
          repositoryContext: repositoryContext?.context,
          pr,
          signals: parseLog(compactLogExcerpt),
          compactLogExcerpt,
          redactionCount: redactedLog.redactionCount +
              (redactedDiff?.redactionCount ?? 0) +
              (redactedDiffUnavailableReason?.redactionCount ?? 0) +
              (repositoryContext?.redactionCount ?? 0),
          tokenBudget: {
              maxLogChars,
              maxDiffChars
          }
      };
  }
  function copyWorkflowJobContext(job) {
      return {
          id: job.id,
          name: job.name,
          status: job.status,
          conclusion: job.conclusion,
          htmlUrl: job.htmlUrl,
          workflowName: job.workflowName,
          startedAt: job.startedAt,
          completedAt: job.completedAt
      };
  }
  function parseChangedFiles(diff) {
      const files = new Set();
      const lines = diff.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] ?? "";
          if (line.startsWith("diff --git ")) {
              const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
              if (match) {
                  files.add(match[2]);
              }
          }
      }
      return Array.from(files).sort();
  }
  async function buildRepositoryContext(input) {
      const tokenBudget = normalizeRepositoryContextBudget(input);
      const repoRoot = resolve(input.repoRoot);
      const changedFiles = parseChangedFiles(input.diff).slice(0, tokenBudget.maxFiles);
      const rangesByFile = parseChangedFileLineRanges(input.diff);
      const files = [];
      let remainingTotalChars = tokenBudget.maxTotalChars;
      let redactionCount = 0;
      for (const filePath of changedFiles) {
          if (remainingTotalChars <= 0) {
              files.push(skippedRepositoryFile(filePath, "repository context total budget exhausted"));
              continue;
          }
          const skipReason = skipReasonForRepositoryPath(filePath);
          if (skipReason) {
              files.push(skippedRepositoryFile(filePath, skipReason));
              continue;
          }
          const resolvedFile = resolveRepositoryFile(repoRoot, filePath);
          if (!resolvedFile) {
              files.push(skippedRepositoryFile(filePath, "path resolves outside repository root"));
              continue;
          }
          let fileText;
          try {
              fileText = await readFile(resolvedFile, "utf8");
          }
          catch (error) {
              if (isNodeError(error) && error.code === "ENOENT") {
                  files.push({
                      path: filePath,
                      status: "missing",
                      truncated: false,
                      reason: "file not found in local checkout"
                  });
                  continue;
              }
              files.push(skippedRepositoryFile(filePath, "unable to read file from local checkout"));
              continue;
          }
          if (fileText.includes("\u0000")) {
              files.push(skippedRepositoryFile(filePath, "binary file skipped"));
              continue;
          }
          const sourceExcerpt = buildSourceExcerpt(fileText, rangesByFile.get(filePath) ?? [], tokenBudget.contextLines);
          const excerptBudget = Math.min(tokenBudget.maxFileChars, remainingTotalChars);
          const excerpt = truncateMiddle(sourceExcerpt.excerpt, excerptBudget);
          const redacted = redactSecrets(excerpt);
          redactionCount += redacted.redactionCount;
          remainingTotalChars -= redacted.text.length;
          files.push({
              path: filePath,
              status: "included",
              startLine: sourceExcerpt.startLine,
              endLine: sourceExcerpt.endLine,
              excerpt: redacted.text,
              truncated: sourceExcerpt.truncated || sourceExcerpt.excerpt.length > excerptBudget
          });
      }
      return {
          files,
          redactionCount,
          tokenBudget
      };
  }
  function parseChangedFileLineRanges(diff) {
      const ranges = new Map();
      let currentFile;
      for (const line of diff.split("\n")) {
          const diffMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
          if (diffMatch) {
              currentFile = diffMatch[2];
              continue;
          }
          const newFileMatch = line.match(/^\+\+\+ b\/(.+)$/);
          if (newFileMatch) {
              currentFile = newFileMatch[1];
              continue;
          }
          const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
          if (!hunkMatch || !currentFile) {
              continue;
          }
          const startLine = Number(hunkMatch[1]);
          const length = hunkMatch[2] ? Number(hunkMatch[2]) : 1;
          const endLine = length <= 0 ? startLine : startLine + length - 1;
          const fileRanges = ranges.get(currentFile) ?? [];
          fileRanges.push({ startLine, endLine });
          ranges.set(currentFile, fileRanges);
      }
      return ranges;
  }
  function truncateMiddle(text, maxChars) {
      if (text.length <= maxChars) {
          return text;
      }
      if (maxChars <= 80) {
          return text.slice(0, maxChars);
      }
      const marker = `\n...[truncated ${text.length - maxChars} chars]...\n`;
      const side = Math.floor((maxChars - marker.length) / 2);
      const head = text.slice(0, side);
      const tail = text.slice(text.length - side);
      return `${head}${marker}${tail}`.slice(0, maxChars);
  }
  function normalizeRepositoryContextBudget(input) {
      return {
          maxFiles: positiveIntegerOrDefault(input.maxFiles, defaultRepositoryContextBudgets.maxFiles),
          maxFileChars: positiveIntegerOrDefault(input.maxFileChars, defaultRepositoryContextBudgets.maxFileChars),
          maxTotalChars: positiveIntegerOrDefault(input.maxTotalChars, defaultRepositoryContextBudgets.maxTotalChars),
          contextLines: positiveIntegerOrDefault(input.contextLines, defaultRepositoryContextBudgets.contextLines)
      };
  }
  function positiveIntegerOrDefault(value, fallback) {
      if (value === undefined || !Number.isFinite(value)) {
          return fallback;
      }
      return Math.max(1, Math.floor(value));
  }
  function skipReasonForRepositoryPath(filePath) {
      const segments = filePath.split(/[\\/]+/).filter(Boolean);
      const skippedDirectories = new Set([".git", "node_modules", ".pnpm", "dist", "build", "coverage"]);
      const skippedSegment = segments.find((segment) => skippedDirectories.has(segment));
      return skippedSegment ? `skipped ${skippedSegment} path` : undefined;
  }
  function resolveRepositoryFile(repoRoot, filePath) {
      const resolvedFile = resolve(repoRoot, filePath);
      if (resolvedFile === repoRoot || resolvedFile.startsWith(`${repoRoot}${sep}`)) {
          return resolvedFile;
      }
      return undefined;
  }
  function skippedRepositoryFile(path, reason) {
      return {
          path,
          status: "skipped",
          truncated: false,
          reason
      };
  }
  function buildSourceExcerpt(fileText, ranges, contextLines) {
      const lines = fileText.replace(/\r\n/g, "\n").split("\n");
      if (lines.length === 0) {
          return { excerpt: "", truncated: false };
      }
      const windows = mergeLineRanges((ranges.length > 0 ? ranges : [{ startLine: 1, endLine: Math.min(lines.length, contextLines * 2 + 1) }]).map((range) => ({
          startLine: Math.max(1, range.startLine - contextLines),
          endLine: Math.min(lines.length, range.endLine + contextLines)
      })));
      const width = String(lines.length).length;
      const excerptLines = [];
      windows.forEach((window, index) => {
          if (index > 0) {
              excerptLines.push("...");
          }
          for (let lineNumber = window.startLine; lineNumber <= window.endLine; lineNumber += 1) {
              excerptLines.push(`${String(lineNumber).padStart(width, " ")} | ${lines[lineNumber - 1] ?? ""}`);
          }
      });
      const startLine = windows[0]?.startLine;
      const endLine = windows[windows.length - 1]?.endLine;
      return {
          excerpt: excerptLines.join("\n"),
          startLine,
          endLine,
          truncated: startLine !== 1 || endLine !== lines.length || windows.length > 1
      };
  }
  function mergeLineRanges(ranges) {
      const sortedRanges = [...ranges].sort((left, right) => left.startLine - right.startLine || left.endLine - right.endLine);
      const merged = [];
      for (const range of sortedRanges) {
          const previous = merged[merged.length - 1];
          if (!previous || range.startLine > previous.endLine + 1) {
              merged.push({ ...range });
              continue;
          }
          previous.endLine = Math.max(previous.endLine, range.endLine);
      }
      return merged;
  }
  function copyAndRedactRepositoryContext(context) {
      let addedRedactions = 0;
      const files = context.files.map((file) => {
          if (!file.excerpt) {
              return { ...file };
          }
          const redacted = redactSecrets(file.excerpt);
          addedRedactions += redacted.redactionCount;
          return {
              ...file,
              excerpt: redacted.text
          };
      });
      const redactionCount = context.redactionCount + addedRedactions;
      return {
          context: {
              files,
              redactionCount,
              tokenBudget: { ...context.tokenBudget }
          },
          redactionCount
      };
  }
  function isNodeError(error) {
      return error instanceof Error && "code" in error;
  }
  function buildPullRequestContext(input, changedFiles, diffExcerpt, diffUnavailableReason) {
      if (!input.diff && input.prNumber === undefined && changedFiles.length === 0 && !diffUnavailableReason) {
          return undefined;
      }
      return {
          number: input.prNumber,
          title: input.prTitle,
          baseRef: input.baseRef,
          headRef: input.headRef,
          changedFiles,
          diffExcerpt,
          diffUnavailableReason
      };
  }
  exports.buildFailureContextPack = buildFailureContextPack;
  exports.parseChangedFiles = parseChangedFiles;
  exports.buildRepositoryContext = buildRepositoryContext;
  exports.parseChangedFileLineRanges = parseChangedFileLineRanges;
  exports.truncateMiddle = truncateMiddle;
  exports.defaultContextBudgets = defaultContextBudgets;
  exports.defaultRepositoryContextBudgets = defaultRepositoryContextBudgets;
});

__modules.set("packages/log-parser/dist/index.js", (exports) => {
  const __reexport0 = __require("packages/log-parser/dist/redact.js");
  exports.redactSecrets = __reexport0.redactSecrets;
  const ansiPattern =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;
  function stripAnsi(input) {
      return input.replace(ansiPattern, "");
  }
  function parseLog(rawLog) {
      const log = stripAnsi(rawLog);
      const signals = [
          ...parseGithubAnnotations(log),
          ...parseGithubBracketErrors(log),
          ...parsePytest(log),
          ...parsePythonTraceback(log),
          ...parseVitestOrJest(log),
          ...parseTypeScript(log),
          ...parseEslint(log),
          ...parseDependencyFailures(log),
          ...parseBuildFailures(log),
          ...parseInfraFailures(log)
      ];
      if (signals.length === 0) {
          signals.push({
              kind: "unknown",
              title: "Unclassified CI failure",
              message: "The log did not match a known failure pattern.",
              rawExcerpt: firstMeaningfulExcerpt(log),
              confidence: 0.2
          });
      }
      return signals
          .map(normalizeSignal)
          .sort(compareSignals)
          .filter(dedupeSignals());
  }
  function parseGithubAnnotations(log) {
      const signals = [];
      const pattern = /^::error(?:\s+([^:]*?))?::(.+)$/gm;
      let match;
      while ((match = pattern.exec(log)) !== null) {
          const props = parseAnnotationProperties(match[1] ?? "");
          const message = match[2]?.trim() ?? "GitHub Actions error annotation";
          signals.push({
              kind: kindFromMessage(message),
              title: "GitHub Actions error annotation",
              message,
              file: props.file,
              line: props.line ? Number(props.line) : undefined,
              rawExcerpt: match[0],
              confidence: 0.92
          });
      }
      return signals;
  }
  function parseGithubBracketErrors(log) {
      return collectMatches(log, /^##\[error](.+)$/gm, (match) => {
          const message = match[1]?.trim() ?? "GitHub Actions step error";
          return {
              kind: kindFromMessage(message),
              title: "GitHub Actions step error",
              message,
              rawExcerpt: match[0],
              confidence: 0.78
          };
      });
  }
  function parsePytest(log) {
      const signals = [];
      const failurePattern = /^_{2,}\s+(.+?)\s+_{2,}$/gm;
      let match;
      while ((match = failurePattern.exec(log)) !== null) {
          const testName = match[1]?.trim();
          const excerpt = excerptAround(log, match.index, 900);
          const assertion = excerpt.match(/\bE\s+(AssertionError:.*|assert .+)/);
          const file = findPytestFile(excerpt) ?? testName?.split("::")[0];
          signals.push({
              kind: "test",
              title: "pytest test failure",
              message: assertion?.[1]?.trim() ?? `pytest reported a failing test: ${testName}`,
              testName,
              file,
              line: findFirstLineNumber(excerpt) ?? findLineForFile(log, file),
              rawExcerpt: excerpt,
              confidence: 0.9
          });
      }
      const shortPattern = /^FAILED\s+([^\s]+)\s+-\s+(.+)$/gm;
      while ((match = shortPattern.exec(log)) !== null) {
          signals.push({
              kind: "test",
              title: "pytest failure summary",
              message: match[2]?.trim() ?? "pytest reported a failing test",
              testName: match[1]?.trim(),
              file: match[1]?.split("::")[0],
              rawExcerpt: match[0],
              confidence: 0.82
          });
      }
      return signals;
  }
  function parsePythonTraceback(log) {
      const index = log.indexOf("Traceback (most recent call last):");
      if (index === -1) {
          return [];
      }
      const excerpt = excerptAround(log, index, 1200);
      const errorLine = excerpt
          .split("\n")
          .reverse()
          .find((line) => /^[A-Za-z_][\w.]*Error:/.test(line.trim()));
      return [
          {
              kind: "test",
              title: "Python traceback",
              message: errorLine?.trim() ?? "Python traceback detected in CI log.",
              file: findTracebackFile(excerpt),
              line: findFirstLineNumber(excerpt),
              rawExcerpt: excerpt,
              confidence: 0.74
          }
      ];
  }
  function parseVitestOrJest(log) {
      const signals = [];
      const hasJavaScriptTestContext = /(?:vitest|jest|\.test\.[cm]?[jt]sx?|\.spec\.[cm]?[jt]sx?|^FAIL\s+)/im.test(log);
      const failedTestPattern = /^\s*(?:FAIL|×|✕)\s+(.+)$/gm;
      let match;
      while ((match = failedTestPattern.exec(log)) !== null) {
          const message = match[1]?.trim() ?? "JavaScript test failure";
          signals.push({
              kind: "test",
              title: "Vitest/Jest test failure",
              message,
              testName: message,
              file: findNearbyFile(log, match.index),
              rawExcerpt: excerptAround(log, match.index, 900),
              confidence: 0.86
          });
      }
      if (!hasJavaScriptTestContext) {
          return signals;
      }
      const assertionPattern = /(AssertionError:.+|Error:\s+expect\(.+)/g;
      while ((match = assertionPattern.exec(log)) !== null) {
          signals.push({
              kind: "test",
              title: "JavaScript assertion failure",
              message: match[1]?.trim() ?? "JavaScript assertion failure",
              file: findNearbyFile(log, match.index),
              rawExcerpt: excerptAround(log, match.index, 700),
              confidence: 0.79
          });
      }
      return signals;
  }
  function parseTypeScript(log) {
      return collectMatches(log, /^(.+?\.(?:ts|tsx))\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/gm, (match) => ({
          kind: "typecheck",
          title: `TypeScript ${match[4]}`,
          message: match[5]?.trim() ?? "TypeScript compiler error",
          file: match[1],
          line: Number(match[2]),
          rawExcerpt: match[0],
          confidence: 0.93
      }));
  }
  function parseEslint(log) {
      const signals = [];
      const lines = log.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] ?? "";
          const compact = line.trim();
          const match = compact.match(/^(\d+):(\d+)\s+(error|warning)\s+(.+?)\s+([@\w/-]+)$/);
          if (!match) {
              continue;
          }
          const file = findPreviousFileLine(lines, index);
          signals.push({
              kind: "lint",
              title: `ESLint ${match[3]}`,
              message: `${match[4]} (${match[5]})`,
              file,
              line: Number(match[1]),
              rawExcerpt: [file, line].filter(Boolean).join("\n"),
              confidence: 0.88
          });
      }
      return signals;
  }
  function parseDependencyFailures(log) {
      const patterns = [
          {
              pattern: /(Cannot find module ['"].+['"].*)/gi,
              title: "Module not found",
              kind: "dependency",
              confidence: 0.8
          },
          {
              pattern: /(ModuleNotFoundError:\s+No module named ['"].+['"])/gi,
              title: "Python import error",
              kind: "dependency",
              confidence: 0.8
          },
          {
              pattern: /(ImportError:\s+.+)/gi,
              title: "Import error",
              kind: "dependency",
              confidence: 0.76
          },
          {
              pattern: /((?:npm|pnpm|yarn) ERR![^\n]*(?:ERESOLVE|notarget|peer dep|dependency|ERR_PNPM|lockfile)[^\n]*)/gi,
              title: "Dependency installation error",
              kind: "dependency",
              confidence: 0.72
          },
          {
              pattern: /(ERR_PNPM_[A-Z_]+[^\n]*)/g,
              title: "pnpm dependency error",
              kind: "dependency",
              confidence: 0.72
          }
      ];
      return patterns.flatMap(({ pattern, title, kind, confidence }) => collectMatches(log, pattern, (match) => ({
          kind,
          title,
          message: match[1]?.trim() ?? title,
          rawExcerpt: excerptAround(log, match.index, 700),
          confidence
      })));
  }
  function parseBuildFailures(log) {
      const patterns = [
          {
              pattern: /(error during build:\s*[\s\S]{0,300}?)(?=\n\n|\n[A-Z][^\n]*\n|$)/gi,
              title: "Build tool error",
              confidence: 0.78
          },
          {
              pattern: /(Build failed with \d+ errors?[^\n]*)/gi,
              title: "Build failed",
              confidence: 0.76
          },
          {
              pattern: /(RollupError:\s+.+|ViteError:\s+.+|esbuild.+ERROR:.+)/gi,
              title: "Bundler error",
              confidence: 0.76
          }
      ];
      return patterns.flatMap(({ pattern, title, confidence }) => collectMatches(log, pattern, (match) => ({
          kind: "build",
          title,
          message: buildFailureMessage(match[1] ?? title),
          file: findBuildFile(match[1] ?? ""),
          rawExcerpt: excerptAround(log, match.index, 900),
          confidence
      })));
  }
  function parseInfraFailures(log) {
      const patterns = [
          {
              pattern: /((?:The job running on runner .+? exceeded the maximum execution time|The operation was canceled|Job was canceled)[^\n]*)/gi,
              title: "CI job timeout or cancellation",
              confidence: 0.82
          },
          {
              pattern: /((?:No space left on device|ENOSPC|disk quota exceeded)[^\n]*)/gi,
              title: "CI runner disk space failure",
              confidence: 0.82
          },
          {
              pattern: /((?:runner|hosted agent).*(?:lost communication|was stopped|is offline)[^\n]*)/gi,
              title: "CI runner availability failure",
              confidence: 0.78
          }
      ];
      return patterns.flatMap(({ pattern, title, confidence }) => collectMatches(log, pattern, (match) => ({
          kind: "infra",
          title,
          message: firstLine(match[1] ?? title),
          rawExcerpt: excerptAround(log, match.index, 700),
          confidence
      })));
  }
  function collectMatches(log, pattern, build) {
      const signals = [];
      let match;
      while ((match = pattern.exec(log)) !== null) {
          signals.push(build(match));
      }
      return signals;
  }
  function normalizeSignal(signal) {
      return {
          ...signal,
          rawExcerpt: signal.rawExcerpt.trim(),
          confidence: Math.max(0, Math.min(1, Number(signal.confidence.toFixed(2))))
      };
  }
  function compareSignals(left, right) {
      return (right.confidence - left.confidence ||
          kindPriority(right.kind) - kindPriority(left.kind) ||
          left.title.localeCompare(right.title) ||
          left.message.localeCompare(right.message));
  }
  function kindPriority(kind) {
      switch (kind) {
          case "typecheck":
              return 7;
          case "test":
              return 6;
          case "lint":
              return 5;
          case "dependency":
              return 4;
          case "build":
              return 3;
          case "infra":
              return 2;
          case "unknown":
              return 1;
      }
  }
  function dedupeSignals() {
      const seen = new Set();
      return (signal) => {
          const key = [
              signal.kind,
              signal.file ?? "",
              signal.line ?? "",
              normalizeMessage(signal.message)
          ].join("|");
          if (seen.has(key)) {
              return false;
          }
          seen.add(key);
          return true;
      };
  }
  function parseAnnotationProperties(value) {
      const props = {};
      for (const part of value.split(",")) {
          const [key, ...rest] = part.split("=");
          if (key && rest.length > 0) {
              props[key.trim()] = rest.join("=").trim();
          }
      }
      return props;
  }
  function kindFromMessage(message) {
      const lower = message.toLowerCase();
      if (/\b(ts\d+|type|typescript)\b/.test(lower))
          return "typecheck";
      if (/\b(eslint|lint)\b/.test(lower))
          return "lint";
      if (/\b(test|pytest|jest|vitest|assert)\b/.test(lower))
          return "test";
      if (/\b(npm|pnpm|module|import|dependency|package)\b/.test(lower))
          return "dependency";
      if (/\b(build|compile)\b/.test(lower))
          return "build";
      if (/\b(timeout|runner|network|permission|disk)\b/.test(lower))
          return "infra";
      return "unknown";
  }
  function firstMeaningfulExcerpt(log) {
      const lines = log
          .split("\n")
          .map((line) => line.trimEnd())
          .filter((line) => line.trim().length > 0);
      return lines.slice(0, 20).join("\n").slice(0, 1200);
  }
  function excerptAround(log, index, maxChars) {
      const half = Math.floor(maxChars / 2);
      const rawStart = Math.max(0, index - half);
      const rawEnd = Math.min(log.length, index + half);
      const nextLineBreak = log.indexOf("\n", rawStart);
      const previousLineBreak = log.lastIndexOf("\n", rawEnd);
      const start = rawStart === 0 || nextLineBreak === -1 || nextLineBreak >= index ? rawStart : nextLineBreak + 1;
      const end = rawEnd === log.length || previousLineBreak === -1 || previousLineBreak <= index ? rawEnd : previousLineBreak;
      return log.slice(start, end).trim();
  }
  function findPytestFile(excerpt) {
      return excerpt.match(/^([^\s:]+\.py):\d+:/m)?.[1] ?? excerpt.match(/^(tests\/[^\s:]+\.py)/m)?.[1];
  }
  function findTracebackFile(excerpt) {
      return excerpt.match(/File "([^"]+)", line \d+/)?.[1];
  }
  function findFirstLineNumber(excerpt) {
      const match = excerpt.match(/(?:line\s+|:)(\d+)(?:,|:)/);
      return match ? Number(match[1]) : undefined;
  }
  function findLineForFile(log, file) {
      if (!file) {
          return undefined;
      }
      const match = log.match(new RegExp(`${escapeRegExp(file)}:(\\d+):`));
      return match ? Number(match[1]) : undefined;
  }
  function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function findNearbyFile(log, index) {
      return excerptAround(log, index, 1000).match(/([A-Za-z0-9_./-]+\.(?:test|spec)?\.[cm]?[jt]sx?)/)?.[1];
  }
  function findPreviousFileLine(lines, index) {
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
          const line = lines[cursor]?.trim();
          if (line && /\.[cm]?[jt]sx?$/.test(line)) {
              return line;
          }
      }
      return undefined;
  }
  function firstLine(value) {
      return (value
          .split("\n")
          .map((line) => line.trim())
          .find(Boolean) ?? value.trim());
  }
  function buildFailureMessage(value) {
      const lines = value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
      if (lines[0] && /^error during build:?$/i.test(lines[0]) && lines[1]) {
          return lines[1];
      }
      return lines[0] ?? value.trim();
  }
  function findBuildFile(excerpt) {
      return excerpt.match(/([A-Za-z0-9_./-]+\.(?:[cm]?[jt]sx?|css|scss|vue|svelte))/)?.[1];
  }
  function normalizeMessage(message) {
      return message.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 180);
  }
  exports.stripAnsi = stripAnsi;
  exports.parseLog = parseLog;
});

__modules.set("packages/log-parser/dist/redact.js", (exports) => {
  const rules = [
      {
          label: "github-token",
          replacement: "[REDACTED:github-token]",
          pattern: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g
      },
      {
          label: "openai-key",
          replacement: "[REDACTED:openai-key]",
          pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g
      },
      {
          label: "aws-key",
          replacement: "[REDACTED:aws-key]",
          pattern: /\bAKIA[0-9A-Z]{16}\b/g
      },
      {
          label: "bearer-token",
          replacement: "Bearer [REDACTED:bearer-token]",
          pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi
      },
      {
          label: "secret-assignment",
          replacement: "$1=[REDACTED:secret-assignment]",
          pattern: /\b(password|token|api_key)\s*=(?!=)\s*(['"]?)[^'"\s;&]+(\2)/gi
      },
      {
          label: "secret-assignment",
          replacement: "$1$2[REDACTED:secret-assignment]$2",
          pattern: /^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(['"]?)[^'"\r\n]+(\2)$/gim
      }
  ];
  function redactSecrets(input) {
      const counts = new Map();
      let text = input;
      for (const rule of rules) {
          text = text.replace(rule.pattern, (...args) => {
              const match = String(args[0]);
              if (match.includes("[REDACTED:")) {
                  return match;
              }
              counts.set(rule.label, (counts.get(rule.label) ?? 0) + 1);
              return rule.replacement.replace(/\$(\d)/g, (_, index) => String(args[Number(index)] ?? ""));
          });
      }
      const replacements = Array.from(counts.entries())
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([label, count]) => ({ label, count }));
      return {
          text,
          redactionCount: replacements.reduce((sum, item) => sum + item.count, 0),
          replacements
      };
  }
  exports.redactSecrets = redactSecrets;
});

__modules.set("packages/github-client/dist/index.js", (exports) => {
  const { inflateRawSync } = __external_node_zlib;
  class GitHubClientError extends Error {
      constructor(message) {
          super(message);
          this.name = "GitHubClientError";
      }
  }
  class DryRunPullRequestCommentClient {
      async deliverPullRequestComment(input) {
          const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
          return {
              mode: "dry-run",
              repository: input.repository,
              pullNumber,
              body: input.body,
              created: false
          };
      }
  }
  class FakePullRequestCommentClient {
      deliveries = [];
      async deliverPullRequestComment(input) {
          const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
          const result = {
              mode: "fake",
              repository: input.repository,
              pullNumber,
              body: input.body,
              created: false
          };
          this.deliveries.push(result);
          return result;
      }
  }
  function createPullRequestCommentClient(mode = "dry-run") {
      const normalizedMode = mode.trim().toLowerCase();
      if (!normalizedMode || normalizedMode === "dry-run") {
          return new DryRunPullRequestCommentClient();
      }
      throw new GitHubClientError(`Pull request comment delivery mode "${normalizedMode}" is not available. Use dry-run; real posting requires a future explicit opt-in implementation.`);
  }
  class GitHubRestClient {
      token;
      apiBaseUrl;
      apiVersion;
      fetchImpl;
      constructor(options) {
          const token = options.token.trim();
          if (!token) {
              throw new GitHubClientError("GITHUB_TOKEN is required for read-only GitHub ingestion.");
          }
          this.token = token;
          this.apiBaseUrl = (options.apiBaseUrl ?? "https://api.github.com").replace(/\/+$/, "");
          this.apiVersion = options.apiVersion ?? "2022-11-28";
          this.fetchImpl = options.fetch ?? defaultFetch;
      }
      async listWorkflowRunJobs(input) {
          const runId = normalizePositiveId(input.runId, "runId");
          const filter = input.filter ?? "latest";
          if (filter !== "latest" && filter !== "all") {
              throw new GitHubClientError('workflow job filter must be "latest" or "all".');
          }
          const perPage = 100;
          const jobs = [];
          let page = 1;
          let totalCount = Number.POSITIVE_INFINITY;
          while (jobs.length < totalCount) {
              const response = await this.requestJson(repositoryPath(input.repository, `/actions/runs/${runId}/jobs?filter=${filter}&per_page=${perPage}&page=${page}`), "workflow run jobs");
              const parsed = parseWorkflowJobsResponse(response);
              totalCount = parsed.totalCount;
              jobs.push(...parsed.jobs);
              if (parsed.jobs.length < perPage) {
                  break;
              }
              page += 1;
          }
          return jobs;
      }
      async fetchWorkflowRunLogs(input) {
          const runId = normalizePositiveId(input.runId, "runId");
          const archive = await this.requestBytes(repositoryPath(input.repository, `/actions/runs/${runId}/logs`), "application/vnd.github+json", "workflow run logs");
          return {
              repository: input.repository,
              logText: extractWorkflowLogArchiveText(archive),
              source: "workflow-run",
              runId: String(runId)
          };
      }
      async fetchWorkflowJobLog(input) {
          const jobId = normalizePositiveId(input.jobId, "jobId");
          const logBytes = await this.requestBytes(repositoryPath(input.repository, `/actions/jobs/${jobId}/logs`), "application/vnd.github+json", "workflow job log");
          return {
              repository: input.repository,
              logText: extractWorkflowLogArchiveText(logBytes),
              source: "workflow-job",
              jobId: String(jobId)
          };
      }
      async fetchPullRequestDiff(input) {
          const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
          const diff = await this.requestText(repositoryPath(input.repository, `/pulls/${pullNumber}`), "application/vnd.github.v3.diff", "pull request diff");
          return {
              repository: input.repository,
              pullNumber,
              diff
          };
      }
      async listIssueComments(input) {
          const issueNumber = normalizePositiveId(input.issueNumber, "issueNumber");
          const perPage = 100;
          const comments = [];
          let page = 1;
          while (true) {
              const response = await this.requestJson(repositoryPath(input.repository, `/issues/${issueNumber}/comments?per_page=${perPage}&page=${page}`), "issue comments");
              const parsed = parseIssueCommentsResponse(response);
              comments.push(...parsed);
              if (parsed.length < perPage) {
                  break;
              }
              page += 1;
          }
          return comments;
      }
      async createIssueComment(input) {
          const issueNumber = normalizePositiveId(input.issueNumber, "issueNumber");
          const response = await this.requestJson(repositoryPath(input.repository, `/issues/${issueNumber}/comments`), "issue comment", {
              method: "POST",
              body: { body: input.body },
              errorAction: "write"
          });
          return parseIssueComment(response);
      }
      async updateIssueComment(input) {
          const commentId = normalizePositiveId(input.commentId, "commentId");
          const response = await this.requestJson(repositoryPath(input.repository, `/issues/comments/${commentId}`), "issue comment", {
              method: "PATCH",
              body: { body: input.body },
              errorAction: "write"
          });
          return parseIssueComment(response);
      }
      async upsertPullRequestComment(input) {
          return upsertPullRequestCommentWithClient(this, input);
      }
      async requestJson(path, label, options = {}) {
          const response = await this.request(path, "application/vnd.github+json", options);
          if (!response.ok) {
              throw await githubApiError(label, response, options.errorAction);
          }
          const text = await response.text();
          try {
              return JSON.parse(text);
          }
          catch {
              throw new GitHubClientError(`Unable to parse ${label} response from GitHub API.`);
          }
      }
      async requestText(path, accept, label) {
          const response = await this.request(path, accept);
          if (!response.ok) {
              throw await githubApiError(label, response);
          }
          return response.text();
      }
      async requestBytes(path, accept, label) {
          const response = await this.request(path, accept);
          if (!response.ok) {
              throw await githubApiError(label, response);
          }
          return new Uint8Array(await response.arrayBuffer());
      }
      async request(path, accept, options = {}) {
          const method = options.method ?? "GET";
          const headers = {
              Accept: accept,
              Authorization: `Bearer ${this.token}`,
              "User-Agent": "ci-doctor-agent",
              "X-GitHub-Api-Version": this.apiVersion
          };
          const body = options.body === undefined ? undefined : JSON.stringify(options.body);
          if (body !== undefined) {
              headers["Content-Type"] = "application/json";
          }
          return this.fetchImpl(`${this.apiBaseUrl}${path}`, {
              method,
              redirect: "follow",
              headers,
              body
          });
      }
  }
  class FakeGitHubClient {
      workflowRunJobs;
      workflowRunLogs;
      workflowJobLogs;
      pullRequestDiffs;
      pullRequestDiffError;
      issueComments;
      issueCommentWriteError;
      nextIssueCommentId;
      issueCommentWrites = [];
      constructor(options = {}) {
          this.workflowRunJobs = toJobMap(options.workflowRunJobs);
          this.workflowRunLogs = toMap(options.workflowRunLogs);
          this.workflowJobLogs = toMap(options.workflowJobLogs);
          this.pullRequestDiffs = toMap(options.pullRequestDiffs);
          this.pullRequestDiffError = options.pullRequestDiffError;
          this.issueComments = toIssueCommentMap(options.issueComments);
          this.issueCommentWriteError = options.issueCommentWriteError;
          this.nextIssueCommentId = nextIssueCommentId(this.issueComments);
      }
      async listWorkflowRunJobs(input) {
          const runId = normalizePositiveId(input.runId, "runId");
          const key = githubFixtureKey(input.repository, runId);
          const jobs = this.workflowRunJobs.get(key);
          if (jobs === undefined) {
              throw new GitHubClientError(`Fake GitHub client has no workflow jobs for ${key}.`);
          }
          return jobs.map((job) => ({ ...job }));
      }
      async fetchWorkflowRunLogs(input) {
          const runId = normalizePositiveId(input.runId, "runId");
          const key = githubFixtureKey(input.repository, runId);
          const logText = this.workflowRunLogs.get(key);
          if (logText === undefined) {
              throw new GitHubClientError(`Fake GitHub client has no workflow run log for ${key}.`);
          }
          return {
              repository: input.repository,
              logText,
              source: "workflow-run",
              runId: String(runId)
          };
      }
      async fetchWorkflowJobLog(input) {
          const jobId = normalizePositiveId(input.jobId, "jobId");
          const key = githubFixtureKey(input.repository, jobId);
          const logText = this.workflowJobLogs.get(key);
          if (logText === undefined) {
              throw new GitHubClientError(`Fake GitHub client has no workflow job log for ${key}.`);
          }
          return {
              repository: input.repository,
              logText,
              source: "workflow-job",
              jobId: String(jobId)
          };
      }
      async fetchPullRequestDiff(input) {
          const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
          this.throwPullRequestDiffError();
          const key = githubFixtureKey(input.repository, pullNumber);
          const diff = this.pullRequestDiffs.get(key);
          if (diff === undefined) {
              throw new GitHubClientError(`Fake GitHub client has no pull request diff for ${key}.`);
          }
          return {
              repository: input.repository,
              pullNumber,
              diff
          };
      }
      async listIssueComments(input) {
          const issueNumber = normalizePositiveId(input.issueNumber, "issueNumber");
          const key = githubFixtureKey(input.repository, issueNumber);
          return (this.issueComments.get(key) ?? []).map(cloneIssueComment);
      }
      async createIssueComment(input) {
          this.throwIssueCommentWriteError();
          const issueNumber = normalizePositiveId(input.issueNumber, "issueNumber");
          const key = githubFixtureKey(input.repository, issueNumber);
          const comment = {
              id: this.nextIssueCommentId,
              body: input.body,
              htmlUrl: `https://github.com/${formatGitHubRepositorySlug(input.repository)}/issues/${issueNumber}#issuecomment-${this.nextIssueCommentId}`
          };
          this.nextIssueCommentId += 1;
          const comments = this.issueComments.get(key) ?? [];
          comments.push(comment);
          this.issueComments.set(key, comments);
          this.issueCommentWrites.push({ action: "created", comment: cloneIssueComment(comment), key });
          return cloneIssueComment(comment);
      }
      async updateIssueComment(input) {
          this.throwIssueCommentWriteError();
          const commentId = normalizePositiveId(input.commentId, "commentId");
          for (const [key, comments] of this.issueComments) {
              const index = comments.findIndex((comment) => comment.id === commentId);
              if (index !== -1) {
                  const existing = comments[index];
                  const updated = { ...existing, body: input.body };
                  comments[index] = updated;
                  this.issueCommentWrites.push({ action: "updated", comment: cloneIssueComment(updated), key });
                  return cloneIssueComment(updated);
              }
          }
          throw new GitHubClientError(`Fake GitHub client has no issue comment with id ${commentId}.`);
      }
      async upsertPullRequestComment(input) {
          return upsertPullRequestCommentWithClient(this, input);
      }
      throwPullRequestDiffError() {
          if (!this.pullRequestDiffError) {
              return;
          }
          if (this.pullRequestDiffError instanceof Error) {
              throw this.pullRequestDiffError;
          }
          throw new GitHubClientError(this.pullRequestDiffError);
      }
      throwIssueCommentWriteError() {
          if (!this.issueCommentWriteError) {
              return;
          }
          if (this.issueCommentWriteError instanceof Error) {
              throw this.issueCommentWriteError;
          }
          throw new GitHubClientError(this.issueCommentWriteError);
      }
  }
  function createGitHubClientFromEnv(env = process.env, options = {}) {
      const token = env.GITHUB_TOKEN;
      if (!token?.trim()) {
          throw new GitHubClientError("GITHUB_TOKEN is required for read-only GitHub ingestion.");
      }
      return new GitHubRestClient({
          token,
          ...options
      });
  }
  function parseGitHubRepositorySlug(value) {
      const parts = value.split("/");
      if (parts.length !== 2 || !parts[0]?.trim() || !parts[1]?.trim()) {
          throw new GitHubClientError('Expected repository in "owner/repo" format.');
      }
      return {
          owner: parts[0].trim(),
          repo: parts[1].trim()
      };
  }
  function formatGitHubRepositorySlug(repository) {
      return `${repository.owner}/${repository.repo}`;
  }
  function githubFixtureKey(repository, id) {
      return `${formatGitHubRepositorySlug(repository)}#${String(id)}`;
  }
  async function upsertPullRequestCommentWithClient(client, input) {
      const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
      const marker = input.marker.trim();
      if (!marker) {
          throw new GitHubClientError("A non-empty pull request comment marker is required.");
      }
      const existing = (await client.listIssueComments({ repository: input.repository, issueNumber: pullNumber })).find((comment) => isOwnedPullRequestCommentBody(comment.body, marker));
      if (existing) {
          const updated = await client.updateIssueComment({
              repository: input.repository,
              commentId: existing.id,
              body: input.body
          });
          return {
              action: "updated",
              repository: input.repository,
              pullNumber,
              commentId: updated.id,
              htmlUrl: updated.htmlUrl,
              body: updated.body,
              marker
          };
      }
      const created = await client.createIssueComment({
          repository: input.repository,
          issueNumber: pullNumber,
          body: input.body
      });
      return {
          action: "created",
          repository: input.repository,
          pullNumber,
          commentId: created.id,
          htmlUrl: created.htmlUrl,
          body: created.body,
          marker
      };
  }
  function isOwnedPullRequestCommentBody(body, marker) {
      return body.trimStart().startsWith(marker);
  }
  function extractWorkflowLogArchiveText(bytes) {
      const buffer = Buffer.from(bytes);
      if (!isZipArchive(buffer)) {
          return buffer.toString("utf8");
      }
      const entries = readZipTextEntries(buffer);
      if (entries.length === 0) {
          throw new GitHubClientError("Workflow log archive did not contain readable text entries.");
      }
      return entries.map((entry) => `===== ${entry.name} =====\n${entry.text.trimEnd()}`).join("\n\n");
  }
  const failedWorkflowJobConclusions = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure"]);
  function isFailedWorkflowJob(job) {
      return Boolean(job.conclusion && failedWorkflowJobConclusions.has(job.conclusion));
  }
  function repositoryPath(repository, suffix) {
      return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}${suffix}`;
  }
  function normalizePositiveId(value, label) {
      const numberValue = typeof value === "number" ? value : Number(value);
      if (!Number.isInteger(numberValue) || numberValue <= 0) {
          throw new GitHubClientError(`${label} must be a positive integer.`);
      }
      return numberValue;
  }
  async function githubApiError(label, response, action = "fetch") {
      const statusText = response.statusText ? ` ${response.statusText}` : "";
      const details = await readGitHubErrorDetails(response);
      const detailText = details ? ` Response: ${details}.` : "";
      const guidance = action === "write"
          ? "Check repository, selected ids, and pull request comment write permissions."
          : "Check repository, selected ids, and read permissions.";
      return new GitHubClientError(`Unable to ${action} ${label} from GitHub API: ${response.status}${statusText}.${detailText} ${guidance}`);
  }
  async function defaultFetch(url, init) {
      if (!globalThis.fetch) {
          throw new GitHubClientError("The GitHub REST client requires Node.js fetch support.");
      }
      return globalThis.fetch(url, init);
  }
  function toMap(input) {
      if (!input) {
          return new Map();
      }
      return input instanceof Map ? new Map(input) : new Map(Object.entries(input));
  }
  function toJobMap(input) {
      if (!input) {
          return new Map();
      }
      const entries = input instanceof Map ? input.entries() : Object.entries(input);
      return new Map(Array.from(entries, ([key, jobs]) => [key, jobs.map((job) => ({ ...job }))]));
  }
  function toIssueCommentMap(input) {
      if (!input) {
          return new Map();
      }
      const entries = input instanceof Map ? input.entries() : Object.entries(input);
      return new Map(Array.from(entries, ([key, comments]) => [key, comments.map(cloneIssueComment)]));
  }
  function cloneIssueComment(comment) {
      return { ...comment };
  }
  function nextIssueCommentId(commentsByIssue) {
      let maxId = 0;
      for (const comments of commentsByIssue.values()) {
          for (const comment of comments) {
              maxId = Math.max(maxId, comment.id);
          }
      }
      return maxId + 1;
  }
  function parseWorkflowJobsResponse(value) {
      if (!isObject(value) || !Array.isArray(value.jobs)) {
          throw new GitHubClientError("GitHub workflow jobs response did not include a jobs array.");
      }
      const totalCount = typeof value.total_count === "number" ? value.total_count : value.jobs.length;
      return {
          totalCount,
          jobs: value.jobs.map(parseWorkflowJob)
      };
  }
  function parseWorkflowJob(value) {
      if (!isObject(value)) {
          throw new GitHubClientError("GitHub workflow job response included an invalid job entry.");
      }
      if (typeof value.id !== "number" || typeof value.run_id !== "number" || typeof value.name !== "string") {
          throw new GitHubClientError("GitHub workflow job response was missing id, run_id, or name.");
      }
      return {
          id: value.id,
          runId: value.run_id,
          name: value.name,
          status: typeof value.status === "string" ? value.status : "unknown",
          conclusion: typeof value.conclusion === "string" ? value.conclusion : undefined,
          htmlUrl: typeof value.html_url === "string" ? value.html_url : undefined,
          workflowName: typeof value.workflow_name === "string" ? value.workflow_name : undefined,
          startedAt: typeof value.started_at === "string" ? value.started_at : undefined,
          completedAt: typeof value.completed_at === "string" ? value.completed_at : undefined
      };
  }
  function parseIssueCommentsResponse(value) {
      if (!Array.isArray(value)) {
          throw new GitHubClientError("GitHub issue comments response did not include a comments array.");
      }
      return value.map(parseIssueComment);
  }
  function parseIssueComment(value) {
      if (!isObject(value) || typeof value.id !== "number") {
          throw new GitHubClientError("GitHub issue comment response was missing id.");
      }
      return {
          id: value.id,
          body: typeof value.body === "string" ? value.body : "",
          htmlUrl: typeof value.html_url === "string" ? value.html_url : undefined,
          userLogin: isObject(value.user) && typeof value.user.login === "string" ? value.user.login : undefined
      };
  }
  function isObject(value) {
      return typeof value === "object" && value !== null;
  }
  async function readGitHubErrorDetails(response) {
      try {
          const text = (await response.text()).trim();
          if (!text) {
              return undefined;
          }
          try {
              const parsed = JSON.parse(text);
              if (isObject(parsed) && typeof parsed.message === "string") {
                  return truncateGitHubErrorDetail(parsed.message);
              }
          }
          catch {
              // Fall back to the plain response body below.
          }
          return truncateGitHubErrorDetail(text);
      }
      catch {
          return undefined;
      }
  }
  function truncateGitHubErrorDetail(value) {
      const normalized = value.replace(/\s+/g, " ").trim();
      if (normalized.length <= 180) {
          return normalized;
      }
      return `${normalized.slice(0, 177)}...`;
  }
  function isZipArchive(buffer) {
      return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
  }
  function readZipTextEntries(buffer) {
      const centralDirectory = findCentralDirectory(buffer);
      const entries = [];
      let offset = centralDirectory.offset;
      for (let index = 0; index < centralDirectory.entryCount; index += 1) {
          ensureBounds(buffer, offset, 46, "central directory header");
          if (buffer.readUInt32LE(offset) !== 0x02014b50) {
              throw new GitHubClientError("Workflow log archive has an invalid central directory.");
          }
          const compressionMethod = buffer.readUInt16LE(offset + 10);
          const compressedSize = buffer.readUInt32LE(offset + 20);
          const fileNameLength = buffer.readUInt16LE(offset + 28);
          const extraLength = buffer.readUInt16LE(offset + 30);
          const commentLength = buffer.readUInt16LE(offset + 32);
          const localHeaderOffset = buffer.readUInt32LE(offset + 42);
          const nameStart = offset + 46;
          const nameEnd = nameStart + fileNameLength;
          ensureBounds(buffer, nameStart, fileNameLength, "central directory file name");
          const name = buffer.subarray(nameStart, nameEnd).toString("utf8");
          if (!name.endsWith("/")) {
              const text = readZipEntryText(buffer, name, localHeaderOffset, compressedSize, compressionMethod);
              if (text && !text.includes("\u0000")) {
                  entries.push({ name, text });
              }
          }
          offset = nameEnd + extraLength + commentLength;
      }
      return entries.sort((left, right) => left.name.localeCompare(right.name));
  }
  function findCentralDirectory(buffer) {
      const minimumOffset = Math.max(0, buffer.length - 65_557);
      for (let offset = buffer.length - 22; offset >= minimumOffset; offset -= 1) {
          if (buffer.readUInt32LE(offset) !== 0x06054b50) {
              continue;
          }
          const entryCount = buffer.readUInt16LE(offset + 10);
          const centralDirectoryOffset = buffer.readUInt32LE(offset + 16);
          return {
              offset: centralDirectoryOffset,
              entryCount
          };
      }
      throw new GitHubClientError("Workflow log archive is missing a ZIP central directory.");
  }
  function readZipEntryText(buffer, name, localHeaderOffset, compressedSize, compressionMethod) {
      ensureBounds(buffer, localHeaderOffset, 30, `local file header for ${name}`);
      if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
          throw new GitHubClientError(`Workflow log archive has an invalid local file header for ${name}.`);
      }
      const fileNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
      const extraLength = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + fileNameLength + extraLength;
      ensureBounds(buffer, dataStart, compressedSize, `compressed data for ${name}`);
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) {
          return compressed.toString("utf8");
      }
      if (compressionMethod === 8) {
          return inflateRawSync(compressed).toString("utf8");
      }
      throw new GitHubClientError(`Workflow log archive entry ${name} uses unsupported ZIP compression method ${compressionMethod}.`);
  }
  function ensureBounds(buffer, offset, length, label) {
      if (offset < 0 || length < 0 || offset + length > buffer.length) {
          throw new GitHubClientError(`Workflow log archive has invalid ${label}.`);
      }
  }
  exports.GitHubClientError = GitHubClientError;
  exports.DryRunPullRequestCommentClient = DryRunPullRequestCommentClient;
  exports.FakePullRequestCommentClient = FakePullRequestCommentClient;
  exports.GitHubRestClient = GitHubRestClient;
  exports.FakeGitHubClient = FakeGitHubClient;
  exports.createPullRequestCommentClient = createPullRequestCommentClient;
  exports.createGitHubClientFromEnv = createGitHubClientFromEnv;
  exports.parseGitHubRepositorySlug = parseGitHubRepositorySlug;
  exports.formatGitHubRepositorySlug = formatGitHubRepositorySlug;
  exports.githubFixtureKey = githubFixtureKey;
  exports.upsertPullRequestCommentWithClient = upsertPullRequestCommentWithClient;
  exports.extractWorkflowLogArchiveText = extractWorkflowLogArchiveText;
  exports.isFailedWorkflowJob = isFailedWorkflowJob;
});

__modules.set("packages/reporter/dist/index.js", (exports) => {
  const __reexport0 = __require("packages/reporter/dist/markdown.js");
  exports.renderMarkdown = __reexport0.renderMarkdown;
  exports.renderMarkdownReport = __reexport0.renderMarkdownReport;
  const __reexport1 = __require("packages/reporter/dist/pr-comment.js");
  exports.DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS = __reexport1.DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS;
  exports.PULL_REQUEST_COMMENT_MARKER = __reexport1.PULL_REQUEST_COMMENT_MARKER;
  exports.renderPullRequestComment = __reexport1.renderPullRequestComment;
  exports.renderPullRequestCommentBody = __reexport1.renderPullRequestCommentBody;
});

__modules.set("packages/reporter/dist/markdown.js", (exports) => {
  const { redactSecrets } = __require("packages/log-parser/dist/index.js");
  function renderMarkdownReport(report, options = {}) {
      const maxEvidenceChars = options.maxEvidenceChars ?? 900;
      const repositoryContext = renderRepositoryContext(options.context, maxEvidenceChars);
      const evidence = report.evidence
          .map((item, index) => {
          const location = [item.file, item.line ? `line ${item.line}` : undefined].filter(Boolean).join(": ");
          const heading = location ? `${index + 1}. **${item.title}** (${location})` : `${index + 1}. **${item.title}**`;
          const testName = item.testName ? `\n   Test: ${item.testName}` : "";
          const excerpt = item.excerpt
              ? `\n\n   Excerpt:\n\n\`\`\`text\n${truncateExcerpt(item.excerpt, maxEvidenceChars)}\n\`\`\``
              : "";
          return `${heading}\n   Message: ${item.message}${testName}\n   Confidence: ${Math.round(item.confidence * 100)}%${excerpt}`;
      })
          .join("\n\n");
      const markdown = `# CI Doctor Report

  ## Summary
  - Failure Kind: ${formatEnum(report.failureKind)}
  - Confidence: ${Math.round(report.confidence * 100)}%
  ${renderContextSummary(options.context)}

  ## Root Cause
  ${report.rootCause}

  ## Evidence
  ${evidence || "No structured evidence was available."}
  ${repositoryContext}

  ## Suggested Fix
  ${report.suggestedFix}

  ## Auto-fix Eligibility
  ${formatEnum(report.autoFixEligibility)}

  ## Risk
  ${formatEnum(report.riskLevel)}
  `;
      return redactSecrets(markdown).text;
  }
  exports.renderMarkdown = renderMarkdownReport;
  function renderRepositoryContext(context, maxExcerptChars) {
      const repositoryContext = context?.repositoryContext;
      if (!repositoryContext || repositoryContext.files.length === 0) {
          return "";
      }
      const files = repositoryContext.files.map(renderRepositoryFileContext(maxExcerptChars)).join("\n\n");
      return `\n## Repository Context\n${files}\n`;
  }
  function renderRepositoryFileContext(maxExcerptChars) {
      return (file, index) => {
          const location = file.startLine && file.endLine ? ` (lines ${file.startLine}-${file.endLine})` : "";
          const heading = `${index + 1}. **${file.path}**${location}`;
          if (file.status !== "included") {
              return `${heading}\n   Status: ${formatEnum(file.status)}\n   Reason: ${file.reason ?? "Not available"}`;
          }
          const truncated = file.truncated ? "\n   Truncated: Yes" : "";
          const excerpt = file.excerpt
              ? `\n\n\`\`\`text\n${truncateExcerpt(file.excerpt, maxExcerptChars)}\n\`\`\``
              : "";
          return `${heading}\n   Status: Included${truncated}${excerpt}`;
      };
  }
  function formatEnum(value) {
      return value
          .split("_")
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(" ");
  }
  function renderContextSummary(context) {
      if (!context) {
          return "- Changed Files: Not provided\n- Redactions Applied: Not available";
      }
      const changedFiles = context.pr?.changedFiles ?? [];
      const changedFileSummary = changedFiles.length > 0 ? changedFiles.slice(0, 6).join(", ") : "None detected";
      const extraCount = changedFiles.length > 6 ? `, +${changedFiles.length - 6} more` : "";
      const jobSummary = renderWorkflowJobs(context.workflowJobs);
      const metadata = [
          `- Source: ${formatSource(context.source)}`,
          context.repo ? `- Repository: ${context.repo}` : undefined,
          context.runId ? `- Workflow Run: ${context.runId}` : undefined,
          context.pr?.number ? `- Pull Request: #${context.pr.number}` : undefined,
          jobSummary ? `- Jobs: ${jobSummary}` : undefined,
          context.pr?.diffUnavailableReason
              ? `- Pull Request Diff: Unavailable (${context.pr.diffUnavailableReason})`
              : undefined
      ].filter(Boolean);
      return `${metadata.join("\n")}${metadata.length > 0 ? "\n" : ""}- Changed Files: ${changedFileSummary}${extraCount}
  - Redactions Applied: ${context.redactionCount}`;
  }
  function formatSource(source) {
      if (source === "github-actions") {
          return "GitHub Actions";
      }
      if (source === "local-fixture") {
          return "Local Fixture";
      }
      return "Local File";
  }
  function renderWorkflowJobs(jobs) {
      if (!jobs || jobs.length === 0) {
          return undefined;
      }
      const summary = jobs.slice(0, 4).map(formatWorkflowJob).join(", ");
      const extraCount = jobs.length > 4 ? `, +${jobs.length - 4} more` : "";
      return `${summary}${extraCount}`;
  }
  function formatWorkflowJob(job) {
      const label = job.workflowName && job.name ? `${job.workflowName} / ${job.name}` : job.name ?? `job ${job.id}`;
      const state = job.conclusion ?? job.status;
      return state ? `${label} (#${job.id}, ${state})` : `${label} (#${job.id})`;
  }
  function truncateExcerpt(excerpt, maxChars) {
      const normalized = excerpt.trim();
      if (normalized.length <= maxChars) {
          return normalized;
      }
      const headLength = Math.max(120, Math.floor(maxChars * 0.65));
      const tailLength = Math.max(80, maxChars - headLength - 80);
      const omitted = normalized.length - headLength - tailLength;
      const head = normalized.slice(0, headLength).trimEnd();
      const tail = normalized.slice(normalized.length - tailLength).trimStart();
      return `${head}\n...[truncated ${omitted} chars]...\n${tail}`;
  }
  exports.renderMarkdownReport = renderMarkdownReport;
});

__modules.set("packages/reporter/dist/pr-comment.js", (exports) => {
  const { redactSecrets } = __require("packages/log-parser/dist/index.js");
  const { renderMarkdownReport } = __require("packages/reporter/dist/markdown.js");
  const PULL_REQUEST_COMMENT_MARKER = "<!-- ci-doctor-agent:diagnosis-report -->";
  const DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS = 60_000;
  function renderPullRequestComment(report, options = {}) {
      const markdown = renderMarkdownReport(report, options);
      return renderPullRequestCommentBody(markdown, options);
  }
  function renderPullRequestCommentBody(markdownReport, options = {}) {
      const redactedMarkdown = redactSecrets(markdownReport.trimEnd()).text;
      const footer = renderFooter();
      const body = `${PULL_REQUEST_COMMENT_MARKER}

  ${redactedMarkdown}

  ---
  ${footer}`;
      return redactSecrets(limitCommentBody(body, options.maxBodyChars ?? DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS, footer, options)).text;
  }
  function renderFooter() {
      return "CI Doctor prepared this diagnosis for human review. It did not modify the repository, rerun workflows, push commits, create branches, create pull requests, or weaken CI.";
  }
  function limitCommentBody(body, maxBodyChars, footer, options) {
      if (body.length <= maxBodyChars) {
          return body;
      }
      const prefix = `${PULL_REQUEST_COMMENT_MARKER}\n\n`;
      const location = options.fullReportLocation ?? "the GitHub Actions Step Summary or configured output-file";
      const truncationNotice = `> Comment truncated to stay within GitHub's comment size limit. See ${location} for the full report.`;
      const suffix = `\n\n${truncationNotice}\n\n---\n${footer}`;
      const reportBudget = maxBodyChars - prefix.length - suffix.length;
      if (reportBudget <= 0) {
          return `${prefix}${suffix}`.slice(0, maxBodyChars);
      }
      return `${prefix}${body.slice(prefix.length, prefix.length + reportBudget).trimEnd()}${suffix}`;
  }
  exports.renderPullRequestComment = renderPullRequestComment;
  exports.renderPullRequestCommentBody = renderPullRequestCommentBody;
  exports.PULL_REQUEST_COMMENT_MARKER = PULL_REQUEST_COMMENT_MARKER;
  exports.DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS = DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS;
});

__require("apps/action/dist-tsc/index.js");
//# sourceMappingURL=index.js.map
