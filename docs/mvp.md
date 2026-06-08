# Local-first MVP and Safety Scope

CI Doctor Agent starts from a local-first MVP because failed CI diagnosis should be inspectable, deterministic, and useful without credentials or hosted services.

The local workflow reads:

- a CI log file
- an optional unified diff
- optional bounded source snippets from a local checkout

It prints a markdown or JSON diagnosis report. This is enough to validate the core product loop: redact, parse, build context, diagnose, and report.

The GitHub Action keeps that same loop but uses GitHub ingestion for failed workflow jobs and writes the Markdown report to GitHub Actions Step Summary by default. PR comments require explicit `delivery=pr-comment` opt-in.

## Why Local-first

Local-first development keeps the tool safe and easy to verify:

- tests do not need network access
- local fixture analysis needs no GitHub token
- diagnosis does not need an LLM API key
- logs and diffs can be reviewed before adding external integrations
- failures are reproducible in offline tests

## Current MVP Scope

Included:

- local file diagnosis
- read-only GitHub diagnosis
- secret redaction
- deterministic log parsing
- bounded context construction
- mock provider diagnosis
- markdown and JSON reports
- dry-run/fake delivery boundaries
- Patch Guard unsafe diff detection
- safe GitHub Action diagnose mode for Step Summary reports
- explicit safe GitHub Action PR comment upsert with a fixed marker at the start of CI Doctor-owned comments
- dry-run GitHub Action command preview

Excluded:

- real LLM provider calls
- automatic code repair
- patch application
- PR comment posting by default or from the CLI
- workflow reruns
- repository code, ref, branch, workflow, or PR metadata modification beyond the explicit marked diagnosis comment
- background workers
- database storage
- web dashboard
- non-opt-in PR comment posting, CLI PR comment posting, or workflow reruns

## Secret Handling

Secret redaction happens before context building and report rendering. The redaction layer covers common patterns such as:

- GitHub tokens
- OpenAI-style keys
- AWS access keys
- bearer tokens
- `password=...`
- `token=...`
- `api_key=...`
- `.env`-style secret assignments

Tests should prove raw fixture secrets do not appear in context, model-ready text, markdown reports, or JSON output.

## GitHub Read-only Scope

The GitHub CLI path is read-only. It can fetch workflow logs, job metadata, and pull request diffs. It must not post comments, rerun workflows, push branches, create commits, or modify remote repositories.

Real GitHub usage requires an explicit `GITHUB_TOKEN` from the operator. Local tests use fake clients and remain offline.

## Patch Guard Scope

Patch Guard checks diff text for unsafe patterns that weaken CI. It can return:

- `allowed`
- `needs_review`
- `blocked`

Patch Guard is proposal-only. It does not generate, apply, commit, push, or post patches.

## GitHub Action Scope

The GitHub Action entrypoint supports:

- `diagnose`: read failed workflow job logs, optionally read a PR diff, run the mock diagnosis provider, and write a Markdown report to Step Summary, stdout, or a local file.
- `diagnose` with `delivery=pr-comment`: explicitly upsert one marked PR diagnosis comment from the redacted Markdown report, with Step Summary copy/fallback when available.
- `dry-run`: print a safety summary and command preview without GitHub API calls.

`diagnose` mode is still safe-by-default:

- only the `mock` provider is supported
- real GitHub access requires an operator-provided `GITHUB_TOKEN`
- GitHub calls are isolated in `packages/github-client`
- default delivery is `step-summary`; PR comments require explicit `delivery=pr-comment`
- PR comment delivery uses only issue-comment list/create/update endpoints and a fixed marker at the start of CI Doctor-owned comments
- missing PR numbers do not fail diagnosis; the report marks the PR diff unavailable
- PR diff read failures from permissions, fork restrictions, 403, or 404 responses do not fail diagnosis; the report marks the PR diff unavailable with a redacted reason
- missing PR numbers for `delivery=pr-comment` fall back to Step Summary when possible and fail clearly without a Step Summary fallback
- workflow reruns, branch creation, commits, pushes, pull request creation, repository file modifications, and real LLM calls are not implemented

## Validation Standard

The project should keep these commands passing:

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
```

For Patch Guard:

```sh
pnpm test -- packages/patch-guard/src/index.test.ts
```

For GitHub Action safety:

```sh
pnpm test -- apps/action/src/index.test.ts
```

For local package readiness:

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```
