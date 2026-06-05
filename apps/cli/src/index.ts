#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { MockDiagnosisProvider } from "@ci-doctor/agent-core";
import { buildFailureContextPack } from "@ci-doctor/context-builder";
import { renderMarkdownReport } from "@ci-doctor/reporter";
import { Command } from "commander";

type AnalyzeOptions = {
  logs: string;
  diff?: string;
  format?: "markdown" | "json";
  json?: boolean;
};

export function buildCliProgram(): Command {
  const program = new Command();

  program
    .name("ci-doctor")
    .description("Diagnose failed CI logs from local fixtures.")
    .version("0.1.0");

  program
    .command("analyze")
    .requiredOption("--logs <path>", "path to a local CI log file")
    .option("--diff <path>", "path to a local unified diff file")
    .option("--format <format>", "output format: markdown or json", "markdown")
    .option("--json", "print JSON output")
    .action(async (options: AnalyzeOptions) => {
      await runAnalyze(options);
    });

  return program;
}

export async function runCli(argv = process.argv): Promise<void> {
  await buildCliProgram().parseAsync(argv);
}

export async function runAnalyze(options: AnalyzeOptions): Promise<void> {
  const format = options.json ? "json" : options.format ?? "markdown";
  if (format !== "markdown" && format !== "json") {
    throw new Error(`Unsupported format "${format}". Use "markdown" or "json".`);
  }

  const rawLog = await readLocalFile(options.logs, "log");
  const diff = options.diff ? await readLocalFile(options.diff, "diff") : undefined;
  const context = buildFailureContextPack({
    rawLog,
    diff,
    source: "local-file"
  });
  const report = await new MockDiagnosisProvider().diagnose(context);

  if (format === "json") {
    process.stdout.write(`${JSON.stringify({ context, report }, null, 2)}\n`);
    return;
  }

  process.stdout.write(renderMarkdownReport(report, { context }));
}

async function readLocalFile(path: string, label: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read ${label} file at ${path}: ${message}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
