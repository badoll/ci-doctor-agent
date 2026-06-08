# Architecture

CI Doctor Agent is organized as a small, diagnosis-first TypeScript workspace. The core path is:

1. Collect CI failure input.
2. Redact secrets.
3. Extract failure signals from logs.
4. Build a bounded Failure Context Pack.
5. Diagnose with the mock provider.
6. Render a human-readable report.
7. Deliver it to stdout, a file, GitHub Actions Step Summary, or an explicit PR comment.
8. Optionally evaluate diff text with Patch Guard.

The tool is intentionally conservative. It reads logs, diffs, and optional local source snippets. The only remote write currently implemented is an explicit GitHub Action `delivery=pr-comment` upsert of one marked diagnosis comment.

## Data Flow

```text
log file / GitHub job log
        |
        v
log-parser: strip ANSI, redact secrets, extract signals
        |
        v
context-builder: combine signals, diff metadata, budgets, optional source snippets
        |
        v
agent-core: deterministic mock diagnosis provider
        |
        v
reporter: markdown or JSON report
        |
        v
delivery: stdout, file, GitHub Actions Step Summary, or explicit PR comment
```

Patch Guard is separate from diagnosis:

```text
candidate diff text
        |
        v
patch-guard: detect CI-weakening patterns
        |
        v
proposal-only summary: allowed, needs_review, or blocked
```

Patch Guard evaluates text only. CI Doctor does not generate, apply, commit, or push patches.

## Package Responsibilities

- `packages/core`: shared domain types.
- `packages/log-parser`: ANSI stripping, secret redaction, and failure signal extraction.
- `packages/context-builder`: deterministic Failure Context Pack construction, diff parsing, log/diff budgets, and bounded local source context.
- `packages/agent-core`: diagnosis provider interface, mock provider, provider selection boundary, and model-ready context rendering.
- `packages/reporter`: markdown report rendering and PR-comment-style body rendering.
- `packages/patch-guard`: line-based unsafe diff detection and proposal-only guard summaries.
- `packages/github-client`: GitHub REST client, fake clients for tests, read-only ingestion, and the minimal issue-comment upsert boundary for explicit PR comment delivery.
- `apps/cli`: local file diagnosis and read-only GitHub diagnosis commands.
- `apps/action`: safe GitHub Action diagnosis runner for failed workflow logs, Step Summary reports, and explicit PR comment delivery.

## CLI Commands

Local diagnosis:

```sh
pnpm ci-doctor analyze --logs path/to/log.txt --diff path/to/pr.diff --format markdown
```

Read-only GitHub diagnosis:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github --repo owner/repo --run-id 123 --pr 456 --format markdown
```

`analyze-github` can use `--run-id`, `--job-id`, `--job-name`, and `--all-jobs` to choose workflow logs. It prints to stdout and does not post comments.

## Repository Context

Repository context is local and bounded:

- the user must pass `--repo-root`
- only files referenced by the unified diff are considered
- dependency/cache/build paths are skipped
- path traversal and binary files are skipped
- snippets are limited by file count, per-file characters, total characters, and nearby line count
- snippets are redacted before entering context or reports

The tool does not fetch source files from GitHub and does not modify the checkout.

## GitHub Boundary

Real GitHub network calls are isolated in `packages/github-client`.

The client can:

- list workflow run jobs
- fetch workflow job logs
- fetch workflow run logs
- fetch pull request diffs
- list issue comments for a PR
- create or update one issue comment when the GitHub Action explicitly uses `delivery=pr-comment`

It must not:

- rerun workflows
- create branches, commits, pull requests, or pushes
- modify repository files, refs, workflows, or PR metadata beyond the single marked diagnosis comment

Tests use fake clients or injected fetch implementations and remain offline.

## Provider Boundary

The only available diagnosis provider is `mock`. Unsupported provider names fail locally with a clear error.

The provider boundary exists so future real providers can be added behind explicit opt-in, redaction, configuration, and tests. No LLM SDK or API key is required for the current tool.

## Report Delivery Boundary

The reporter can render markdown reports and a PR-comment body from an already redacted markdown report. The PR comment body starts with `<!-- ci-doctor-agent:diagnosis-report -->`, includes a safety footer, and has a size limit. CLI output stays on stdout. The GitHub Action can write reports to GitHub Actions Step Summary, stdout, a local file, or an explicit PR comment.

Real PR comment delivery is idempotent: list issue comments, update the first CI Doctor comment whose body starts with the marker, otherwise create one. Human comments that include the marker later in the body are not treated as CI Doctor-owned comments.

## GitHub Action Boundary

`action.yml` points to `apps/action/dist/index.js`. The action supports two modes:

- `diagnose`: GitHub diagnosis that writes a markdown report to Step Summary, stdout, a file, or an explicit marked PR comment.
- `dry-run`: no GitHub API calls, only a command preview and safety summary.

`diagnose` mode reads:

- `GITHUB_REPOSITORY`
- `GITHUB_EVENT_PATH`
- `GITHUB_STEP_SUMMARY`
- `GITHUB_TOKEN`
- inputs for `repo`, `run-id`, `job-id`, `pr`, `repo-root`, and `output-file`

Repository resolution is explicit `repo` input, then `GITHUB_REPOSITORY`, then event defaults from `workflow_run.repository.full_name` or `repository.full_name`. For `workflow_run` events, the action uses `workflow_run.id` as the default run id and tries `workflow_run.pull_requests[0].number` as the default PR number. Explicit `run-id`, `job-id`, and `pr` inputs override event defaults. If no PR number is available, or if reading the PR diff fails because of permissions, fork restrictions, 403, or 404 responses, the action still diagnoses logs and marks the PR diff unavailable with a redacted reason.

`delivery=pr-comment` is explicit opt-in. It requires a PR number and comment write permission for the issue comments REST endpoints. When `GITHUB_STEP_SUMMARY` is available, the action writes a Step Summary copy before attempting the comment. Missing PR numbers and GitHub write failures fall back to Step Summary when possible; missing PR numbers without a Step Summary fallback fail clearly.

The action can call GitHub APIs only through `packages/github-client`: workflow job/log reads, PR diff reads, and the explicit issue-comment list/create/update upsert. It does not rerun workflows, call real LLM providers, create branches, create pull requests, push commits, or modify repository files.

## Release Packaging

The monorepo root remains `private: true`. The preview CLI package is `@ci-doctor/cli`, which exposes the `ci-doctor` bin from `apps/cli/dist/index.js`.

Workspace packages use `files` metadata so local pack checks include built `dist` files rather than source and test files.

The GitHub Action runtime is bundled into `apps/action/dist/index.js` during `pnpm build` so `action.yml` can run without installing workspace dependencies.

Local package check:

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```

`pnpm package-smoke` packs the workspace packages into `/private/tmp`, installs the packaged CLI from local tarballs in an isolated temporary directory, and runs fixture diagnosis without network access.
