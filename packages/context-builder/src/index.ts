import type { FailureContextPack, PullRequestContext, WorkflowJobContext } from "@ci-doctor/core";
import { parseLog, redactSecrets } from "@ci-doctor/log-parser";

export interface BuildFailureContextInput {
  rawLog: string;
  diff?: string;
  repo?: string;
  runId?: string;
  prNumber?: number;
  prTitle?: string;
  baseRef?: string;
  headRef?: string;
  workflowJobs?: WorkflowJobContext[];
  source?: FailureContextPack["source"];
  maxLogChars?: number;
  maxDiffChars?: number;
}

export const defaultContextBudgets = {
  maxLogChars: 20_000,
  maxDiffChars: 12_000
} as const;

export function buildFailureContextPack(input: BuildFailureContextInput): FailureContextPack {
  const maxLogChars = input.maxLogChars ?? defaultContextBudgets.maxLogChars;
  const maxDiffChars = input.maxDiffChars ?? defaultContextBudgets.maxDiffChars;
  const redactedLog = redactSecrets(input.rawLog);
  const redactedDiff = input.diff ? redactSecrets(input.diff) : undefined;
  const compactLogExcerpt = truncateMiddle(redactedLog.text, maxLogChars);
  const compactDiffExcerpt = redactedDiff ? truncateMiddle(redactedDiff.text, maxDiffChars) : undefined;
  const changedFiles = input.diff ? parseChangedFiles(input.diff) : [];
  const pr = buildPullRequestContext(input, changedFiles, compactDiffExcerpt);

  return {
    source: input.source ?? "local-file",
    repo: input.repo,
    runId: input.runId,
    workflowJobs: input.workflowJobs?.map(copyWorkflowJobContext),
    pr,
    signals: parseLog(compactLogExcerpt),
    compactLogExcerpt,
    redactionCount: redactedLog.redactionCount + (redactedDiff?.redactionCount ?? 0),
    tokenBudget: {
      maxLogChars,
      maxDiffChars
    }
  };
}

function copyWorkflowJobContext(job: WorkflowJobContext): WorkflowJobContext {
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

export function parseChangedFiles(diff: string): string[] {
  const files = new Set<string>();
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

export function truncateMiddle(text: string, maxChars: number): string {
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

function buildPullRequestContext(
  input: BuildFailureContextInput,
  changedFiles: string[],
  diffExcerpt: string | undefined
): PullRequestContext | undefined {
  if (!input.diff && input.prNumber === undefined && changedFiles.length === 0) {
    return undefined;
  }

  return {
    number: input.prNumber,
    title: input.prTitle,
    baseRef: input.baseRef,
    headRef: input.headRef,
    changedFiles,
    diffExcerpt
  };
}
