import type { DiagnosisReport, FailureContextPack, RepositoryFileContext, WorkflowJobContext } from "@ci-doctor/core";
import { redactSecrets } from "@ci-doctor/log-parser";

export interface MarkdownReportOptions {
  context?: FailureContextPack;
  maxEvidenceChars?: number;
}

export function renderMarkdownReport(report: DiagnosisReport, options: MarkdownReportOptions = {}): string {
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

export { renderMarkdownReport as renderMarkdown };

function renderRepositoryContext(context: FailureContextPack | undefined, maxExcerptChars: number): string {
  const repositoryContext = context?.repositoryContext;
  if (!repositoryContext || repositoryContext.files.length === 0) {
    return "";
  }

  const files = repositoryContext.files.map(renderRepositoryFileContext(maxExcerptChars)).join("\n\n");
  return `\n## Repository Context\n${files}\n`;
}

function renderRepositoryFileContext(maxExcerptChars: number) {
  return (file: RepositoryFileContext, index: number): string => {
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

function formatEnum(value: string): string {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function renderContextSummary(context: FailureContextPack | undefined): string {
  if (!context) {
    return "- Changed Files: Not provided\n- Redactions Applied: Not available";
  }

  const changedFiles = context.pr?.changedFiles ?? [];
  const changedFileSummary =
    changedFiles.length > 0 ? changedFiles.slice(0, 6).join(", ") : "None detected";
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

function formatSource(source: FailureContextPack["source"]): string {
  if (source === "github-actions") {
    return "GitHub Actions";
  }
  if (source === "local-fixture") {
    return "Local Fixture";
  }
  return "Local File";
}

function renderWorkflowJobs(jobs: WorkflowJobContext[] | undefined): string | undefined {
  if (!jobs || jobs.length === 0) {
    return undefined;
  }

  const summary = jobs.slice(0, 4).map(formatWorkflowJob).join(", ");
  const extraCount = jobs.length > 4 ? `, +${jobs.length - 4} more` : "";
  return `${summary}${extraCount}`;
}

function formatWorkflowJob(job: WorkflowJobContext): string {
  const label = job.workflowName && job.name ? `${job.workflowName} / ${job.name}` : job.name ?? `job ${job.id}`;
  const state = job.conclusion ?? job.status;
  return state ? `${label} (#${job.id}, ${state})` : `${label} (#${job.id})`;
}

function truncateExcerpt(excerpt: string, maxChars: number): string {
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
