# CI Doctor Agent

CI Doctor Agent is a focused tool for diagnosing failed GitHub Actions runs. It reads CI logs, pull request diffs, and nearby repository context, then produces a clear root-cause report that a developer can review.

Phase 1 is an offline-first MVP for local fixture logs and diffs. Phase 2A adds read-only GitHub ingestion for workflow logs and pull request diffs. The project still does not call an LLM provider, does not post pull request comments, and does not modify repositories.

## Why Diagnosis First

The first useful job is to explain why CI failed. CI Doctor Agent is intentionally not a generic autonomous coding agent. It favors deterministic parsing, redaction, and evidence-backed reporting before any future patch proposal work.

## Safety Model

- Secrets are redacted before context building, model-ready text, or report rendering.
- Local fixture analysis requires no GitHub token.
- Phase 2A uses `GITHUB_TOKEN` only for read-only GitHub API ingestion.
- Real GitHub network calls are isolated in `packages/github-client`.
- The project makes no real OpenAI, Anthropic, Gemini, or other LLM calls.
- The project never creates branches, commits, PR comments, workflow reruns, or patches.
- PR comment delivery is dry-run/fake only in the current implementation.
- The tool must not weaken CI to make a failure disappear.

## Local Demo

```sh
pnpm install
pnpm build
pnpm test
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
```

JSON output is also available:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
```

To include bounded read-only snippets from a local checkout, pass an explicit repository root:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --repo-root . --format markdown
```

The diagnosis provider defaults to `mock`. Other providers are intentionally unavailable in the current phase:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --provider mock --format markdown
```

## Read-only GitHub Demo

Phase 2A can read failed jobs from a workflow run, plus a pull request diff:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github --repo owner/repo --run-id 123 --pr 456 --format markdown
```

By default, `--run-id` lists workflow jobs and downloads only jobs with failed-style conclusions such as `failure`, `cancelled`, or `timed_out`. You can choose jobs explicitly by exact name:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github --repo owner/repo --run-id 123 --pr 456 --job-name "test (3.11)"
```

For broad debugging, you can include every job in the run:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github --repo owner/repo --run-id 123 --pr 456 --all-jobs
```

For a single job log:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github --repo owner/repo --job-id 789 --pr 456 --format markdown
```

`GITHUB_TOKEN` must have read access to the repository, Actions jobs/logs, and pull request metadata. The command prints the diagnosis to stdout and exits non-zero for invalid arguments, missing tokens, missing selected jobs, or GitHub API read failures.

Markdown and JSON output include bounded GitHub metadata when available: repository, workflow run id, pull request number, and selected workflow jobs. GitHub API errors include the requested resource, HTTP status, and response message so permission or selection problems are easier to fix.

If the repository is checked out locally, add `--repo-root .` to include bounded source snippets around changed-file hunks. This is local filesystem reading only; it does not fetch source files from GitHub or modify the checkout.

## Current Scope

Included:

- TypeScript pnpm workspace
- offline local CLI
- read-only GitHub ingestion CLI
- bounded GitHub job metadata in context and reports
- bounded local repository context around changed files
- explicit mock-only diagnosis provider boundary
- dry-run/fake PR comment rendering and delivery boundary
- expanded Patch Guard for unsafe proposal screening
- deterministic log parser
- secret redaction
- failure context builder
- mock diagnosis provider
- markdown report renderer
- heuristic patch guard
- local fixtures and Vitest coverage

Fixture logs currently cover pytest, Vitest/Jest, TypeScript, ESLint, dependency, build, and infrastructure-style failures.

Not included:

- live pull request comments
- real pull request comment posting
- real LLM calls
- automatic patch generation
- automatic patch application
- automatic repository modification
- automatic branch or commit creation
- automatic workflow reruns
- Docker sandboxing
- MCP integrations
- database storage
- web dashboard

## Future Roadmap

- Build richer repository context around changed files.
- Add a real diagnosis provider behind strict redaction.
- Propose minimal patches only after human review.
- Run patch guard and verification before any suggested change.
- Post a pull request comment with the final diagnosis after an explicit future safety design.

## Future GitHub Action Usage

Planned for a later phase:

```yaml
name: CI Doctor

on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]

jobs:
  diagnose:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: badoll/ci-doctor-agent@v1
        with:
          mode: diagnose
```

This example is future-facing only. The current implementation does not post comments, rerun workflows, create branches, create commits, or modify remote repositories.
