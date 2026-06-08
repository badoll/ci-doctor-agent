#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createDiagnosisProvider } from "@ci-doctor/agent-core";
import { buildFailureContextPack, buildRepositoryContext } from "@ci-doctor/context-builder";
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
import type { FailureContextPack, WorkflowJobContext } from "@ci-doctor/core";
import { renderMarkdownReport } from "@ci-doctor/reporter";
import { Command } from "commander";

type AnalyzeOptions = {
  logs: string;
  diff?: string;
  repoRoot?: string;
  sourceContextLines?: string;
  sourceContextMaxFiles?: string;
  sourceContextMaxFileChars?: string;
  sourceContextMaxTotalChars?: string;
  provider?: string;
  format?: "markdown" | "json";
  json?: boolean;
};

type AnalyzeGitHubOptions = {
  repo: string;
  runId?: string;
  jobId?: string;
  jobName?: string[];
  allJobs?: boolean;
  pr: string;
  repoRoot?: string;
  sourceContextLines?: string;
  sourceContextMaxFiles?: string;
  sourceContextMaxFileChars?: string;
  sourceContextMaxTotalChars?: string;
  provider?: string;
  format?: "markdown" | "json";
  json?: boolean;
};

type RepositoryContextOptions = {
  repoRoot?: string;
  sourceContextLines?: string;
  sourceContextMaxFiles?: string;
  sourceContextMaxFileChars?: string;
  sourceContextMaxTotalChars?: string;
};

type OutputFormat = "markdown" | "json";

type SelectedGitHubLogResult = GitHubLogResult & {
  workflowJobs: WorkflowJobContext[];
};

export function buildCliProgram(): Command {
  const program = new Command();

  program
    .name("ci-doctor")
    .description("Diagnose failed CI logs from local files or read-only GitHub ingestion.")
    .version("0.1.0")
    .showHelpAfterError("(add --help for usage)")
    .showSuggestionAfterError();

  program
    .command("analyze")
    .description("Diagnose a local CI log and optional unified diff.")
    .requiredOption("--logs <path>", "path to a local CI log file")
    .option("--diff <path>", "path to a local unified diff file")
    .option("--repo-root <path>", "local repository root for read-only source context")
    .option("--source-context-lines <count>", "nearby source lines to include around changed hunks")
    .option("--source-context-max-files <count>", "maximum changed files to read for source context")
    .option("--source-context-max-file-chars <count>", "maximum source context characters per file")
    .option("--source-context-max-total-chars <count>", "maximum source context characters across files")
    .option("--provider <name>", "diagnosis provider to use; only mock is available", "mock")
    .option("--format <format>", "output format: markdown or json", "markdown")
    .option("--json", "print JSON output instead of markdown")
    .action(async (options: AnalyzeOptions) => {
      await runAnalyze(options);
    });

  program
    .command("analyze-github")
    .description("Read GitHub Actions logs and a pull request diff, then print a diagnosis report without posting.")
    .requiredOption("--repo <owner/repo>", "GitHub repository slug")
    .option("--run-id <id>", "GitHub Actions workflow run id")
    .option("--job-id <id>", "GitHub Actions workflow job id")
    .option("--job-name <name>", "workflow job name to include from a run; repeatable", collectValues)
    .option("--all-jobs", "include all workflow jobs from a run instead of only failed jobs")
    .requiredOption("--pr <number>", "pull request number")
    .option("--repo-root <path>", "local checkout root for read-only source context")
    .option("--source-context-lines <count>", "nearby source lines to include around changed hunks")
    .option("--source-context-max-files <count>", "maximum changed files to read for source context")
    .option("--source-context-max-file-chars <count>", "maximum source context characters per file")
    .option("--source-context-max-total-chars <count>", "maximum source context characters across files")
    .option("--provider <name>", "diagnosis provider to use; only mock is available", "mock")
    .option("--format <format>", "output format: markdown or json", "markdown")
    .option("--json", "print JSON output instead of markdown")
    .action(async (options: AnalyzeGitHubOptions) => {
      await runAnalyzeGithub(options);
    });

  return program;
}

export async function runCli(argv = process.argv): Promise<void> {
  await buildCliProgram().parseAsync(argv);
}

export async function runAnalyze(options: AnalyzeOptions): Promise<void> {
  const format = resolveOutputFormat(options);
  const rawLog = await readLocalFile(options.logs, "log");
  const diff = options.diff ? await readLocalFile(options.diff, "diff") : undefined;
  const repositoryContext = await buildOptionalRepositoryContext(diff, options);
  const context = buildFailureContextPack({
    rawLog,
    diff,
    repositoryContext,
    source: "local-file"
  });

  await printDiagnosis(context, format, options.provider);
}

export async function runAnalyzeGithub(
  options: AnalyzeGitHubOptions,
  client?: GitHubClient
): Promise<void> {
  const format = resolveOutputFormat(options);
  const repository = parseGitHubRepositorySlug(options.repo);
  const pullNumber = parsePositiveInteger(options.pr, "pr");
  const hasRunId = Boolean(options.runId);
  const hasJobId = Boolean(options.jobId);
  const runId = hasRunId ? parsePositiveInteger(options.runId as string, "run-id") : undefined;
  const jobId = hasJobId ? parsePositiveInteger(options.jobId as string, "job-id") : undefined;
  const jobNames = normalizeJobNames(options.jobName);

  if (hasRunId === hasJobId) {
    throw new Error("Provide exactly one of --run-id or --job-id.");
  }
  if (hasJobId && (options.allJobs || jobNames.length > 0)) {
    throw new Error("--all-jobs and --job-name can only be used with --run-id.");
  }
  if (options.allJobs && jobNames.length > 0) {
    throw new Error("Use either --all-jobs or --job-name, not both.");
  }

  const githubClient = client ?? createGitHubClientFromEnv();
  const [logResult, diffResult] = await Promise.all([
    hasRunId
      ? fetchSelectedWorkflowRunJobLogs(githubClient, repository, runId as number, {
          allJobs: Boolean(options.allJobs),
          jobNames
        })
      : fetchSingleWorkflowJobLog(githubClient, repository, jobId as number),
    githubClient.fetchPullRequestDiff({ repository, pullNumber })
  ]);

  const context = buildFailureContextPack({
    rawLog: logResult.logText,
    diff: diffResult.diff,
    repo: formatGitHubRepositorySlug(repository),
    runId: logResult.runId,
    workflowJobs: logResult.workflowJobs,
    repositoryContext: await buildOptionalRepositoryContext(diffResult.diff, options),
    prNumber: diffResult.pullNumber,
    source: "github-actions"
  });

  await printDiagnosis(context, format, options.provider);
}

type WorkflowRunJobSelection = {
  allJobs: boolean;
  jobNames: string[];
};

async function fetchSelectedWorkflowRunJobLogs(
  client: GitHubClient,
  repository: GitHubRepositoryRef,
  runId: number,
  selection: WorkflowRunJobSelection
): Promise<SelectedGitHubLogResult> {
  const jobs = await client.listWorkflowRunJobs({ repository, runId });
  const selectedJobs = selectWorkflowJobs(jobs, selection, runId);
  const logs = await Promise.all(
    selectedJobs.map((job) => client.fetchWorkflowJobLog({ repository, jobId: job.id }))
  );

  return {
    repository,
    logText: combineWorkflowJobLogs(selectedJobs, logs),
    source: "workflow-run",
    runId: String(runId),
    workflowJobs: selectedJobs.map(toWorkflowJobContext)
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

function selectWorkflowJobs(
  jobs: GitHubWorkflowJob[],
  selection: WorkflowRunJobSelection,
  runId: number
): GitHubWorkflowJob[] {
  if (selection.jobNames.length > 0) {
    const requested = new Set(selection.jobNames);
    const selected = jobs.filter((job) => requested.has(job.name));
    const found = new Set(selected.map((job) => job.name));
    const missing = selection.jobNames.filter((name) => !found.has(name));
    if (missing.length > 0) {
      throw new Error(`Workflow run ${runId} did not include job name(s): ${missing.join(", ")}.`);
    }
    return selected;
  }

  if (selection.allJobs) {
    return jobs;
  }

  const failedJobs = jobs.filter(isFailedWorkflowJob);
  if (failedJobs.length === 0) {
    throw new Error(`No failed workflow jobs found for run ${runId}. Use --all-jobs or --job-name to choose logs explicitly.`);
  }
  return failedJobs;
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

async function printDiagnosis(context: FailureContextPack, format: OutputFormat, providerName?: string): Promise<void> {
  const report = await createDiagnosisProvider({ provider: providerName }).diagnose(context);

  if (format === "json") {
    process.stdout.write(`${JSON.stringify({ context, report }, null, 2)}\n`);
    return;
  }

  process.stdout.write(renderMarkdownReport(report, { context }));
}

async function buildOptionalRepositoryContext(
  diff: string | undefined,
  options: RepositoryContextOptions
): Promise<FailureContextPack["repositoryContext"] | undefined> {
  if (!diff || !options.repoRoot) {
    return undefined;
  }

  return buildRepositoryContext({
    repoRoot: options.repoRoot,
    diff,
    contextLines: parseOptionalPositiveInteger(options.sourceContextLines, "source-context-lines"),
    maxFiles: parseOptionalPositiveInteger(options.sourceContextMaxFiles, "source-context-max-files"),
    maxFileChars: parseOptionalPositiveInteger(options.sourceContextMaxFileChars, "source-context-max-file-chars"),
    maxTotalChars: parseOptionalPositiveInteger(options.sourceContextMaxTotalChars, "source-context-max-total-chars")
  });
}

async function readLocalFile(path: string, label: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read ${label} file at ${path}: ${message}`);
  }
}

function resolveOutputFormat(options: { format?: string; json?: boolean }): OutputFormat {
  const format = options.json ? "json" : options.format ?? "markdown";
  if (format !== "markdown" && format !== "json") {
    throw new Error(`Unsupported format "${format}". Use "markdown" or "json".`);
  }
  return format;
}

function parsePositiveInteger(value: string, label: string): number {
  const numberValue = Number(value);
  if (!Number.isInteger(numberValue) || numberValue <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return numberValue;
}

function parseOptionalPositiveInteger(value: string | undefined, label: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  return parsePositiveInteger(value, label);
}

function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function normalizeJobNames(jobName: string[] | undefined): string[] {
  return (jobName ?? []).map((value) => value.trim()).filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
