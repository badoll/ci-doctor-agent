import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";
import { redactSecrets } from "@ci-doctor/log-parser";

export interface MarkdownReportOptions {
  context?: FailureContextPack;
  maxEvidenceChars?: number;
}

export function renderMarkdownReport(report: DiagnosisReport, options: MarkdownReportOptions = {}): string {
  const maxEvidenceChars = options.maxEvidenceChars ?? 900;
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

  return `- Changed Files: ${changedFileSummary}${extraCount}
- Redactions Applied: ${context.redactionCount}`;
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
