# AGENTS.md

## Project

CI Doctor Agent is a focused diagnostic tool for failed GitHub Actions runs. It reads CI logs, pull request diffs, and optional local repository context, redacts secrets, and produces a clear root-cause report for human review.

It is not a generic autonomous coding framework. Keep the product diagnosis-first, human-in-the-loop, and safe-by-default.

## Current Product Boundary

Implemented:

- local CLI diagnosis from log files and unified diffs
- read-only GitHub ingestion for workflow/job logs and PR diffs
- bounded local source context with explicit budgets
- deterministic mock diagnosis provider
- markdown and JSON report output
- dry-run/fake PR comment delivery boundaries
- Patch Guard checks for unsafe diff patterns
- safe GitHub Action diagnose mode that writes to GitHub Actions Step Summary
- explicit safe GitHub Action PR comment delivery with marker-based idempotent upsert
- dry-run GitHub Action command preview

Not implemented:

- real LLM provider calls
- automatic patch generation or application
- workflow reruns
- branch, commit, push, pull request creation, repository file changes, or ref modification as product behavior
- non-opt-in PR comment posting or workflow reruns from the GitHub Action

## Safety Rules

- Always redact secrets before context building, provider use, or report rendering.
- Do not require API keys for build, test, typecheck, lint, local fixture diagnosis, or mock provider diagnosis.
- Keep tests offline and deterministic.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.
- Do not post comments except the explicit Action `delivery=pr-comment` marker upsert; do not rerun workflows, push branches, create PRs, modify repository files, or update refs.
- Do not generate or apply business-code patches as product behavior.
- Keep GitHub network calls isolated in `packages/github-client`.
- Real GitHub analysis must require explicit operator-provided `GITHUB_TOKEN`; only the Action `delivery=pr-comment` path may perform issue-comment list/create/update.
- The GitHub Action path may diagnose with GitHub APIs and write Step Summary/stdout/file reports, plus an explicit marked PR comment. It must not rerun workflows, call real LLM providers, create branches, create PRs, push commits, or modify repository files.

## Required Local Validation

Run these before committing meaningful changes:

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
pnpm test -- apps/action/src/index.test.ts
pnpm test -- packages/patch-guard/src/index.test.ts
```

For package-readiness changes, also run:

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
```

Unsupported real providers should fail locally without external calls:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --provider openai --format markdown
```

## Package Responsibilities

- `packages/core`: shared domain types.
- `packages/log-parser`: ANSI stripping, failure signal extraction, and secret redaction.
- `packages/context-builder`: deterministic Failure Context Pack construction and bounded local repository context.
- `packages/agent-core`: provider interface, mock provider, provider selection boundary, and model-ready context rendering.
- `packages/reporter`: markdown report and PR-comment-style rendering.
- `packages/patch-guard`: heuristic unsafe diff detection and proposal-only guard summaries.
- `packages/github-client`: GitHub REST client, fake clients, read-only ingestion, and explicit issue-comment upsert boundaries.
- `apps/cli`: local and read-only GitHub diagnosis CLI.
- `apps/action`: safe GitHub Action diagnosis runner, explicit PR comment delivery, and dry-run preview.

## Engineering Style

- Prefer small pure functions and explicit TypeScript types.
- Keep behavior deterministic and locally testable.
- Match existing package boundaries.
- Add focused tests for behavior changes.
- Keep documentation user-facing; avoid internal phase ledgers in public docs.
