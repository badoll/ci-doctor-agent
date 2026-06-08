# GitHub Action

The repository includes `action.yml` for safe diagnosis in GitHub Actions. In `diagnose` mode, the Action reads failed workflow job logs and, when a PR number is available, tries to read the matching PR diff. It writes the Markdown report to GitHub Actions Step Summary by default.

## Default Step Summary Delivery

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

## Event Defaults

Repository resolution is:

1. explicit `repo` input
2. `GITHUB_REPOSITORY`
3. workflow event defaults

For `workflow_run` events, CI Doctor reads these event defaults:

- repository: `workflow_run.repository.full_name`, then `repository.full_name`
- run id: `workflow_run.id`, then `workflow_run.run_id`
- PR number: first positive `workflow_run.pull_requests[0].number`

Explicit `run-id`, `job-id`, and `pr` inputs override event defaults.

If no PR number is available, or if reading the PR diff fails because of permissions, fork restrictions, 403, or 404 responses, diagnosis still runs from workflow logs and marks the PR diff unavailable with a redacted reason.

## Manual Diagnosis With Explicit IDs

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

## Explicit PR Comment Delivery

PR comments require explicit `delivery: pr-comment` and `issues: write`. CI Doctor uses the issue comments REST endpoints, while PR diff reading still uses `pull-requests: read`.

The PR comment body is rendered from the redacted Markdown report and starts with:

```text
<!-- ci-doctor-agent:diagnosis-report -->
```

Existing comments are updated only when that marker appears at the start of the comment body. Human comments that merely quote the marker are left untouched.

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

For `delivery=pr-comment`, CI Doctor also writes a Step Summary copy when `GITHUB_STEP_SUMMARY` is available. If no PR number is available, or GitHub refuses the comment write, the Action reports that the PR comment is unavailable and safely falls back to Step Summary when possible.

## Dry Run

Dry-run mode prints a command preview and safety summary. It makes no GitHub API calls.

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

## Permissions

| Delivery | Required permissions |
| --- | --- |
| `step-summary` | `actions: read`, `contents: read`, `pull-requests: read` |
| `pr-comment` | `actions: read`, `contents: read`, `pull-requests: read`, `issues: write` |

The Action does not rerun workflows, create branches, create pull requests, push commits, modify repository files, update refs, or call real LLM providers.
