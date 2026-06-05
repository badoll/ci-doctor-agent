import type { PatchGuardFinding } from "@ci-doctor/core";

type DiffLine = {
  content: string;
  file?: string;
  oldLine?: number;
  newLine?: number;
};

export function analyzePatch(diff: string): PatchGuardFinding[] {
  const findings: PatchGuardFinding[] = [];
  const lines = readUnifiedDiffLines(diff);
  const deletedFiles = parseDeletedFiles(diff);

  for (const line of lines) {
    if (isAdded(line.content)) {
      inspectAddedLine(line, findings);
    }
    if (isRemoved(line.content)) {
      inspectRemovedLine(line, findings);
    }
  }

  for (const file of deletedFiles) {
    if (isTestFile(file)) {
      findings.push({
        ruleId: "delete-test-file",
        severity: "blocker",
        message: "Deleting test files can hide failing coverage instead of fixing it.",
        file
      });
    }
  }

  return findings;
}

function inspectAddedLine(line: DiffLine, findings: PatchGuardFinding[]): void {
  const added = line.content.slice(1).trim();
  const common = { file: line.file, line: line.newLine, excerpt: added };

  if (/\b(?:test|it|describe)\.skip\b|\.skip\(/.test(added)) {
    findings.push({
      ruleId: "add-js-test-skip",
      severity: "blocker",
      message: "Adding skipped JavaScript tests weakens CI instead of fixing the failure.",
      ...common
    });
  }

  if (/pytest\.mark\.skip/.test(added)) {
    findings.push({
      ruleId: "add-pytest-skip",
      severity: "blocker",
      message: "Adding pytest skip markers weakens CI instead of fixing the failure.",
      ...common
    });
  }

  if (/@Disabled\b/.test(added)) {
    findings.push({
      ruleId: "add-disabled-test",
      severity: "blocker",
      message: "Adding @Disabled hides Java or Kotlin tests from CI.",
      ...common
    });
  }

  if (/continue-on-error\s*:\s*true\b/.test(added)) {
    findings.push({
      ruleId: "add-continue-on-error",
      severity: "blocker",
      message: "Adding continue-on-error lets CI pass while failures remain.",
      ...common
    });
  }

  if (/\b(?:pnpm|npm|yarn|pytest|vitest|jest|tsc|eslint|cargo|go)\b.*\b(?:test|lint|build|typecheck|check)\b.*\|\|\s*true\b/.test(added)) {
    findings.push({
      ruleId: "add-command-or-true",
      severity: "blocker",
      message: "Adding || true to a CI command can bypass real failures.",
      ...common
    });
  }

  if (isLoweredCoverageThreshold(added)) {
    findings.push({
      ruleId: "lower-coverage-threshold",
      severity: "warning",
      message: "Lowering coverage thresholds can hide test quality regressions.",
      ...common
    });
  }
}

function inspectRemovedLine(line: DiffLine, findings: PatchGuardFinding[]): void {
  const removed = line.content.slice(1).trim();

  if (isWorkflowFile(line.file) && /\b(?:name:\s*)?(?:test|lint|typecheck)\b/i.test(removed)) {
    findings.push({
      ruleId: "remove-ci-quality-step",
      severity: "blocker",
      message: "Removing CI test, lint, or typecheck steps weakens CI coverage.",
      file: line.file,
      line: line.oldLine,
      excerpt: removed
    });
  }
}

function readUnifiedDiffLines(diff: string): DiffLine[] {
  const result: DiffLine[] = [];
  let file: string | undefined;
  let oldLine = 0;
  let newLine = 0;

  for (const content of diff.split("\n")) {
    const fileMatch = content.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (fileMatch) {
      file = fileMatch[2];
      oldLine = 0;
      newLine = 0;
      continue;
    }

    const hunkMatch = content.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      continue;
    }

    if (content.startsWith("+") && !content.startsWith("+++")) {
      result.push({ content, file, newLine });
      newLine += 1;
    } else if (content.startsWith("-") && !content.startsWith("---")) {
      result.push({ content, file, oldLine });
      oldLine += 1;
    } else {
      result.push({ content, file, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    }
  }

  return result;
}

function parseDeletedFiles(diff: string): string[] {
  const files: string[] = [];
  const blocks = diff.split(/^diff --git /m).filter(Boolean);

  for (const block of blocks) {
    const header = block.match(/^a\/(.+?) b\/(.+)$/m);
    if (header && /deleted file mode/.test(block)) {
      files.push(header[2]);
    }
  }

  return files;
}

function isAdded(content: string): boolean {
  return content.startsWith("+") && !content.startsWith("+++");
}

function isRemoved(content: string): boolean {
  return content.startsWith("-") && !content.startsWith("---");
}

function isWorkflowFile(file: string | undefined): boolean {
  return Boolean(file?.startsWith(".github/workflows/") && /\.ya?ml$/.test(file));
}

function isTestFile(file: string): boolean {
  return /(^|\/)(__tests__|tests?|spec)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /_test\.(go|py)$/.test(file);
}

function isLoweredCoverageThreshold(added: string): boolean {
  const thresholdMatch = added.match(/\b(?:coverage|branches|functions|lines|statements)[^0-9]{0,20}(\d{1,3})\b/i);
  return Boolean(thresholdMatch && Number(thresholdMatch[1]) < 80);
}
