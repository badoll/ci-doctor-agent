# Phase 1 MVP

Phase 1 is offline-first because the project needs a small, inspectable foundation before adding external systems. A developer should be able to install dependencies, run tests, and diagnose fixture failures without tokens, secrets, network calls during tests, or hosted services.

## Why Phase 1 Had No Real GitHub Calls

GitHub integration adds authentication, API failures, rate limits, event-shape complexity, and PR comment behavior. Those are important later, but they are not needed to prove the core diagnosis workflow. Phase 1 uses local logs and diffs so failures are deterministic and easy to test.

## Phase 2A Read-only GitHub Ingestion

Phase 2A adds a narrow read-only GitHub path for workflow logs, workflow job metadata, and pull request diffs. This does not change the diagnosis-first MVP boundary:

- local fixture analysis still requires no GitHub token
- real GitHub network calls stay isolated in `packages/github-client`
- tests use fake clients or injected fetch implementations and remain offline
- selected job metadata is bounded before entering context or reports
- reports remain human-facing diagnosis output, not automated repository actions
- the tool still does not post comments, rerun workflows, create branches, create commits, or modify repositories

## Why No Real LLM Calls

Real LLM calls introduce provider configuration, API keys, latency, cost, nondeterminism, and secret-handling risk. Phase 1 uses a mock diagnosis provider so the redaction, parsing, context building, and reporting pipeline can be verified offline.

## MVP Completion Standard

The MVP is complete when:

- local fixture analysis prints a markdown CI Doctor Report
- `pnpm build`, `pnpm test`, and `pnpm typecheck` pass
- tests require no network, GitHub token, or LLM API key
- secrets are redacted before context and report output
- Patch Guard detects unsafe patterns that weaken CI

Phase 2A is complete when read-only GitHub analysis can select failed jobs by default, choose explicit jobs when requested, include bounded job metadata in context and reports, and fail with clear local errors for missing tokens, bad selections, or GitHub API read failures.
