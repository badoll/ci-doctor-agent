import type { FailureKind, LogSignal } from "@ci-doctor/core";

export { redactSecrets } from "./redact.js";

const ansiPattern =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

type SignalDraft = Omit<LogSignal, "confidence"> & { confidence: number };

export function stripAnsi(input: string): string {
  return input.replace(ansiPattern, "");
}

export function parseLog(rawLog: string): LogSignal[] {
  const log = stripAnsi(rawLog);
  const signals: SignalDraft[] = [
    ...parseGithubAnnotations(log),
    ...parseGithubBracketErrors(log),
    ...parsePytest(log),
    ...parsePythonTraceback(log),
    ...parseVitestOrJest(log),
    ...parseTypeScript(log),
    ...parseEslint(log),
    ...parseDependencyFailures(log),
    ...parseBuildFailures(log),
    ...parseInfraFailures(log)
  ];

  if (signals.length === 0) {
    signals.push({
      kind: "unknown",
      title: "Unclassified CI failure",
      message: "The log did not match a known failure pattern.",
      rawExcerpt: firstMeaningfulExcerpt(log),
      confidence: 0.2
    });
  }

  return signals
    .map(normalizeSignal)
    .sort(compareSignals)
    .filter(dedupeSignals());
}

function parseGithubAnnotations(log: string): SignalDraft[] {
  const signals: SignalDraft[] = [];
  const pattern = /^::error(?:\s+([^:]*?))?::(.+)$/gm;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(log)) !== null) {
    const props = parseAnnotationProperties(match[1] ?? "");
    const message = match[2]?.trim() ?? "GitHub Actions error annotation";
    signals.push({
      kind: kindFromMessage(message),
      title: "GitHub Actions error annotation",
      message,
      file: props.file,
      line: props.line ? Number(props.line) : undefined,
      rawExcerpt: match[0],
      confidence: 0.92
    });
  }

  return signals;
}

function parseGithubBracketErrors(log: string): SignalDraft[] {
  return collectMatches(log, /^##\[error](.+)$/gm, (match) => {
    const message = match[1]?.trim() ?? "GitHub Actions step error";
    return {
      kind: kindFromMessage(message),
      title: "GitHub Actions step error",
      message,
      rawExcerpt: match[0],
      confidence: 0.78
    };
  });
}

function parsePytest(log: string): SignalDraft[] {
  const signals: SignalDraft[] = [];
  const failurePattern = /^_{2,}\s+(.+?)\s+_{2,}$/gm;
  let match: RegExpExecArray | null;

  while ((match = failurePattern.exec(log)) !== null) {
    const testName = match[1]?.trim();
    const excerpt = excerptAround(log, match.index, 900);
    const assertion = excerpt.match(/\bE\s+(AssertionError:.*|assert .+)/);
    const file = findPytestFile(excerpt) ?? testName?.split("::")[0];
    signals.push({
      kind: "test",
      title: "pytest test failure",
      message: assertion?.[1]?.trim() ?? `pytest reported a failing test: ${testName}`,
      testName,
      file,
      line: findFirstLineNumber(excerpt) ?? findLineForFile(log, file),
      rawExcerpt: excerpt,
      confidence: 0.9
    });
  }

  const shortPattern = /^FAILED\s+([^\s]+)\s+-\s+(.+)$/gm;
  while ((match = shortPattern.exec(log)) !== null) {
    signals.push({
      kind: "test",
      title: "pytest failure summary",
      message: match[2]?.trim() ?? "pytest reported a failing test",
      testName: match[1]?.trim(),
      file: match[1]?.split("::")[0],
      rawExcerpt: match[0],
      confidence: 0.82
    });
  }

  return signals;
}

function parsePythonTraceback(log: string): SignalDraft[] {
  const index = log.indexOf("Traceback (most recent call last):");
  if (index === -1) {
    return [];
  }
  const excerpt = excerptAround(log, index, 1200);
  const errorLine = excerpt
    .split("\n")
    .reverse()
    .find((line) => /^[A-Za-z_][\w.]*Error:/.test(line.trim()));

  return [
    {
      kind: "test",
      title: "Python traceback",
      message: errorLine?.trim() ?? "Python traceback detected in CI log.",
      file: findTracebackFile(excerpt),
      line: findFirstLineNumber(excerpt),
      rawExcerpt: excerpt,
      confidence: 0.74
    }
  ];
}

function parseVitestOrJest(log: string): SignalDraft[] {
  const signals: SignalDraft[] = [];
  const hasJavaScriptTestContext = /(?:vitest|jest|\.test\.[cm]?[jt]sx?|\.spec\.[cm]?[jt]sx?|^FAIL\s+)/im.test(log);
  const failedTestPattern = /^\s*(?:FAIL|×|✕)\s+(.+)$/gm;
  let match: RegExpExecArray | null;

  while ((match = failedTestPattern.exec(log)) !== null) {
    const message = match[1]?.trim() ?? "JavaScript test failure";
    signals.push({
      kind: "test",
      title: "Vitest/Jest test failure",
      message,
      testName: message,
      file: findNearbyFile(log, match.index),
      rawExcerpt: excerptAround(log, match.index, 900),
      confidence: 0.86
    });
  }

  if (!hasJavaScriptTestContext) {
    return signals;
  }

  const assertionPattern = /(AssertionError:.+|Error:\s+expect\(.+)/g;
  while ((match = assertionPattern.exec(log)) !== null) {
    signals.push({
      kind: "test",
      title: "JavaScript assertion failure",
      message: match[1]?.trim() ?? "JavaScript assertion failure",
      file: findNearbyFile(log, match.index),
      rawExcerpt: excerptAround(log, match.index, 700),
      confidence: 0.79
    });
  }

  return signals;
}

function parseTypeScript(log: string): SignalDraft[] {
  return collectMatches(
    log,
    /^(.+?\.(?:ts|tsx))\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/gm,
    (match) => ({
      kind: "typecheck",
      title: `TypeScript ${match[4]}`,
      message: match[5]?.trim() ?? "TypeScript compiler error",
      file: match[1],
      line: Number(match[2]),
      rawExcerpt: match[0],
      confidence: 0.93
    })
  );
}

function parseEslint(log: string): SignalDraft[] {
  const signals: SignalDraft[] = [];
  const lines = log.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const compact = line.trim();
    const match = compact.match(/^(\d+):(\d+)\s+(error|warning)\s+(.+?)\s+([@\w/-]+)$/);
    if (!match) {
      continue;
    }

    const file = findPreviousFileLine(lines, index);
    signals.push({
      kind: "lint",
      title: `ESLint ${match[3]}`,
      message: `${match[4]} (${match[5]})`,
      file,
      line: Number(match[1]),
      rawExcerpt: [file, line].filter(Boolean).join("\n"),
      confidence: 0.88
    });
  }

  return signals;
}

function parseDependencyFailures(log: string): SignalDraft[] {
  const patterns: Array<{ pattern: RegExp; title: string; kind: FailureKind; confidence: number }> = [
    {
      pattern: /(Cannot find module ['"].+['"].*)/gi,
      title: "Module not found",
      kind: "dependency",
      confidence: 0.8
    },
    {
      pattern: /(ModuleNotFoundError:\s+No module named ['"].+['"])/gi,
      title: "Python import error",
      kind: "dependency",
      confidence: 0.8
    },
    {
      pattern: /(ImportError:\s+.+)/gi,
      title: "Import error",
      kind: "dependency",
      confidence: 0.76
    },
    {
      pattern: /((?:npm|pnpm|yarn) ERR![^\n]*(?:ERESOLVE|notarget|peer dep|dependency|ERR_PNPM|lockfile)[^\n]*)/gi,
      title: "Dependency installation error",
      kind: "dependency",
      confidence: 0.72
    },
    {
      pattern: /(ERR_PNPM_[A-Z_]+[^\n]*)/g,
      title: "pnpm dependency error",
      kind: "dependency",
      confidence: 0.72
    }
  ];

  return patterns.flatMap(({ pattern, title, kind, confidence }) =>
    collectMatches(log, pattern, (match) => ({
      kind,
      title,
      message: match[1]?.trim() ?? title,
      rawExcerpt: excerptAround(log, match.index, 700),
      confidence
    }))
  );
}

function parseBuildFailures(log: string): SignalDraft[] {
  const patterns: Array<{ pattern: RegExp; title: string; confidence: number }> = [
    {
      pattern: /(error during build:\s*[\s\S]{0,300}?)(?=\n\n|\n[A-Z][^\n]*\n|$)/gi,
      title: "Build tool error",
      confidence: 0.78
    },
    {
      pattern: /(Build failed with \d+ errors?[^\n]*)/gi,
      title: "Build failed",
      confidence: 0.76
    },
    {
      pattern: /(RollupError:\s+.+|ViteError:\s+.+|esbuild.+ERROR:.+)/gi,
      title: "Bundler error",
      confidence: 0.76
    }
  ];

  return patterns.flatMap(({ pattern, title, confidence }) =>
    collectMatches(log, pattern, (match) => ({
      kind: "build",
      title,
      message: buildFailureMessage(match[1] ?? title),
      file: findBuildFile(match[1] ?? ""),
      rawExcerpt: excerptAround(log, match.index, 900),
      confidence
    }))
  );
}

function parseInfraFailures(log: string): SignalDraft[] {
  const patterns: Array<{ pattern: RegExp; title: string; confidence: number }> = [
    {
      pattern: /((?:The job running on runner .+? exceeded the maximum execution time|The operation was canceled|Job was canceled)[^\n]*)/gi,
      title: "CI job timeout or cancellation",
      confidence: 0.82
    },
    {
      pattern: /((?:No space left on device|ENOSPC|disk quota exceeded)[^\n]*)/gi,
      title: "CI runner disk space failure",
      confidence: 0.82
    },
    {
      pattern: /((?:runner|hosted agent).*(?:lost communication|was stopped|is offline)[^\n]*)/gi,
      title: "CI runner availability failure",
      confidence: 0.78
    }
  ];

  return patterns.flatMap(({ pattern, title, confidence }) =>
    collectMatches(log, pattern, (match) => ({
      kind: "infra",
      title,
      message: firstLine(match[1] ?? title),
      rawExcerpt: excerptAround(log, match.index, 700),
      confidence
    }))
  );
}

function collectMatches(
  log: string,
  pattern: RegExp,
  build: (match: RegExpExecArray) => SignalDraft
): SignalDraft[] {
  const signals: SignalDraft[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(log)) !== null) {
    signals.push(build(match));
  }
  return signals;
}

function normalizeSignal(signal: SignalDraft): LogSignal {
  return {
    ...signal,
    rawExcerpt: signal.rawExcerpt.trim(),
    confidence: Math.max(0, Math.min(1, Number(signal.confidence.toFixed(2))))
  };
}

function compareSignals(left: LogSignal, right: LogSignal): number {
  return (
    right.confidence - left.confidence ||
    kindPriority(right.kind) - kindPriority(left.kind) ||
    left.title.localeCompare(right.title) ||
    left.message.localeCompare(right.message)
  );
}

function kindPriority(kind: FailureKind): number {
  switch (kind) {
    case "typecheck":
      return 7;
    case "test":
      return 6;
    case "lint":
      return 5;
    case "dependency":
      return 4;
    case "build":
      return 3;
    case "infra":
      return 2;
    case "unknown":
      return 1;
  }
}

function dedupeSignals(): (signal: LogSignal) => boolean {
  const seen = new Set<string>();
  return (signal) => {
    const key = [
      signal.kind,
      signal.file ?? "",
      signal.line ?? "",
      normalizeMessage(signal.message)
    ].join("|");
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  };
}

function parseAnnotationProperties(value: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const part of value.split(",")) {
    const [key, ...rest] = part.split("=");
    if (key && rest.length > 0) {
      props[key.trim()] = rest.join("=").trim();
    }
  }
  return props;
}

function kindFromMessage(message: string): FailureKind {
  const lower = message.toLowerCase();
  if (/\b(ts\d+|type|typescript)\b/.test(lower)) return "typecheck";
  if (/\b(eslint|lint)\b/.test(lower)) return "lint";
  if (/\b(test|pytest|jest|vitest|assert)\b/.test(lower)) return "test";
  if (/\b(npm|pnpm|module|import|dependency|package)\b/.test(lower)) return "dependency";
  if (/\b(build|compile)\b/.test(lower)) return "build";
  if (/\b(timeout|runner|network|permission|disk)\b/.test(lower)) return "infra";
  return "unknown";
}

function firstMeaningfulExcerpt(log: string): string {
  const lines = log
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  return lines.slice(0, 20).join("\n").slice(0, 1200);
}

function excerptAround(log: string, index: number, maxChars: number): string {
  const half = Math.floor(maxChars / 2);
  const rawStart = Math.max(0, index - half);
  const rawEnd = Math.min(log.length, index + half);
  const nextLineBreak = log.indexOf("\n", rawStart);
  const previousLineBreak = log.lastIndexOf("\n", rawEnd);
  const start = rawStart === 0 || nextLineBreak === -1 || nextLineBreak >= index ? rawStart : nextLineBreak + 1;
  const end = rawEnd === log.length || previousLineBreak === -1 || previousLineBreak <= index ? rawEnd : previousLineBreak;
  return log.slice(start, end).trim();
}

function findPytestFile(excerpt: string): string | undefined {
  return excerpt.match(/^([^\s:]+\.py):\d+:/m)?.[1] ?? excerpt.match(/^(tests\/[^\s:]+\.py)/m)?.[1];
}

function findTracebackFile(excerpt: string): string | undefined {
  return excerpt.match(/File "([^"]+)", line \d+/)?.[1];
}

function findFirstLineNumber(excerpt: string): number | undefined {
  const match = excerpt.match(/(?:line\s+|:)(\d+)(?:,|:)/);
  return match ? Number(match[1]) : undefined;
}

function findLineForFile(log: string, file: string | undefined): number | undefined {
  if (!file) {
    return undefined;
  }
  const match = log.match(new RegExp(`${escapeRegExp(file)}:(\\d+):`));
  return match ? Number(match[1]) : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findNearbyFile(log: string, index: number): string | undefined {
  return excerptAround(log, index, 1000).match(/([A-Za-z0-9_./-]+\.(?:test|spec)?\.[cm]?[jt]sx?)/)?.[1];
}

function findPreviousFileLine(lines: string[], index: number): string | undefined {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const line = lines[cursor]?.trim();
    if (line && /\.[cm]?[jt]sx?$/.test(line)) {
      return line;
    }
  }
  return undefined;
}

function firstLine(value: string): string {
  return (
    value
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? value.trim()
  );
}

function buildFailureMessage(value: string): string {
  const lines = value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] && /^error during build:?$/i.test(lines[0]) && lines[1]) {
    return lines[1];
  }
  return lines[0] ?? value.trim();
}

function findBuildFile(excerpt: string): string | undefined {
  return excerpt.match(/([A-Za-z0-9_./-]+\.(?:[cm]?[jt]sx?|css|scss|vue|svelte))/)?.[1];
}

function normalizeMessage(message: string): string {
  return message.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 180);
}
