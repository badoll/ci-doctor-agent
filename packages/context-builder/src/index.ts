import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type {
  FailureContextPack,
  PullRequestContext,
  RepositoryContext,
  RepositoryContextBudget,
  RepositoryFileContext,
  WorkflowJobContext
} from "@ci-doctor/core";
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
  prDiffUnavailableReason?: string;
  workflowJobs?: WorkflowJobContext[];
  repositoryContext?: RepositoryContext;
  source?: FailureContextPack["source"];
  maxLogChars?: number;
  maxDiffChars?: number;
}

export interface BuildRepositoryContextInput {
  repoRoot: string;
  diff: string;
  maxFiles?: number;
  maxFileChars?: number;
  maxTotalChars?: number;
  contextLines?: number;
}

export const defaultContextBudgets = {
  maxLogChars: 20_000,
  maxDiffChars: 12_000
} as const;

export const defaultRepositoryContextBudgets = {
  maxFiles: 8,
  maxFileChars: 4_000,
  maxTotalChars: 16_000,
  contextLines: 20
} as const satisfies RepositoryContextBudget;

export function buildFailureContextPack(input: BuildFailureContextInput): FailureContextPack {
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
    redactionCount:
      redactedLog.redactionCount +
      (redactedDiff?.redactionCount ?? 0) +
      (redactedDiffUnavailableReason?.redactionCount ?? 0) +
      (repositoryContext?.redactionCount ?? 0),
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

export interface ChangedFileLineRange {
  startLine: number;
  endLine: number;
}

export async function buildRepositoryContext(input: BuildRepositoryContextInput): Promise<RepositoryContext> {
  const tokenBudget = normalizeRepositoryContextBudget(input);
  const repoRoot = resolve(input.repoRoot);
  const changedFiles = parseChangedFiles(input.diff).slice(0, tokenBudget.maxFiles);
  const rangesByFile = parseChangedFileLineRanges(input.diff);
  const files: RepositoryFileContext[] = [];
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

    let fileText: string;
    try {
      fileText = await readFile(resolvedFile, "utf8");
    } catch (error) {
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

export function parseChangedFileLineRanges(diff: string): Map<string, ChangedFileLineRange[]> {
  const ranges = new Map<string, ChangedFileLineRange[]>();
  let currentFile: string | undefined;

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

function normalizeRepositoryContextBudget(input: BuildRepositoryContextInput): RepositoryContextBudget {
  return {
    maxFiles: positiveIntegerOrDefault(input.maxFiles, defaultRepositoryContextBudgets.maxFiles),
    maxFileChars: positiveIntegerOrDefault(input.maxFileChars, defaultRepositoryContextBudgets.maxFileChars),
    maxTotalChars: positiveIntegerOrDefault(input.maxTotalChars, defaultRepositoryContextBudgets.maxTotalChars),
    contextLines: positiveIntegerOrDefault(input.contextLines, defaultRepositoryContextBudgets.contextLines)
  };
}

function positiveIntegerOrDefault(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}

function skipReasonForRepositoryPath(filePath: string): string | undefined {
  const segments = filePath.split(/[\\/]+/).filter(Boolean);
  const skippedDirectories = new Set([".git", "node_modules", ".pnpm", "dist", "build", "coverage"]);
  const skippedSegment = segments.find((segment) => skippedDirectories.has(segment));
  return skippedSegment ? `skipped ${skippedSegment} path` : undefined;
}

function resolveRepositoryFile(repoRoot: string, filePath: string): string | undefined {
  const resolvedFile = resolve(repoRoot, filePath);
  if (resolvedFile === repoRoot || resolvedFile.startsWith(`${repoRoot}${sep}`)) {
    return resolvedFile;
  }
  return undefined;
}

function skippedRepositoryFile(path: string, reason: string): RepositoryFileContext {
  return {
    path,
    status: "skipped",
    truncated: false,
    reason
  };
}

function buildSourceExcerpt(
  fileText: string,
  ranges: ChangedFileLineRange[],
  contextLines: number
): { excerpt: string; startLine?: number; endLine?: number; truncated: boolean } {
  const lines = fileText.replace(/\r\n/g, "\n").split("\n");
  if (lines.length === 0) {
    return { excerpt: "", truncated: false };
  }

  const windows = mergeLineRanges(
    (ranges.length > 0 ? ranges : [{ startLine: 1, endLine: Math.min(lines.length, contextLines * 2 + 1) }]).map(
      (range) => ({
        startLine: Math.max(1, range.startLine - contextLines),
        endLine: Math.min(lines.length, range.endLine + contextLines)
      })
    )
  );
  const width = String(lines.length).length;
  const excerptLines: string[] = [];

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

function mergeLineRanges(ranges: ChangedFileLineRange[]): ChangedFileLineRange[] {
  const sortedRanges = [...ranges].sort((left, right) => left.startLine - right.startLine || left.endLine - right.endLine);
  const merged: ChangedFileLineRange[] = [];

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

function copyAndRedactRepositoryContext(context: RepositoryContext): {
  context: RepositoryContext;
  redactionCount: number;
} {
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

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function buildPullRequestContext(
  input: BuildFailureContextInput,
  changedFiles: string[],
  diffExcerpt: string | undefined,
  diffUnavailableReason: string | undefined
): PullRequestContext | undefined {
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
