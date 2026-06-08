# Documentation

CI Doctor Agent is a diagnosis-first tool for failed GitHub Actions runs. It reads CI logs, pull request diffs, and optional local source context, redacts secrets, and produces a human-reviewable root-cause report.

Use these docs based on what you want to do:

- [Getting Started](getting-started.md): install, run local fixture diagnosis, and understand report output.
- [GitHub Action](github-action.md): configure safe Step Summary reports and explicit PR comments.
- [Safety Boundary](safety.md): what CI Doctor does and does not do.
- [Architecture](architecture.md): package responsibilities, data flow, and integration boundaries.
- [Development](development.md): local validation, package smoke checks, and contributor commands.
- [Remote CI](remote-ci.md): run the full GitHub Actions validation workflow.

The current release preview supports only the deterministic `mock` provider. Real LLM providers, automatic patching, workflow reruns, branch creation, pull request creation, pushes, and repository ref updates are not implemented.
