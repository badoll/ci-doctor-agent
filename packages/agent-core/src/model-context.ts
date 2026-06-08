import type { FailureContextPack, RepositoryFileContext, WorkflowJobContext } from "@ci-doctor/core";

export interface ModelReadyContextOptions {
  maxSignalExcerptChars?: number;
  maxLogChars?: number;
  maxDiffChars?: number;
  maxRepositoryExcerptChars?: number;
}

const defaultModelReadyContextOptions = {
  maxSignalExcerptChars: 1_200,
  maxLogChars: 8_000,
  maxDiffChars: 6_000,
  maxRepositoryExcerptChars: 2_000
} as const;

export function renderModelReadyContext(
  context: FailureContextPack,
  options: ModelReadyContextOptions = {}
): string {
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

function renderMetadata(context: FailureContextPack): string {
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

function renderSignals(context: FailureContextPack, maxExcerptChars: number): string {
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

function renderCompactLog(context: FailureContextPack, maxChars: number): string {
  if (!context.compactLogExcerpt.trim()) {
    return "";
  }
  return `## Compact Log Excerpt\n${truncate(context.compactLogExcerpt, maxChars)}`;
}

function renderPullRequest(context: FailureContextPack, maxDiffChars: number): string {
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

function renderRepositoryContext(context: FailureContextPack, maxExcerptChars: number): string {
  const repositoryContext = context.repositoryContext;
  if (!repositoryContext || repositoryContext.files.length === 0) {
    return "";
  }

  const files = repositoryContext.files.map((file, index) => renderRepositoryFile(file, index, maxExcerptChars)).join("\n\n");
  return `## Repository Context\n${files}`;
}

function renderRepositoryFile(file: RepositoryFileContext, index: number, maxExcerptChars: number): string {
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

function formatWorkflowJob(job: WorkflowJobContext): string {
  const name = job.name ?? `job ${job.id}`;
  const state = job.conclusion ?? job.status;
  return state ? `${name} (#${job.id}, ${state})` : `${name} (#${job.id})`;
}

function truncate(text: string, maxChars: number): string {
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

function redactProviderBoundarySecrets(input: string): string {
  return input
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED:github-token]")
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED:openai-key]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:aws-key]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, "Bearer [REDACTED:bearer-token]")
    .replace(/\b(password|token|api_key)\s*=(?!=)\s*(['"]?)[^'"\s;&]+(\2)/gi, "$1=[REDACTED:secret-assignment]")
    .replace(
      /^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(['"]?)[^'"\r\n]+(\2)$/gim,
      "$1[REDACTED:secret-assignment]"
    );
}
