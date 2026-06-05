# Architecture

CI Doctor Agent is designed as a diagnosis-first workflow. Phase 1 implements the local, deterministic parts. Phase 2A adds read-only GitHub ingestion while keeping the same safety model: diagnose only, redact secrets, and never modify repositories.

## Future State Machine

1. `CollectFailure`: gather failed workflow logs, workflow job metadata, pull request metadata, and diff content.
2. `ExtractSignal`: strip ANSI output, redact secrets, and identify structured failure signals.
3. `BuildContext`: assemble a bounded Failure Context Pack from logs, diffs, workflow job metadata, and read-only repository snippets.
4. `Diagnose`: produce a root-cause report from the context pack.
5. `DecideFixability`: decide whether a failure is appropriate for a patch proposal.
6. `GeneratePatch`: create a minimal candidate patch when allowed.
7. `GuardPatch`: reject changes that skip tests, weaken CI, or lower quality gates.
8. `Verify`: run relevant local or CI checks against the candidate patch.
9. `Report`: provide a human-readable diagnosis and any safe next steps; future delivery must remain opt-in.

## Current Architecture

Phase 1 implements `ExtractSignal`, `BuildContext`, `Diagnose`, `GuardPatch`, and `Report` in local fixture form. Phase 2A implements a narrow `CollectFailure` path for GitHub Actions logs and pull request diffs. Phase 2B adds bounded read-only source snippets from a local checkout when the user explicitly provides `--repo-root`. Phase 2C makes the diagnosis provider boundary explicit: the mock provider is still the only available provider, and real LLM providers are future opt-in work only.

The GitHub ingestion boundary is intentionally strict:

- `packages/github-client` is the only package that performs real GitHub network calls.
- `apps/cli` calls the GitHub client abstraction, then reuses the existing context builder and reporter.
- `analyze-github --run-id` lists workflow jobs first and downloads only failed-style job logs by default.
- Users can override job selection with repeatable `--job-name` or broad `--all-jobs`.
- Selected workflow job metadata is copied into the Failure Context Pack and rendered as a bounded report summary.
- GitHub API errors include the resource label, status, response message, and a permissions hint without exposing request tokens.
- Repository context is collected only from an explicit local checkout path; GitHub source fetching is not added in Phase 2B.
- Tests use fake clients or injected fetch implementations and do not require network access.
- `GITHUB_TOKEN` is required only for the real `analyze-github` command path.
- Reports and context packs still pass through redaction before rendering.

Phase 2A and Phase 2B do not post pull request comments, rerun workflows, create branches, create commits, generate patches, or modify local or remote repositories as product behavior.

The repository context boundary is intentionally bounded:

- `context-builder` reads only changed files parsed from the unified diff.
- Files are read from an explicit local `--repo-root`; the root path is not stored in the Failure Context Pack.
- Snippets are centered around diff hunks and limited by max files, per-file characters, total characters, and nearby line count.
- `.git`, `node_modules`, `.pnpm`, `dist`, `build`, `coverage`, binary files, and paths outside the repository root are skipped.
- Snippets are redacted before they are stored in context or rendered in markdown.

The provider boundary is intentionally conservative:

- `agent-core` exposes a `DiagnosisProvider` interface and a provider factory.
- The provider factory defaults to `mock` and rejects unsupported providers locally.
- `renderModelReadyContext` creates deterministic context text after redaction.
- No real LLM SDKs, API keys, or network calls are required or used in Phase 2C.

The report delivery boundary is dry-run only in Phase 3:

- `reporter` can render a pull request comment body from the redacted markdown report.
- `github-client` defines pull request comment delivery interfaces plus dry-run and fake clients.
- Dry-run and fake delivery return `created: false`; they do not call GitHub.
- Real pull request comment posting modes fail locally and require a future explicit opt-in implementation.

The patch proposal boundary is guard-first in Phase 4:

- Patch Guard remains deterministic and line-based.
- `evaluatePatchProposal` summarizes whether a proposal is allowed, needs review, or blocked.
- Blockers include skipped/focused tests, expected-failure markers, CI bypass flags, deleted tests/workflows, and removed quality steps.
- Warnings include lint and TypeScript suppression comments or obvious coverage threshold lowering.
- The project still does not generate, apply, commit, push, or post patches automatically.

Package responsibilities are intentionally small:

- `core`: shared domain types.
- `log-parser`: redaction and failure signal extraction.
- `context-builder`: deterministic context pack construction, including bounded workflow job metadata and read-only source snippets.
- `agent-core`: provider interface, mock diagnosis provider, provider selection boundary, and redacted model-ready context rendering.
- `reporter`: markdown report rendering and PR comment body rendering.
- `patch-guard`: heuristic risk detection and proposal-only guard summaries for unsafe diffs.
- `github-client`: read-only GitHub REST abstraction, REST implementation, fake client for tests, and dry-run/fake comment delivery boundary.
- `apps/cli`: local file workflow and read-only GitHub ingestion workflow.
- `apps/action`: future GitHub Action placeholder.
