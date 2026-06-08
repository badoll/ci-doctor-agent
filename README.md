# CI Doctor Agent

English | [中文](README_zh.md)

CI Doctor Agent is a safe diagnostic tool for failed GitHub Actions runs. It reads CI logs, pull request diffs, and optional local source context, redacts secrets, then prints a root-cause report for a developer to review.

It is not a generic AI agent framework and it does not automatically fix code. Its job is to help developers answer:

- Why did CI fail?
- Which logs, files, or tests support that diagnosis?
- What should a human developer inspect next?

## Current Capabilities

- Analyze local CI logs and unified diffs
- Print Markdown or JSON diagnosis reports
- Read bounded source context from a local checkout
- Read GitHub Actions job logs and PR diffs through a read-only CLI path
- Run a safe GitHub Action diagnosis after failed workflows and write the report to GitHub Actions Step Summary
- Explicitly opt in to one idempotent PR diagnosis comment from the GitHub Action with `delivery=pr-comment`
- Redact common secrets before context building and report rendering
- Use a deterministic mock diagnosis provider with no real LLM calls
- Run Patch Guard checks for future patch proposals that might weaken CI
- Keep dry-run Action mode available for command previews and safety checks

## What It Does Not Do

CI Doctor Agent is diagnosis-first, human-in-the-loop, and safe-by-default.

The current implementation does not:

- Call OpenAI, Anthropic, Gemini, or any other real LLM provider
- Generate or apply business-code patches automatically
- Create branches, commits, pull requests, or pushes
- Post pull request comments by default or from the CLI
- Rerun GitHub workflows
- Modify repository files, refs, branches, workflows, or PR metadata beyond the single marked comment when explicitly requested
- Skip tests, lower coverage, or hide CI failures

## Install

```sh
pnpm install
pnpm build
```

Node.js 20+ is required for local development and validation.

## Local Usage

Analyze fixture logs and a PR diff as Markdown:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --format markdown
```

Print JSON:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --json
```

Include local source context:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --repo-root . \
  --format markdown
```

`--repo-root` reads only files referenced by the diff and uses explicit budgets for file count, per-file characters, total characters, and nearby lines. It does not scan the whole repository and does not modify files.

## Read-only GitHub Usage

Analyze failed jobs from a workflow run and the matching PR diff:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --format markdown
```

Select a job by exact name:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --job-name "test (3.11)"
```

Analyze one job log:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --job-id 789 \
  --pr 456 \
  --format markdown
```

Include all jobs:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --all-jobs
```

Real read-only GitHub analysis requires a `GITHUB_TOKEN` with read access to the repository, Actions jobs/logs, and PR metadata. GitHub API calls are isolated in `packages/github-client`; tests do not require tokens or network access.

## Report Output

Markdown reports include:

- Root Cause
- Evidence
- Suggested Fix
- Auto-fix Eligibility
- Risk
- Optional repository context
- Optional GitHub workflow/job metadata

Output is redacted again before rendering.

## Diagnosis Provider

The only available provider is `mock`:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --provider mock \
  --format markdown
```

Unsupported providers fail locally without external calls:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --provider openai \
  --format markdown
```

## GitHub Action

The repository includes `action.yml` for safe diagnosis in GitHub Actions. In `diagnose` mode, the Action reads failed workflow job logs and, when a PR number is available, the matching PR diff. It renders the Markdown report to GitHub Actions Step Summary by default.

For the fuller pre-release Action checklist, including permissions, runtime smoke checks, and fallback behavior, see [docs/action-release-readiness.md](docs/action-release-readiness.md).

```yaml
name: CI Doctor

on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]

permissions:
  actions: read
  contents: read
  pull-requests: read

jobs:
  diagnose:
    if: ${{ github.event.workflow_run.conclusion == 'failure' }}
    runs-on: ubuntu-latest
    steps:
      - uses: badoll/ci-doctor-agent@v0.1.0
        env:
          GITHUB_TOKEN: ${{ github.token }}
        with:
          mode: diagnose
          delivery: step-summary
          provider: mock
```

Repository resolution is `repo` input, then `GITHUB_REPOSITORY`, then workflow event defaults. For `workflow_run` events, CI Doctor reads `workflow_run.id` automatically and tries `workflow_run.pull_requests[0].number` for the PR diff. Explicit `run-id`, `job-id`, and `pr` inputs override event values.

Manual diagnosis with explicit IDs:

```yaml
- uses: badoll/ci-doctor-agent@v0.1.0
  env:
    GITHUB_TOKEN: ${{ github.token }}
  with:
    mode: diagnose
    delivery: step-summary
    provider: mock
    repo: owner/repo
    run-id: "123"
    pr: "456"
```

To explicitly upsert a PR comment, set `delivery: pr-comment` and grant comment write permission. CI Doctor uses the issue comments REST endpoints, so `issues: write` is required for the comment upsert; `pull-requests: read` is still used for PR diff reading. The comment body is rendered from the redacted Markdown report, starts with the fixed marker `<!-- ci-doctor-agent:diagnosis-report -->`, and is created or updated idempotently so repeated runs do not spam the PR. Existing comments are updated only when that marker appears at the start of the comment body; human comments that merely quote the marker are left untouched.

```yaml
permissions:
  actions: read
  contents: read
  pull-requests: read
  issues: write

steps:
  - uses: badoll/ci-doctor-agent@v0.1.0
    env:
      GITHUB_TOKEN: ${{ github.token }}
    with:
      mode: diagnose
      delivery: pr-comment
      provider: mock
```

For `delivery=pr-comment`, CI Doctor also writes a Step Summary copy when `GITHUB_STEP_SUMMARY` is available. If a PR diff cannot be read because of permissions, fork restrictions, 403, or 404 responses, diagnosis continues from logs and the report marks the PR diff unavailable with a redacted reason. If no PR number is available, or GitHub refuses the comment write, the Action reports that the PR comment is unavailable and safely falls back to Step Summary when possible. If no Step Summary fallback exists for a missing PR number, the Action fails clearly.

Supported delivery targets are `step-summary`, `stdout`, `file`, and explicit `pr-comment`; `output-file` can also write a report copy. The Action does not rerun workflows, create branches, create pull requests, push commits, modify repository files, or call real LLM providers.

Permission summary:

| Delivery | Required permissions |
| --- | --- |
| `step-summary` | `actions: read`, `contents: read`, `pull-requests: read` |
| `pr-comment` | `actions: read`, `contents: read`, `pull-requests: read`, `issues: write` |

Fork PR restrictions, insufficient permissions, and GitHub 403/404 write responses make PR comments unavailable; when Step Summary is available, CI Doctor falls back there instead of attempting any other remote write.

Dry-run mode remains available:

```yaml
- uses: badoll/ci-doctor-agent@v0.1.0
  with:
    mode: dry-run
    delivery: stdout
    provider: mock
    repo: owner/repo
    run-id: "123"
    pr: "456"
```

## Patch Guard

Patch Guard checks diff text for unsafe patterns that weaken CI. It does not generate, apply, or commit patches.

It detects patterns such as:

- `test.skip`, `it.skip`, `describe.skip`
- focused tests such as `.only`
- `pytest.mark.skip` and `pytest.mark.xfail`
- `continue-on-error: true`
- `|| true` in test, lint, build, or typecheck commands
- deleted test or workflow files
- removed CI quality steps
- obvious coverage threshold lowering
- lint/typecheck suppression comments

## Local Validation

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
pnpm test -- apps/action/src/index.test.ts
pnpm test -- packages/github-client/src/index.test.ts
pnpm test -- packages/reporter/src/pr-comment.test.ts
pnpm test -- apps/cli/src/index.test.ts
pnpm test -- packages/patch-guard/src/index.test.ts
```

Local package artifact check:

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```

These checks create local tarballs only. `pnpm package-smoke` packs the workspace packages into `/private/tmp`, installs the CLI from local tarballs in an isolated temporary directory, and runs fixture diagnosis without network access. It does not publish.

## Project Structure

```text
apps/
  cli/              CLI entrypoint
  action/           safe GitHub Action diagnosis runner
packages/
  core/             shared domain types
  log-parser/       log parsing and secret redaction
  context-builder/  failure context pack construction
  agent-core/       diagnosis provider boundary and mock provider
  reporter/         markdown and PR-comment-style rendering
  patch-guard/      unsafe diff detection
  github-client/    GitHub ingestion and explicit PR comment upsert boundary
examples/fixtures/  offline logs and diffs for tests and demos
docs/               architecture and safety notes
```

## Roadmap

- More stable CLI UX and JSON output contracts
- Stronger package provenance and release metadata checks
- Stronger GitHub Action workflow fixtures
- Explicit opt-in design for real LLM providers
- Human-reviewed patch proposal workflows
