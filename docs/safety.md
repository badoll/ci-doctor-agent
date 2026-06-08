# Safety Boundary

CI Doctor Agent is diagnosis-first, human-in-the-loop, and safe-by-default.

## Current Capabilities

- Analyze local CI logs and unified diffs
- Print Markdown or JSON diagnosis reports
- Read bounded source context from a local checkout
- Read GitHub Actions job logs and PR diffs through a read-only CLI path
- Run a safe GitHub Action diagnosis after failed workflows and write the report to GitHub Actions Step Summary
- Explicitly opt in to one idempotent PR diagnosis comment from the GitHub Action with `delivery=pr-comment`
- Redact common secrets before context building and report rendering
- Use a deterministic mock diagnosis provider with no real LLM calls
- Run Patch Guard checks for future patch proposals that might weaken CI
- Keep dry-run Action mode available for command previews and safety checks

## Not Implemented

The current implementation does not:

- Call OpenAI, Anthropic, Gemini, or any other real LLM provider
- Generate or apply business-code patches automatically
- Create branches, commits, pull requests, tags, releases, or pushes
- Post pull request comments by default or from the CLI
- Rerun GitHub workflows
- Modify repository files, refs, branches, workflows, or PR metadata beyond the single marked comment when explicitly requested from the Action
- Skip tests, lower coverage, or hide CI failures

## Secret Handling

Secret redaction happens before context building, provider rendering, and report rendering. The redaction layer covers common patterns such as:

- GitHub tokens with `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, and `github_pat_` prefixes
- OpenAI-style keys
- AWS access keys
- bearer tokens
- `password=...`
- `token=...`
- `api_key=...`
- `.env`-style secret assignments

Tests prove raw fixture secrets do not appear in context, model-ready text, Markdown reports, PR comment bodies, or Action fallback/status output.

## GitHub Boundary

Real GitHub network calls are isolated in `packages/github-client`.

The client can:

- list workflow run jobs
- fetch workflow job logs
- fetch workflow run logs
- fetch pull request diffs
- list issue comments for a PR
- create or update one issue comment when the GitHub Action explicitly uses `delivery=pr-comment`

It must not:

- rerun workflows
- create branches, commits, pull requests, tags, releases, or pushes
- modify repository files, refs, workflows, or PR metadata beyond the single marked diagnosis comment

Tests use fake clients or injected fetch implementations and remain offline.

## Provider Boundary

The only available diagnosis provider is `mock`. Unsupported provider names fail locally with a clear error.

The provider boundary exists so future real providers can be added behind explicit opt-in, redaction, configuration, and tests. No LLM SDK or API key is required for the current tool.

## Patch Guard

Patch Guard checks diff text for unsafe patterns that weaken CI. It does not generate, apply, or commit patches.

It detects patterns such as:

- `test.skip`, `it.skip`, `describe.skip`
- focused tests such as `.only`
- `pytest.mark.skip` and `pytest.mark.xfail`
- `continue-on-error: true`
- `|| true` in test, lint, build, or typecheck commands
- deleted test or workflow files
- removed CI quality steps
- obvious coverage threshold lowering
- lint/typecheck suppression comments
