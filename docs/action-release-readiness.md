# GitHub Action Release Readiness

This checklist covers the safe GitHub Action behavior that should be ready before publishing an Action release. It does not publish, tag, push, or create a release.

## Supported Action Usage

Default delivery is `step-summary`. This writes the redacted Markdown diagnosis to GitHub Actions Step Summary and does not post a PR comment.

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
          provider: mock
```

PR comments require explicit `delivery: pr-comment` and `issues: write`. The Action upserts one issue comment whose body starts with the fixed marker `<!-- ci-doctor-agent:diagnosis-report -->`.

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

Dry-run mode prints a command preview and safety summary. It makes no GitHub API calls.

```yaml
steps:
  - uses: badoll/ci-doctor-agent@v0.1.0
    with:
      mode: dry-run
      delivery: stdout
      provider: mock
      repo: owner/repo
      run-id: "123"
      pr: "456"
```

## Event Defaults

Repository resolution is:

1. explicit `repo` input
2. `GITHUB_REPOSITORY`
3. workflow event defaults

For `workflow_run` events, CI Doctor reads these event defaults:

- repository: `workflow_run.repository.full_name`, then `repository.full_name`
- run id: `workflow_run.id`, then `workflow_run.run_id`
- PR number: first positive `workflow_run.pull_requests[0].number`

Explicit inputs override event defaults:

- `repo` overrides `GITHUB_REPOSITORY` and event defaults
- `run-id` overrides `workflow_run.id`
- `job-id` selects one job log and overrides run selection
- `pr` overrides the workflow event PR number

If no PR number is available, diagnosis still runs from workflow logs and the report marks the PR diff unavailable.

## Permission Matrix

| Mode and delivery | `actions: read` | `contents: read` | `pull-requests: read` | `issues: write` | Token required |
| --- | --- | --- | --- | --- | --- |
| `diagnose`, default `step-summary` | Required for workflow jobs and logs | Recommended for standard Action workflows and local checkout context | Required when a PR diff is available | Not used | Yes |
| `diagnose`, explicit `pr-comment` | Required for workflow jobs and logs | Recommended for standard Action workflows and local checkout context | Required when a PR diff is available | Required for issue-comment list/create/update | Yes |
| `dry-run` | Not used | Not used | Not used | Not used | No |

The PR comment path uses GitHub issue-comment REST endpoints because GitHub represents PR comments in that API. That is why `issues: write` is required for `delivery=pr-comment`.

## Fallback Behavior

- Default `step-summary` does not post comments.
- `delivery=pr-comment` writes a Step Summary copy first when `GITHUB_STEP_SUMMARY` is available.
- If `delivery=pr-comment` has no PR number, the Action falls back to Step Summary when possible.
- If no PR number is available and no Step Summary fallback exists, the Action fails clearly.
- If PR diff reading fails because of permissions, fork restrictions, 403, or 404 responses, diagnosis continues from logs and the report marks the PR diff unavailable with a redacted reason.
- If GitHub refuses comment writes because of fork PR restrictions, insufficient permissions, 403, or 404 responses, the Action reports the comment as unavailable and falls back to Step Summary when possible.
- GitHub API error messages are redacted before they are written to stdout or Step Summary.

## Safety Boundary

The Action may:

- read workflow jobs and logs
- read a pull request diff when a PR number is available, or mark it unavailable without failing diagnosis when the read is refused
- write Step Summary, stdout, or a configured local output file
- explicitly upsert one marked PR diagnosis comment when `delivery=pr-comment`

The Action must not:

- call real LLM providers
- rerun workflows
- generate or apply patches
- create branches, commits, pull requests, tags, or releases
- push commits or update refs
- modify repository files, workflows, PR metadata, or remote repository state beyond the one marked PR comment
- post PR comments by default
- post PR comments from the CLI

## Local Validation

Run the standard local checks before committing release-readiness changes:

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
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```

Unsupported real providers should fail locally without external calls:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --provider openai --format markdown
```

## Action Runtime Checks

The bundled Action runtime must be present after `pnpm build`:

```sh
test -f apps/action/dist/index.js
```

`action.yml` must point to that runtime:

```yaml
runs:
  using: node20
  main: apps/action/dist/index.js
```

The bundled runtime should start in dry-run mode without installing workspace dependencies:

```sh
INPUT_MODE=dry-run INPUT_DELIVERY=stdout INPUT_PROVIDER=mock INPUT_REPO=owner/repo INPUT_RUN_ID=123 INPUT_PR=456 node apps/action/dist/index.js
```

The bundled runtime should reject unsupported providers before any GitHub API work:

```sh
INPUT_MODE=dry-run INPUT_PROVIDER=openai node apps/action/dist/index.js
```

That command is expected to exit non-zero with a clear provider error.

## Isolated Package Smoke

The package smoke check is local and deterministic:

```sh
pnpm package-smoke
```

It packs the workspace packages into `/private/tmp`, installs the packaged CLI from local tarballs in an isolated temporary directory, and runs fixture diagnosis without network access. It does not publish, tag, push, or create a release.

## Release Gate

Before release, confirm:

- `git diff` contains only intentional docs, tests, or release-readiness changes.
- No secrets, tokens, API keys, or credentials appear in docs, tests, fixtures, reports, stdout expectations, or bundled output.
- `action.yml` still uses `node20` and `apps/action/dist/index.js`.
- Default Action inputs remain `provider=mock` and `delivery=step-summary`.
- `delivery=pr-comment` remains explicit opt-in.
- Existing PR comments are updated only when the CI Doctor marker is at the start of the comment body.
- Real GitHub write APIs remain isolated to `packages/github-client`.
- CLI real PR comment posting remains unavailable.
- No push, tag, release, workflow rerun, branch creation, PR creation, ref update, or repository file modification is performed as part of readiness.
