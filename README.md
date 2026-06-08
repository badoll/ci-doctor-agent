# CI Doctor Agent

English | [中文](README_zh.md)

CI Doctor Agent is a safe diagnostic tool for failed GitHub Actions runs. It reads CI logs, pull request diffs, and optional local source context, redacts secrets, then prints a root-cause report for human review.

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
- Redact common secrets before context building, provider rendering, and report rendering
- Use a deterministic `mock` diagnosis provider with no real LLM calls
- Run Patch Guard checks for diff patterns that might weaken CI
- Run offline local and remote validation checks

## Safety Boundary

The current implementation does not:

- Call OpenAI, Anthropic, Gemini, or any other real LLM provider
- Generate or apply business-code patches automatically
- Create branches, commits, pull requests, tags, releases, or pushes
- Post pull request comments by default or from the CLI
- Rerun GitHub workflows
- Modify repository files, refs, branches, workflows, or PR metadata beyond the single marked comment when explicitly requested from the Action
- Skip tests, lower coverage, or hide CI failures

See [docs/safety.md](docs/safety.md) for the full safety boundary.

## Quick Start

```sh
pnpm install
pnpm build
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

Node.js 20+ is required for local development and validation.

## Documentation

- [Documentation Index](docs/index.md)
- [Getting Started](docs/getting-started.md)
- [GitHub Action](docs/github-action.md)
- [Safety Boundary](docs/safety.md)
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Remote CI](docs/remote-ci.md)

## Development

Run the standard local checks:

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
```

For the full local validation and package smoke workflow, see [docs/development.md](docs/development.md).

For remote validation in GitHub Actions, see [docs/remote-ci.md](docs/remote-ci.md).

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
docs/               public user and contributor documentation
```

## License

MIT
