# Remote CI

This project includes a GitHub Actions workflow at `.github/workflows/ci.yml` for full remote validation. It runs the same offline gates used locally and does not require API keys or real provider credentials.

## What It Runs

The `Full CI` workflow runs on `pull_request`, `push` to `main`, and manual `workflow_dispatch`.

It checks:

- dependency installation with the pinned pnpm version
- `pnpm build`
- `pnpm test`
- `pnpm typecheck`
- `pnpm lint`
- Markdown and JSON fixture diagnosis
- unsupported provider local failure
- isolated packaged CLI smoke with local tarballs
- bundled Action runtime existence
- bundled Action dry-run startup
- bundled Action unsupported-provider rejection

The workflow uses only `contents: read`. It does not call real LLM providers, post PR comments, rerun workflows, push commits, create branches, create pull requests, tag releases, update refs, or modify repository files.

## Run It On A Pull Request

Use this when validating a change before merge:

```sh
git status
git push origin HEAD
```

Then open a pull request for that branch in GitHub. The `Full CI` check starts automatically under the PR checks tab.

If you are adding the workflow file for the first time, pull request CI is the most reliable first run. GitHub usually exposes `workflow_dispatch` only after the workflow file exists on the default branch.

## Run It On Main

After a pull request is merged, `Full CI` runs again on `main` because the workflow listens to pushes to `main`.

Use the GitHub repository page:

1. Open the repository in GitHub.
2. Go to Actions.
3. Select `Full CI`.
4. Confirm the latest `main` run is green.

## Run It Manually

After `.github/workflows/ci.yml` exists on the default branch, manual runs are available:

1. Open the repository in GitHub.
2. Go to Actions.
3. Select `Full CI`.
4. Choose `Run workflow`.
5. Select the branch and start the run.

The manual run does not need extra secrets.

## Before Publishing

Before publishing a release, require:

- latest local validation is green
- latest `Full CI` pull request or `main` run is green
- sandbox Action validation is green for `delivery=step-summary`
- sandbox Action validation is green for explicit `delivery=pr-comment`
- sandbox Action validation covers PR diff unavailable fallback

Do not push tags or create releases until those checks have been reviewed.
