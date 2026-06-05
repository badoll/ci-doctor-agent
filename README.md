# CI Doctor Agent

CI Doctor Agent is a focused local tool for diagnosing failed GitHub Actions runs. It reads CI logs, pull request diffs, and nearby repository context, then produces a clear root-cause report that a developer can review.

Phase 1 is an offline-first MVP. It analyzes local fixture logs and local fixture diffs only; it does not call GitHub, does not call an LLM provider, and does not modify repositories.

## Why Diagnosis First

The first useful job is to explain why CI failed. CI Doctor Agent is intentionally not a generic autonomous coding agent. It favors deterministic parsing, redaction, and evidence-backed reporting before any future patch proposal work.

## Safety Model

- Secrets are redacted before context building, model-ready text, or report rendering.
- Phase 1 makes no real GitHub API calls and requires no GitHub token.
- Phase 1 makes no real OpenAI, Anthropic, Gemini, or other LLM calls.
- Phase 1 never creates branches, commits, PR comments, or patches.
- The tool must not weaken CI to make a failure disappear.

## Local Demo

```sh
pnpm install
pnpm build
pnpm test
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
```

JSON output is also available:

```sh
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
```

## Phase 1 Scope

Included:

- TypeScript pnpm workspace
- offline CLI
- deterministic log parser
- secret redaction
- failure context builder
- mock diagnosis provider
- markdown report renderer
- heuristic patch guard
- local fixtures and Vitest coverage

Fixture logs currently cover pytest, Vitest/Jest, TypeScript, ESLint, dependency, build, and infrastructure-style failures.

Not included:

- live workflow log fetching
- live pull request comments
- real LLM calls
- automatic patch generation
- Docker sandboxing
- MCP integrations
- database storage
- web dashboard

## Future Roadmap

- Fetch GitHub Actions logs from a pull request.
- Build richer repository context around changed files.
- Add a real diagnosis provider behind strict redaction.
- Propose minimal patches only after human review.
- Run patch guard and verification before any suggested change.
- Post a pull request comment with the final diagnosis.

## Future GitHub Action Usage

Planned for a later phase:

```yaml
name: CI Doctor

on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]

jobs:
  diagnose:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: badoll/ci-doctor-agent@v1
        with:
          mode: diagnose
```

This example is future-facing only. The Phase 1 implementation does not post comments or call GitHub APIs.
