# Architecture

CI Doctor Agent is designed as a diagnosis-first workflow. Phase 1 implements only the local, deterministic parts, while preserving a simple path toward a future GitHub Action.

## Future State Machine

1. `CollectFailure`: gather failed workflow logs, pull request metadata, and diff content.
2. `ExtractSignal`: strip ANSI output, redact secrets, and identify structured failure signals.
3. `BuildContext`: assemble a bounded Failure Context Pack from logs, diffs, and repository hints.
4. `Diagnose`: produce a root-cause report from the context pack.
5. `DecideFixability`: decide whether a failure is appropriate for a patch proposal.
6. `GeneratePatch`: create a minimal candidate patch when allowed.
7. `GuardPatch`: reject changes that skip tests, weaken CI, or lower quality gates.
8. `Verify`: run relevant local or CI checks against the candidate patch.
9. `Report`: provide a human-readable diagnosis and any safe next steps.

## Phase 1 Architecture

Phase 1 implements `ExtractSignal`, `BuildContext`, `Diagnose`, `GuardPatch`, and `Report` in local fixture form. The diagnosis provider is a deterministic mock provider, not an LLM. The GitHub client and GitHub Action app are placeholders only.

Package responsibilities are intentionally small:

- `core`: shared domain types.
- `log-parser`: redaction and failure signal extraction.
- `context-builder`: deterministic context pack construction.
- `agent-core`: provider interface and mock diagnosis provider.
- `reporter`: markdown report rendering.
- `patch-guard`: heuristic risk detection for unsafe diffs.
- `github-client`: future interface placeholder.
- `apps/cli`: offline local command-line workflow.
- `apps/action`: future GitHub Action placeholder.
