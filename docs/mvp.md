# MVP and Release Readiness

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

## Phase 2B Read-only Repository Context

Phase 2B adds optional source snippets from a local checkout. The user must provide `--repo-root`; the tool does not fetch repository contents from GitHub. This keeps the context deterministic and locally inspectable while making diagnosis reports more useful.

The repository context is bounded by explicit budgets:

- maximum changed files
- maximum characters per file
- maximum total source context characters
- nearby line count around changed hunks

Missing files, skipped dependency/cache paths, binary files, and paths outside the repository root are recorded as bounded context findings instead of causing autonomous repair behavior. Snippets are redacted before entering FailureContextPack or markdown reports.

## Why No Real LLM Calls

Real LLM calls introduce provider configuration, API keys, latency, cost, nondeterminism, and secret-handling risk. Phase 1 uses a mock diagnosis provider so the redaction, parsing, context building, and reporting pipeline can be verified offline.

## Phase 2C Diagnosis Provider Boundary

Phase 2C keeps the mock provider as the only available provider while making the future provider boundary explicit. The CLI accepts `--provider mock`; unsupported provider names are rejected locally with clear errors.

The project can render deterministic model-ready context text, but that text remains local in Phase 2C. It is redacted before crossing the provider boundary, and tests prove raw fixture secrets do not appear in model-ready context output.

Real OpenAI, Anthropic, Gemini, or other LLM providers remain future opt-in work. They must not be required for build, test, typecheck, lint, or the local fixture demo.

## Phase 3 Report Delivery Design

Phase 3 adds the shape of future pull request comment delivery without posting anything. The reporter can render a redacted PR comment body, and `github-client` exposes dry-run/fake delivery clients for offline tests.

Dry-run and fake delivery results are marked `created: false`. A real posting mode is intentionally unavailable and fails locally. Future PR comment posting must be explicit opt-in work with token handling, permissions, rate limits, and human-review safety documented before use.

## Phase 4 Patch Proposal Guardrails

Phase 4 strengthens Patch Guard for future patch proposals without generating or applying patches. Patch proposals are treated as text for deterministic screening only.

Patch Guard can block proposal patterns that skip tests, focus tests, mark failures as expected, delete tests or workflows, remove quality steps, add CI bypass flags, or add test-skip flags for common ecosystems. It can also mark lint/typecheck suppression and suspicious coverage changes as warnings that need human review.

This keeps the project safe-by-default: guardrails can reject unsafe proposals before they are shown as viable, but CI Doctor still does not modify repositories or remote state.

## Pre-release Hardening

The release-preview hardening phase focuses on making the completed local tool usable and packageable without changing the safety boundary.

Included in this phase:

- CLI help, invalid-argument, unreadable-file, unsupported-provider, and JSON output coverage
- package metadata and `files` lists for workspace package pack checks
- a root `action.yml` and `apps/action` dry-run runner
- documentation that consistently describes current capabilities and non-capabilities

The GitHub Action dry-run runner prints a summary and command preview only. It does not fetch logs, post comments, rerun workflows, call LLM providers, create branches, commit changes, or modify repositories.

The monorepo root remains private. Release validation uses a local package artifact check such as:

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
```

This command creates a local tarball only and is not a publish step.

## MVP Completion Standard

The MVP is complete when:

- local fixture analysis prints a markdown CI Doctor Report
- `pnpm build`, `pnpm test`, and `pnpm typecheck` pass
- tests require no network, GitHub token, or LLM API key
- secrets are redacted before context and report output
- Patch Guard detects unsafe patterns that weaken CI

Phase 2A is complete when read-only GitHub analysis can select failed jobs by default, choose explicit jobs when requested, include bounded job metadata in context and reports, and fail with clear local errors for missing tokens, bad selections, or GitHub API read failures.

Phase 2B is complete when local and fake-GitHub analysis can opt into bounded local repository context, repository snippets are redacted, missing/skipped files are handled deterministically, and all tests remain offline.

Phase 2C is complete when provider selection defaults to mock, unsupported providers fail locally, model-ready context is deterministic and redacted, and no real LLM API key is required.

Phase 3 is complete when PR comment bodies can be rendered safely, dry-run/fake delivery is testable offline, real posting modes fail locally, and default CLI behavior remains no posting.

Phase 4 is complete when expanded Patch Guard rules and proposal-only summaries are covered by offline tests, unsafe CI-weakening proposals are blocked, safe changes are allowed, and no patch is generated or applied automatically.

Pre-release hardening is complete when package artifact checks include the CLI bin and built files, CLI UX tests cover help/error/output boundaries, the Action integration is dry-run only with offline tests, documentation is consistent, and all required local validation commands pass.
