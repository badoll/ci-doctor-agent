import type { RedactionReplacement, RedactionResult } from "@ci-doctor/core";

type RedactionRule = {
  label: string;
  replacement: string;
  pattern: RegExp;
};

const rules: RedactionRule[] = [
  {
    label: "github-token",
    replacement: "[REDACTED:github-token]",
    pattern: /\bghp_[A-Za-z0-9_]{20,}\b/g
  },
  {
    label: "github-token",
    replacement: "[REDACTED:github-token]",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g
  },
  {
    label: "openai-key",
    replacement: "[REDACTED:openai-key]",
    pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g
  },
  {
    label: "aws-key",
    replacement: "[REDACTED:aws-key]",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g
  },
  {
    label: "bearer-token",
    replacement: "Bearer [REDACTED:bearer-token]",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi
  },
  {
    label: "secret-assignment",
    replacement: "$1=[REDACTED:secret-assignment]",
    pattern: /\b(password|token|api_key)\s*=(?!=)\s*(['"]?)[^'"\s;&]+(\2)/gi
  },
  {
    label: "secret-assignment",
    replacement: "$1$2[REDACTED:secret-assignment]$2",
    pattern: /^([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(['"]?)[^'"\r\n]+(\2)$/gim
  }
];

export function redactSecrets(input: string): RedactionResult {
  const counts = new Map<string, number>();
  let text = input;

  for (const rule of rules) {
    text = text.replace(rule.pattern, (...args: unknown[]) => {
      const match = String(args[0]);
      if (match.includes("[REDACTED:")) {
        return match;
      }
      counts.set(rule.label, (counts.get(rule.label) ?? 0) + 1);
      return rule.replacement.replace(/\$(\d)/g, (_, index: string) => String(args[Number(index)] ?? ""));
    });
  }

  const replacements: RedactionReplacement[] = Array.from(counts.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, count]) => ({ label, count }));

  return {
    text,
    redactionCount: replacements.reduce((sum, item) => sum + item.count, 0),
    replacements
  };
}
