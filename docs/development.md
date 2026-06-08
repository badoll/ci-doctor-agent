# Development

Use these checks when changing CI Doctor Agent locally. They do not require provider API keys and should remain offline and deterministic except for package installation.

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

Unsupported real providers should fail locally without external calls:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --provider openai --format markdown
```

That command is expected to exit non-zero with a clear provider error.

## Package Smoke

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```

These checks create local tarballs only. `pnpm package-smoke` packs the workspace packages into `/private/tmp`, installs the CLI from local tarballs in an isolated temporary directory, and runs fixture diagnosis without network access. It does not publish.

## Action Runtime Checks

The bundled Action runtime must be present after `pnpm build`:

```sh
test -f apps/action/dist/index.js
```

`action.yml` must point to that runtime:

```yaml
runs:
  using: node24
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

## Remote CI

Use [Remote CI](remote-ci.md) to run the same validation checks in GitHub Actions.

Before an external beta release, require:

- latest local validation is green
- latest `Full CI` pull request or `main` run is green
- sandbox Action validation is green for `delivery=step-summary`
- sandbox Action validation is green for explicit `delivery=pr-comment`
- sandbox Action validation covers PR diff unavailable fallback

Do not push tags or create releases until those checks have been reviewed.
