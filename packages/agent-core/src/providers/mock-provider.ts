import type { DiagnosisEvidence, DiagnosisReport, FailureContextPack, LogSignal } from "@ci-doctor/core";
import type { DiagnosisProvider } from "../index.js";

export class MockDiagnosisProvider implements DiagnosisProvider {
  async diagnose(context: FailureContextPack): Promise<DiagnosisReport> {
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

function toEvidence(signal: LogSignal): DiagnosisEvidence {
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

function fallbackSignal(context: FailureContextPack): LogSignal {
  return {
    kind: "unknown",
    title: "Unclassified CI failure",
    message: "No parser signal was available.",
    rawExcerpt: context.compactLogExcerpt.slice(0, 1000),
    confidence: 0.1
  };
}

function rootCauseFor(signal: LogSignal): string {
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

function suggestedFixFor(signal: LogSignal, changedFiles: string[]): string {
  const changedFileHint =
    changedFiles.length > 0 ? ` Review the related PR changes: ${changedFiles.slice(0, 5).join(", ")}.` : "";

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

function selectEvidence(signals: LogSignal[], fallback: LogSignal): LogSignal[] {
  const hasNonGithubSignal = signals.some((signal) => signal.title !== "GitHub Actions step error");
  const meaningfulSignals = signals.filter((signal) => !isLowValueStepExit(signal, hasNonGithubSignal));
  const candidates = meaningfulSignals.length > 0 ? meaningfulSignals : signals;
  const selected = uniqueEvidence(candidates).slice(0, 4);
  return selected.length > 0 ? selected : [fallback];
}

function isLowValueStepExit(signal: LogSignal, hasNonGithubSignal: boolean): boolean {
  if (hasNonGithubSignal && signal.title === "GitHub Actions step error") {
    return true;
  }

  return (
    signal.title === "GitHub Actions step error" &&
    /^Process completed with exit code \d+\.$/.test(signal.message) &&
    signal.kind === "unknown"
  );
}

function uniqueEvidence(signals: LogSignal[]): LogSignal[] {
  const seen = new Set<string>();
  const result: LogSignal[] = [];

  for (const signal of signals) {
    const key = [signal.title, normalizeEvidenceText(signal.rawExcerpt)].join("|");
    if (!seen.has(key)) {
      seen.add(key);
      result.push(signal);
    }
  }

  return result;
}

function normalizeEvidenceText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 500);
}

function riskLevelFor(signal: LogSignal): DiagnosisReport["riskLevel"] {
  if (signal.kind === "infra" || signal.kind === "unknown") {
    return "unknown";
  }
  if (signal.kind === "dependency" || signal.kind === "build") {
    return "medium";
  }
  return "low";
}
