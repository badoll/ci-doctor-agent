import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";
import { redactSecrets } from "@ci-doctor/log-parser";
import { renderMarkdownReport } from "./markdown.js";

export interface PullRequestCommentRenderOptions {
  context?: FailureContextPack;
  maxEvidenceChars?: number;
  maxBodyChars?: number;
  fullReportLocation?: string;
}

export const PULL_REQUEST_COMMENT_MARKER = "<!-- ci-doctor-agent:diagnosis-report -->";
export const DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS = 60_000;

export function renderPullRequestComment(
  report: DiagnosisReport,
  options: PullRequestCommentRenderOptions = {}
): string {
  const markdown = renderMarkdownReport(report, options);
  return renderPullRequestCommentBody(markdown, options);
}

export function renderPullRequestCommentBody(
  markdownReport: string,
  options: PullRequestCommentRenderOptions = {}
): string {
  const redactedMarkdown = redactSecrets(markdownReport.trimEnd()).text;
  const footer = renderFooter();
  const body = `${PULL_REQUEST_COMMENT_MARKER}

${redactedMarkdown}

---
${footer}`;

  return redactSecrets(limitCommentBody(body, options.maxBodyChars ?? DEFAULT_PULL_REQUEST_COMMENT_MAX_CHARS, footer, options)).text;
}

function renderFooter(): string {
  return "CI Doctor prepared this diagnosis for human review. It did not modify the repository, rerun workflows, push commits, create branches, create pull requests, or weaken CI.";
}

function limitCommentBody(
  body: string,
  maxBodyChars: number,
  footer: string,
  options: PullRequestCommentRenderOptions
): string {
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
