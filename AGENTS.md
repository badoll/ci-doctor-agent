# AGENTS.md

## Project Name

ci-doctor-agent

## Project Mission

CI Doctor Agent is a focused AI agent for diagnosing failed GitHub Actions runs.

It is not a generic AI agent framework. It is a practical developer workflow tool that reads failed CI logs, pull request diffs, and relevant repository context, then produces a clear root-cause report.

Future versions may propose minimal patches, but the default product philosophy is diagnosis-first, human-in-the-loop, and safe-by-default.

## Target User

The target user is a backend developer or engineering team using GitHub Actions who wants to reduce the time spent debugging failed CI runs on pull requests.

The project should be useful for real development teams, not just a demo chatbot.

## Goal Mode Phase Ledger

This repository is being advanced in goal mode. Each phase must stay diagnosis-first, human-in-the-loop, and safe-by-default. The local fixture command must remain usable throughout:

pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

### Current Phase: Pre-release Hardening / Release Readiness

This phase prepares CI Doctor Agent for a first release or preview release as a usable safe diagnosis tool.

#### Phase Goal

Complete remaining local release-readiness work across package artifacts, CLI UX, dry-run GitHub Action integration, documentation consistency, final validation, and local commit hygiene while preserving diagnosis-first, human-in-the-loop, and safe-by-default behavior.

#### Allowed Work

- Strengthen npm/package release readiness without publishing.
- Confirm CLI bin entrypoints, shebangs, help text, error messages, exit behavior, markdown output, and JSON output.
- Add offline CLI UX tests for help, invalid arguments, unreadable files, unsupported providers, JSON shape, and dry-run boundaries.
- Add a minimal GitHub Action dry-run integration and documentation entrypoint that does not post, rerun, or modify remote state.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md for release-preview consistency.
- Run local validation commands and local package artifact checks.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not push.
- Do not create pull requests.
- Do not publish npm packages or real release artifacts.
- Do not call OpenAI, Anthropic, Gemini, or any other LLM provider.
- Do not post real pull request comments.
- Do not rerun workflows.
- Do not generate, apply, commit, push, or present business-code patches as product behavior.
- Do not create remote branches or modify remote repositories.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.
- Do not introduce build, test, typecheck, or lint requirements that need tokens or API keys.

#### Definition of Done

- CLI packaging is release-preview ready: package metadata, files lists, and bin entrypoints are locally pack-checkable.
- CLI UX tests cover help, invalid arguments, unreadable files, unsupported providers, JSON output shape, and safe dry-run boundaries.
- The GitHub Action integration is dry-run only and covered by offline tests.
- Documentation consistently describes current capabilities, prohibited behavior, real read-only GitHub parameters, and future roadmap boundaries.
- Required validation commands pass.
- A local commit records the completed phase.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --provider openai --format markdown
  - Expected: local failure with a clear unsupported-provider message and no external call.
- pnpm test -- packages/patch-guard/src/index.test.ts
- pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check

#### Phase Completion Record

Implemented capabilities:

- Root package metadata now identifies the workspace as a private release-preview monorepo.
- Workspace packages have release metadata and files lists for local pack checks.
- `@ci-doctor/cli` exposes the `ci-doctor` bin from built dist output.
- CLI help text describes local diagnosis and read-only GitHub diagnosis without posting.
- Offline CLI UX tests cover help, invalid args, unreadable files, unsupported providers, and JSON output shape.
- A root `action.yml` and `apps/action` dry-run runner provide a safe GitHub Action release-preview boundary.
- The Action runtime entrypoint is available as `apps/action/dist/index.js` so `action.yml` does not point at a missing build artifact.
- Offline Action tests prove dry-run summaries do not post, rerun workflows, call LLM providers, or modify repositories.
- README.md, docs/architecture.md, docs/mvp.md, and AGENTS.md describe release-readiness scope consistently.

Still not implemented:

- No npm publish or real release publication.
- No real pull request comment posting.
- No workflow reruns.
- No real LLM provider calls.
- No automatic patch generation or application.
- No branch, commit, push, pull request, or remote repository modification as product behavior.

Safety boundary:

- The project remains diagnosis-first and human-in-the-loop.
- Local fixture analysis remains token-free and offline.
- Real GitHub usage is read-only and requires explicit `GITHUB_TOKEN` by the operator.
- The GitHub Action path is dry-run only.
- Patch Guard evaluates proposal text only and does not modify files.

### Completed Phase: Phase 4 Patch Proposal Guardrails

Phase 4 is a proposal-only patch guardrails phase.

#### Phase Goal

Strengthen Patch Guard so future patch proposals are screened for CI-weakening behavior before any human sees them, while the product still does not generate, apply, commit, push, or post patches automatically.

#### Allowed Work

- Expand heuristic Patch Guard rules for unsafe test, lint, typecheck, build, and coverage bypasses.
- Add proposal-only safety types or helpers that summarize guard findings without applying patches.
- Add offline Vitest tests for additional unsafe patch patterns.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md.
- Run local validation commands.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not generate business-code patches as product output.
- Do not apply patches to the repository as product behavior.
- Do not create branches, commits, pushes, or pull requests as product behavior.
- Do not post pull request comments.
- Do not rerun workflows.
- Do not call LLM providers.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.

#### Definition of Done

- Patch Guard detects additional unsafe patterns that weaken tests, CI, or coverage.
- Guard findings remain deterministic, offline, and line-based.
- A proposal-only guard summary exists without applying patches.
- Tests cover added unsafe patterns and safe-patch non-findings.
- Documentation states patch proposals are future/human-reviewed only and never auto-applied.
- Required validation commands pass.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

#### Phase Completion Record

Implemented capabilities:

- Patch Guard detects focused JavaScript tests, pytest xfail markers, lint suppressions, TypeScript suppressions, pass-with-no-tests flags, pytest ignore/collection bypasses, Maven/Gradle test skip flags, and deleted workflow files.
- `evaluatePatchProposal` summarizes guard outcomes as allowed, needs_review, or blocked without applying patches.
- Offline tests cover additional unsafe patch patterns and safe proposal non-findings.
- README.md, docs/architecture.md, and docs/mvp.md describe patch proposals as future/human-reviewed only.

Still not implemented:

- No automatic patch generation.
- No automatic patch application.
- No branch, commit, push, pull request, or remote modification as product behavior.
- No PR comment posting.
- No workflow reruns.
- No LLM provider calls.

Safety boundary:

- Phase 4 remains proposal-only and guard-first.
- Patch Guard evaluates diff text only and does not modify files.
- Unsafe CI-weakening proposals are blocked before any future patch workflow could treat them as viable.
- Human review remains required for any future patch proposal.

### Completed Phase: Phase 3 Report Delivery Design

Phase 3 is a dry-run report delivery boundary phase.

#### Phase Goal

Design the pull request comment rendering and delivery client boundary so CI Doctor can prepare a safe human-readable report for future posting, while default behavior remains no posting and all tests stay offline.

#### Allowed Work

- Add a PR comment renderer that reuses the redacted markdown report.
- Add delivery types and dry-run/fake clients for offline tests.
- Add CLI options for delivery mode only if the default remains non-posting and unsupported real post modes fail locally.
- Add offline Vitest tests for dry-run rendering, fake delivery recording, and unsupported post behavior.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md.
- Run local validation commands.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not post real pull request comments.
- Do not add a real GitHub PR comment POST call.
- Do not require GitHub tokens for local fixture analysis or tests.
- Do not rerun workflows.
- Do not call LLM providers.
- Do not generate or apply patches.
- Do not create branches, commits, pushes, or pull requests as product behavior.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.

#### Definition of Done

- A PR comment renderer exists and uses redacted report content.
- Delivery client boundaries exist for dry-run/fake use only.
- Default CLI behavior remains stdout report rendering and no posting.
- Unsupported real posting modes fail locally with clear errors.
- Offline tests prove dry-run/fake delivery behavior without network calls.
- Documentation describes future PR comment posting as planned opt-in only.
- Required validation commands pass.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

#### Phase Completion Record

Implemented capabilities:

- reporter can render a PR comment body from the already redacted markdown diagnosis report.
- The PR comment body includes a marker and human-review/no-modification safety footer.
- github-client exposes a PullRequestCommentClient boundary with dry-run and fake implementations.
- Dry-run and fake delivery return `created: false` and never call GitHub.
- Unsupported real posting modes fail locally with a clear Phase 3 error.
- Offline tests cover PR comment redaction, dry-run delivery, fake delivery recording, and unsupported post behavior.
- README.md, docs/architecture.md, and docs/mvp.md describe real PR comment posting as future opt-in work only.

Still not implemented:

- No real pull request comment posting.
- No GitHub comment POST endpoint.
- No token requirement for delivery tests.
- No workflow reruns.
- No LLM provider calls.
- No patch generation or patch application.

Safety boundary:

- Phase 3 remains diagnosis-first and human-in-the-loop.
- Default CLI behavior remains stdout rendering and no posting.
- Delivery clients are dry-run/fake only.
- Real posting requires a future explicit opt-in implementation and is not executable in this phase.

### Completed Phase: Phase 2C Diagnosis Provider Boundary

Phase 2C is a provider-boundary and model-ready context phase.

#### Phase Goal

Make the diagnosis provider boundary explicit and safe so the mock provider remains the default, model-ready context is deterministically redacted, and any future real LLM provider must be explicitly opted into without being required for build, test, or local diagnosis.

#### Allowed Work

- Refine the DiagnosisProvider interface and provider selection helpers.
- Add deterministic model-ready context rendering after redaction.
- Add disabled-by-default placeholder boundaries for future real providers.
- Add CLI options that select only supported offline providers by default.
- Add offline Vitest tests for provider selection, redaction, and unsupported provider errors.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md.
- Run local validation commands.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not call OpenAI, Anthropic, Gemini, or any other LLM provider.
- Do not require API keys for build, test, typecheck, lint, or local diagnosis.
- Do not send logs, diffs, repository snippets, or secrets outside the local process.
- Do not make network calls from agent-core.
- Do not post pull request comments.
- Do not generate or apply patches.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.

#### Definition of Done

- MockDiagnosisProvider remains the default provider for CLI analysis.
- Provider selection is explicit and rejects unsupported providers with clear local errors.
- Model-ready context rendering is deterministic and redacted.
- Tests prove raw secrets do not appear in model-ready context text.
- No real provider or API key is required to build, test, or run the local fixture command.
- Documentation describes real LLM providers as future, opt-in work only.
- Required validation commands pass.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

#### Phase Completion Record

Implemented capabilities:

- agent-core exposes an explicit provider factory with mock as the default and only available provider.
- Unsupported provider names fail locally with clear Phase 2C errors.
- The CLI accepts `--provider mock` and rejects unavailable providers without external calls.
- agent-core can render deterministic model-ready context text from FailureContextPack.
- Model-ready context rendering redacts logs, signals, diffs, workflow metadata, and repository snippets before provider use.
- Offline tests prove raw fixture secrets do not appear in model-ready context output.
- README.md, docs/architecture.md, and docs/mvp.md describe real LLM providers as future opt-in work only.

Still not implemented:

- No real OpenAI, Anthropic, Gemini, or other LLM provider.
- No LLM SDK dependencies.
- No API key requirement.
- No provider network calls.
- No PR comment posting.
- No patch generation or patch application.

Safety boundary:

- Phase 2C remains diagnosis-only and human-in-the-loop.
- MockDiagnosisProvider remains the default and only executable provider.
- Model-ready context remains local and redacted.
- Build, test, typecheck, lint, and fixture analysis require no LLM API key.

### Completed Phase: Phase 2B Read-only Repository Context

Phase 2B is a bounded local repository context phase.

#### Phase Goal

Add deterministic, read-only repository context around changed files so diagnosis reports can reference nearby source snippets without modifying code, generating patches, calling networks, or weakening CI.

#### Allowed Work

- Read local repository files referenced by pull request diffs.
- Add bounded repository context types and small helper functions.
- Add local CLI options for repository root and source-context budgets.
- Use fake/local repository fixtures in offline tests.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md.
- Run local validation commands.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not modify source files as product behavior.
- Do not generate patches or patch suggestions.
- Do not post pull request comments.
- Do not call real GitHub APIs from repository context code.
- Do not call LLM providers.
- Do not send repository snippets or secrets outside the local process.
- Do not read unbounded repository trees.
- Do not include binary files, oversized files, node_modules, .git, or other dependency/cache directories in context.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.

#### Definition of Done

- FailureContextPack can include bounded repository snippets for changed files.
- Repository context is read-only, deterministic, and budgeted by explicit limits.
- Secret redaction runs before repository snippets are stored in context or rendered in reports.
- CLI local analysis can opt into repository context using a local repo root.
- GitHub analysis can use a local checkout path for source context while GitHub network calls remain isolated in packages/github-client.
- Offline tests cover changed-file source context, budget truncation, missing-file behavior, and redaction.
- Documentation describes Phase 2B as read-only context gathering only.
- Required validation commands pass.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

#### Phase Completion Record

Implemented capabilities:

- FailureContextPack can include bounded repository context for changed files.
- context-builder can read local checkout files around unified-diff hunks using explicit budgets.
- Repository snippets are redacted before storage in context and before markdown rendering.
- Missing files, binary files, dependency/cache paths, path traversal, and budget exhaustion are recorded without autonomous repair behavior.
- The local CLI and read-only GitHub CLI can opt into repository context with `--repo-root`.
- Offline tests cover changed-file source context, redaction, truncation, missing files, path traversal skip, local CLI context, and fake GitHub context.
- README.md, docs/architecture.md, and docs/mvp.md describe Phase 2B as read-only local context gathering.

Still not implemented:

- No source fetching from GitHub for repository context.
- No PR comment posting.
- No workflow reruns.
- No real LLM provider calls.
- No patch generation, patch application, or automated code modification.
- No branch, commit, push, or pull request automation as product behavior.

Safety boundary:

- Phase 2B remains diagnosis-only and read-only.
- Repository context requires explicit local `--repo-root` opt-in.
- Repository root paths are not stored in FailureContextPack or rendered in reports.
- Repository snippets are bounded by file count, per-file characters, total characters, and nearby line count.
- Secrets are redacted before context construction and report rendering.

### Completed Phase: Phase 2A Completion

Phase 2A is a read-only GitHub ingestion completion phase.

#### Phase Goal

Finish the existing Phase 2A work so GitHub workflow job metadata is carried into context and reports, GitHub API failures are easier to understand, job selection behavior is covered by deterministic tests, and documentation accurately describes the read-only safety boundary.

#### Allowed Work

- Read local files, fixture logs, fixture diffs, and existing repository code.
- Extend TypeScript domain types for bounded GitHub job metadata.
- Improve the read-only GitHub client and CLI error surfaces.
- Add or update offline Vitest tests using fake clients or injected fetch implementations.
- Update README.md, docs/architecture.md, docs/mvp.md, and this AGENTS.md.
- Run local validation commands.
- Commit the completed phase locally after validation passes.

#### Prohibited Work

- Do not post pull request comments.
- Do not rerun workflows.
- Do not create branches, push, open pull requests, or modify remote repositories.
- Do not call LLM providers.
- Do not send secrets outside the local process.
- Do not generate or apply code patches as product output.
- Do not weaken CI, skip tests, lower coverage thresholds, or hide failures.
- Do not perform real GitHub network calls during tests.

#### Definition of Done

- GitHub job metadata appears in FailureContextPack for read-only GitHub analysis.
- Markdown reports show bounded GitHub job metadata when available.
- GitHub API errors include the target resource, status, and useful response details without exposing tokens.
- Job selection has offline tests for default failed-job selection, explicit job-name selection, all-jobs selection, and invalid selections.
- README.md, docs/architecture.md, and docs/mvp.md describe Phase 2A accurately.
- Safety boundaries remain diagnosis-only and read-only.
- Required validation commands pass.

#### Required Validation Commands

- pnpm build
- pnpm test
- pnpm typecheck
- pnpm lint
- pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

#### Phase Completion Record

Implemented capabilities:

- Read-only GitHub analysis now carries selected workflow job metadata into FailureContextPack.
- Markdown reports render bounded GitHub source, repository, workflow run, pull request, and selected job metadata.
- Direct job-id analysis records the selected job id in context.
- GitHub API errors include the resource label, HTTP status, response message, and permissions hint without exposing request tokens.
- Job selection tests cover default failed-job selection, explicit job-name selection, explicit all-jobs selection, direct job-id metadata, missing named jobs, and runs with no failed jobs.
- README.md, docs/architecture.md, and docs/mvp.md describe the Phase 2A read-only boundary.

Still not implemented:

- No PR comment posting.
- No workflow reruns.
- No real LLM provider calls.
- No patch generation or patch application.
- No branch, commit, push, or pull request automation as product behavior.
- No GitHub Action runtime behavior beyond the placeholder app package.

Safety boundary:

- Phase 2A remains diagnosis-only and read-only.
- Tests remain offline and deterministic through fake clients or injected fetch implementations.
- Secrets are still redacted before context construction and report rendering.
- Real GitHub network calls remain isolated in packages/github-client and require explicit `GITHUB_TOKEN` use by the operator.

## Historical Phase 1 Baseline

Phase 1 is complete. The current project is in Pre-release Hardening / Release Readiness after completed Phase 2A, Phase 2B, Phase 2C, Phase 3, and Phase 4 work.

This historical baseline remains important because the local fixture command must keep working throughout later phases:

pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

The local fixture path must work without:

- real GitHub API calls
- real LLM API calls
- GitHub tokens
- OpenAI or Anthropic API keys
- Docker sandbox execution
- MCP integrations
- posting pull request comments
- creating branches
- creating commits
- modifying remote repositories

The local fixture path should analyze local fixture logs and local fixture diffs.

## Local Fixture Baseline Goal

A user should be able to run:

pnpm install
pnpm build
pnpm test
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

The CLI should print a markdown CI Doctor Report to stdout.

## Product Principles

1. Diagnosis-first.
2. Human-in-the-loop by default.
3. Never auto-merge code.
4. Never weaken CI to make CI pass.
5. Never send secrets to an LLM provider.
6. Always redact secrets before context building, model calls, or report rendering.
7. Prefer deterministic, testable logic before agentic behavior.
8. Keep the MVP small and understandable.
9. Build a real engineering tool, not a generic wrapper around an LLM API.
10. Do not overbuild the architecture in Phase 1.

## Historical Non-goals for Phase 1

These were not implemented in Phase 1. Later completed phases have added read-only GitHub ingestion, bounded local repository context, a provider boundary, dry-run delivery boundaries, and Patch Guard proposal screening without changing the safe-by-default product boundary:

- live GitHub workflow log fetching
- live GitHub pull request comments
- real OpenAI, Anthropic, Gemini, or other LLM calls
- automatic patch generation
- Docker sandbox verification
- MCP servers or MCP clients
- database storage
- background workers
- web dashboard
- Slack, Jira, Sentry, or Grafana integrations
- autonomous repository modification

Placeholders or interfaces are acceptable if they keep the architecture clear.

## Recommended Tech Stack

Use:

- TypeScript
- Node.js 20+
- pnpm workspaces
- Vitest
- tsup or tsc
- commander or yargs for CLI parsing
- zod only if useful for validation

Avoid heavy agent frameworks in Phase 1.

## Expected Repository Structure

Create a structure similar to this:

ci-doctor-agent/
  apps/
    cli/
      src/
        index.ts
    action/
      src/
        index.ts
  packages/
    core/
      src/
        types.ts
        index.ts
    log-parser/
      src/
        index.ts
        redact.ts
    context-builder/
      src/
        index.ts
    agent-core/
      src/
        index.ts
        providers/
          mock-provider.ts
    reporter/
      src/
        markdown.ts
    patch-guard/
      src/
        index.ts
    github-client/
      src/
        index.ts
  examples/
    fixtures/
      pytest-failure.log
      vitest-failure.log
      typescript-failure.log
      eslint-failure.log
      pr-auth.diff
      unsafe-skip-test.diff
      unsafe-ci-bypass.diff
  docs/
    architecture.md
    mvp.md
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
  README.md
  AGENTS.md

If needed, simplify internal structure to keep Phase 1 working, but keep package responsibilities clear.

## Required Packages and Responsibilities

### packages/core

Defines shared domain types.

At minimum, define:

- FailureKind
- LogSignal
- RedactionResult
- PullRequestContext
- FailureContextPack
- DiagnosisEvidence
- DiagnosisReport
- PatchGuardFinding

FailureKind should include:

- test
- lint
- typecheck
- build
- dependency
- infra
- unknown

LogSignal should include:

- kind
- title
- message
- command, optional
- file, optional
- line, optional
- testName, optional
- rawExcerpt
- confidence

FailureContextPack should include:

- source
- repo, optional
- runId, optional
- pr, optional
- signals
- compactLogExcerpt
- redactionCount
- tokenBudget

DiagnosisReport should include:

- failureKind
- confidence
- rootCause
- evidence
- suggestedFix
- autoFixEligibility
- riskLevel

PatchGuardFinding should include:

- ruleId
- severity
- message
- file, optional
- line, optional
- excerpt, optional

### packages/log-parser

Responsible for:

- stripping ANSI color codes
- detecting GitHub Actions error annotations
- extracting failure signals from logs
- redacting secrets

The log parser should recognize:

- GitHub Actions ::error file=...,line=...::...
- GitHub Actions ##[error]...
- pytest assertion failures
- Python tracebacks
- Vitest or Jest test failures
- TypeScript TSxxxx compiler errors
- ESLint errors
- module not found errors
- import errors
- dependency errors
- unknown fallback

Unknown logs must not throw. Return an unknown LogSignal instead.

### packages/log-parser secret redaction

Implement secret redaction in packages/log-parser/src/redact.ts.

Redact at least:

- GitHub classic tokens such as ghp_...
- GitHub fine-grained tokens such as github_pat_...
- OpenAI keys such as sk-...
- AWS access keys such as AKIA...
- Bearer tokens
- password=...
- token=...
- api_key=...
- .env-style secret assignments

Use replacement strings such as:

- [REDACTED:github-token]
- [REDACTED:openai-key]
- [REDACTED:aws-key]
- [REDACTED:bearer-token]
- [REDACTED:secret-assignment]

Tests must prove that raw secrets do not appear in:

- FailureContextPack.compactLogExcerpt
- markdown reports
- model-ready context text, if implemented

### packages/context-builder

Responsible for building a Failure Context Pack.

Input:

- raw log text
- optional pull request diff
- optional metadata such as repo, runId, pull request number

Requirements:

1. Always run redaction first.
2. Use the log parser to extract LogSignal objects.
3. Parse changed files from unified diff.
4. Truncate logs and diffs using explicit budgets.
5. Return deterministic output.

Default budgets:

- maxLogChars = 20000
- maxDiffChars = 12000

### packages/agent-core

Define a DiagnosisProvider interface.

The interface should support:

diagnose(context: FailureContextPack): Promise<DiagnosisReport>

Implement MockDiagnosisProvider.

MockDiagnosisProvider must not call a real LLM. It should produce deterministic diagnosis reports based on the top LogSignal.

Do not require API keys for local fixture diagnosis, build, test, typecheck, lint, or the mock provider path.

### packages/reporter

Responsible for rendering markdown output suitable for a pull request comment.

The report should include:

- CI Doctor Report title
- Root Cause
- Evidence
- Suggested Fix
- Auto-fix Eligibility
- Risk

The reporter must not include unredacted secrets.

### packages/patch-guard

Implement:

analyzePatch(diff: string): PatchGuardFinding[]

Detect risky changes such as:

1. adding .skip
2. adding test.skip
3. adding it.skip
4. adding describe.skip
5. adding pytest.mark.skip
6. adding @Disabled in Java or Kotlin tests
7. adding continue-on-error: true in GitHub Actions
8. adding || true to test, lint, build, or typecheck commands
9. deleting test files
10. removing GitHub Actions test, lint, or typecheck steps
11. lowering obvious coverage thresholds

The first implementation can be heuristic and line-based, but it must be covered by tests.

### packages/github-client

Phase 1 only needed a placeholder or interface. Current completed phases include read-only GitHub ingestion and dry-run/fake delivery boundaries.

Real GitHub API calls are allowed only in the explicit read-only `analyze-github` path and require operator-provided `GITHUB_TOKEN`. Tests must remain offline.

### apps/cli

Implement the CLI.

Required command:

pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

Also support:

pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json

CLI behavior:

1. Read local log file.
2. Read local diff file.
3. Build Failure Context Pack.
4. Use MockDiagnosisProvider by default.
5. Print markdown or JSON.
6. Exit 0 for successful diagnosis.
7. Exit non-zero only for invalid arguments or unreadable files.

### apps/action

Phase 1 only needed a placeholder or minimal structure. Current release-preview work includes a dry-run GitHub Action entrypoint.

Do not implement real GitHub Action posting, workflow reruns, branch creation, commits, pushes, or remote repository modification.

## Fixtures

Create realistic fixtures in examples/fixtures.

Required files:

- pytest-failure.log
- vitest-failure.log
- typescript-failure.log
- eslint-failure.log
- pr-auth.diff
- unsafe-skip-test.diff
- unsafe-ci-bypass.diff

Fixtures should be realistic enough to support tests.

## Tests

Use Vitest.

Add tests for:

1. ANSI color code stripping.
2. secret redaction.
3. pytest failure extraction.
4. Vitest or Jest failure extraction.
5. TypeScript error extraction.
6. ESLint error extraction.
7. changed-file parsing from unified diff.
8. context truncation.
9. markdown report rendering.
10. patch guard blocker detection.
11. CLI fixture smoke test if practical.

All tests must be offline and deterministic.

No tests should require:

- network access
- GitHub token
- LLM API key

## Root Commands

The repository should support:

pnpm install
pnpm build
pnpm test
pnpm lint
pnpm typecheck
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

If lint setup takes too much time, at minimum ensure these work:

pnpm build
pnpm test
pnpm typecheck
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown

## Documentation Requirements

Create:

- README.md
- docs/architecture.md
- docs/mvp.md

README.md should explain:

- what CI Doctor Agent does
- why the project is diagnosis-first
- the safety model
- how to run the local demo
- what is included in Phase 1
- future roadmap
- future GitHub Action usage, clearly marked as planned or future

docs/architecture.md should explain the future state machine:

1. CollectFailure
2. ExtractSignal
3. BuildContext
4. Diagnose
5. DecideFixability
6. GeneratePatch
7. GuardPatch
8. Verify
9. Report

docs/mvp.md should explain why Phase 1 is offline-first and why it avoids real LLM or GitHub calls.

## Definition of Done for Phase 1

Phase 1 is done when:

1. pnpm install succeeds.
2. pnpm build succeeds.
3. pnpm test succeeds.
4. pnpm typecheck succeeds.
5. The CLI analyzes the pytest fixture and prints a markdown report.
6. No GitHub token is required.
7. No LLM API key is required.
8. No network access is required for tests.
9. README documents the project clearly.
10. docs/architecture.md documents the future state machine.
11. Patch Guard detects at least five unsafe patch patterns.
12. The implementation is small enough to understand in one sitting.

## Engineering Style

Prefer:

- small pure functions
- explicit TypeScript types
- deterministic behavior
- simple package boundaries
- clear error messages
- offline tests
- readable code

Avoid:

- heavy frameworks
- premature abstraction
- databases in Phase 1
- Docker sandbox in Phase 1
- MCP in Phase 1
- real network calls in tests
- automatic code repair in Phase 1
- any code that weakens CI
