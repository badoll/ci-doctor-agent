import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";
import { redactSecrets } from "@ci-doctor/log-parser";
import { renderMarkdownReport } from "./markdown.js";

export interface PullRequestCommentRenderOptions {
  context?: FailureContextPack;
  maxEvidenceChars?: number;
}

export function renderPullRequestComment(
  report: DiagnosisReport,
  options: PullRequestCommentRenderOptions = {}
): string {
  const markdown = renderMarkdownReport(report, options);
  const body = `<!-- ci-doctor-agent:diagnosis-report -->

${markdown}

---
CI Doctor prepared this diagnosis for human review. It did not modify the repository, rerun workflows, or weaken CI.`;

  return redactSecrets(body).text;
}
