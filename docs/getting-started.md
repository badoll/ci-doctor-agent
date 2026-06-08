# Getting Started

## Requirements

- Node.js 20 or newer
- pnpm 10.12.1 or compatible via Corepack

Install and build:

```sh
pnpm install
pnpm build
```

## Local Diagnosis

Analyze fixture logs and a unified diff as Markdown:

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

Include bounded local source context:

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --repo-root . \
  --format markdown
```

`--repo-root` reads only files referenced by the diff and uses explicit budgets for file count, per-file characters, total characters, and nearby lines. It does not scan the whole repository and does not modify files.

## Read-only GitHub Diagnosis

Analyze failed jobs from a workflow run and the matching PR diff:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --format markdown
```

Analyze one job log:

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --job-id 789 \
  --pr 456 \
  --format markdown
```

Real GitHub analysis requires an operator-provided `GITHUB_TOKEN` with read access to the repository, Actions jobs/logs, and PR metadata. The CLI path is read-only and does not post comments.

## Report Output

Markdown reports include:

- Summary
- Root Cause
- Evidence
- Suggested Fix
- Auto-fix Eligibility
- Risk
- Optional repository context
- Optional GitHub workflow/job metadata

Reports are redacted before rendering.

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
