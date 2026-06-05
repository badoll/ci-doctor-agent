# Phase 1 MVP

Phase 1 is offline-first because the project needs a small, inspectable foundation before adding external systems. A developer should be able to install dependencies, run tests, and diagnose fixture failures without tokens, secrets, network calls during tests, or hosted services.

## Why No Real GitHub Calls

GitHub integration adds authentication, API failures, rate limits, event-shape complexity, and PR comment behavior. Those are important later, but they are not needed to prove the core diagnosis workflow. Phase 1 uses local logs and diffs so failures are deterministic and easy to test.

## Why No Real LLM Calls

Real LLM calls introduce provider configuration, API keys, latency, cost, nondeterminism, and secret-handling risk. Phase 1 uses a mock diagnosis provider so the redaction, parsing, context building, and reporting pipeline can be verified offline.

## MVP Completion Standard

The MVP is complete when:

- local fixture analysis prints a markdown CI Doctor Report
- `pnpm build`, `pnpm test`, and `pnpm typecheck` pass
- tests require no network, GitHub token, or LLM API key
- secrets are redacted before context and report output
- Patch Guard detects unsafe patterns that weaken CI
