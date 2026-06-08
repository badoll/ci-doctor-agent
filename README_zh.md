# CI Doctor Agent

[English](README.md) | 中文

CI Doctor Agent 是一个面向 GitHub Actions 失败的安全诊断工具。它读取 CI 日志、Pull Request diff 和可选的本地源码上下文，先做密钥脱敏，再输出一份可审阅的根因诊断报告。

它不是通用 AI Agent 框架，也不会自动修代码。当前重点是帮助开发者更快回答三个问题：

- CI 为什么失败？
- 哪些日志、文件或测试能证明这个判断？
- 人类开发者下一步应该检查什么？

## 当前能力

- 分析本地 CI 日志和 unified diff
- 输出 Markdown 或 JSON 诊断报告
- 从本地 checkout 读取有边界的源码上下文
- 只读读取 GitHub Actions job logs 和 PR diff
- 在失败 workflow 后通过 GitHub Action 执行安全只读诊断，并把报告写入 GitHub Actions Step Summary
- 在 GitHub Action 中显式设置 `delivery=pr-comment` 时，可幂等 upsert 一条带固定 marker 的 PR 诊断评论
- 自动脱敏常见 secrets，再构建上下文和渲染报告
- 使用确定性的 mock diagnosis provider，不调用真实 LLM
- 提供 Patch Guard，用于检查未来 patch proposal 是否削弱测试、lint、typecheck、build 或 coverage
- 保留 dry-run Action 模式，用于命令预览和安全摘要

## 不会做什么

CI Doctor Agent 默认保持 diagnosis-first、human-in-the-loop、safe-by-default。

当前实现不会：

- 调用 OpenAI、Anthropic、Gemini 或其他真实 LLM provider
- 自动生成或应用业务代码 patch
- 创建 branch、commit、pull request 或 push
- 默认 post PR comment，或从 CLI post PR comment
- rerun GitHub workflow
- 修改 repository 文件、refs、branches、workflows，或除显式请求的单条 marker 评论以外的 PR metadata
- 跳过测试、降低 coverage、隐藏 CI 失败

## 安装

```sh
pnpm install
pnpm build
```

开发和本地验证需要 Node.js 20+。

## 本地使用

分析 fixture 日志和 PR diff，输出 Markdown：

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --format markdown
```

输出 JSON：

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --json
```

读取本地源码上下文：

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --diff examples/fixtures/pr-auth.diff \
  --repo-root . \
  --format markdown
```

`--repo-root` 只会读取 diff 中涉及的文件，并且有文件数、单文件字符数、总字符数和上下文行数预算。它不会遍历整个仓库，也不会修改文件。

## 只读 GitHub 使用

分析一个 workflow run 中失败的 job，并读取对应 PR diff：

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --format markdown
```

选择指定 job name：

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --job-name "test (3.11)"
```

分析单个 job log：

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --job-id 789 \
  --pr 456 \
  --format markdown
```

包含所有 jobs：

```sh
GITHUB_TOKEN=... pnpm ci-doctor analyze-github \
  --repo owner/repo \
  --run-id 123 \
  --pr 456 \
  --all-jobs
```

真实 GitHub 只读分析需要 `GITHUB_TOKEN` 具备仓库、Actions jobs/logs 和 PR metadata 的读取权限。GitHub API 调用只存在于 `packages/github-client`，测试不需要 token，也不需要网络。

## 输出内容

Markdown 报告包含：

- Root Cause
- Evidence
- Suggested Fix
- Auto-fix Eligibility
- Risk
- 可选的 repository context
- 可选的 GitHub workflow/job metadata

所有输出在渲染前都会再次经过 secret redaction。

## Diagnosis Provider

当前唯一可用 provider 是 `mock`：

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --provider mock \
  --format markdown
```

其他 provider 会在本地失败，不会发生外部调用：

```sh
pnpm ci-doctor analyze \
  --logs examples/fixtures/pytest-failure.log \
  --provider openai \
  --format markdown
```

## GitHub Action

仓库包含 `action.yml`，用于在 GitHub Actions 中执行安全诊断。`diagnose` 模式会读取失败 workflow job logs，并且在能确定 PR number 时读取对应 PR diff。默认会把 Markdown 报告写入 GitHub Actions Step Summary。

更完整的发布前 Action 检查清单，包括 permissions、runtime smoke checks 和降级行为，见 [docs/action-release-readiness.md](docs/action-release-readiness.md)。

```yaml
name: CI Doctor

on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]

permissions:
  actions: read
  contents: read
  pull-requests: read

jobs:
  diagnose:
    if: ${{ github.event.workflow_run.conclusion == 'failure' }}
    runs-on: ubuntu-latest
    steps:
      - uses: badoll/ci-doctor-agent@v0.1.0
        env:
          GITHUB_TOKEN: ${{ github.token }}
        with:
          mode: diagnose
          delivery: step-summary
          provider: mock
```

仓库解析顺序是：显式 `repo` input > `GITHUB_REPOSITORY` > workflow event defaults。对于 `workflow_run` event，CI Doctor 会自动读取 `workflow_run.id`，并尝试从 `workflow_run.pull_requests[0].number` 获取 PR number。显式传入的 `run-id`、`job-id` 和 `pr` 优先于 event。

也可以手动传入明确 ID：

```yaml
- uses: badoll/ci-doctor-agent@v0.1.0
  env:
    GITHUB_TOKEN: ${{ github.token }}
  with:
    mode: diagnose
    delivery: step-summary
    provider: mock
    repo: owner/repo
    run-id: "123"
    pr: "456"
```

如需显式 upsert PR comment，设置 `delivery: pr-comment` 并授予 comment 写权限。CI Doctor 使用 issue comments REST endpoints，因此 comment upsert 需要 `issues: write`；读取 PR diff 仍使用 `pull-requests: read`。评论内容来自已经脱敏的 Markdown 报告，并以固定 marker `<!-- ci-doctor-agent:diagnosis-report -->` 开头；重复运行时只会 update 以该 marker 开头的 CI Doctor 评论，否则 create 新评论，避免误更新仅引用 marker 的人工评论。

```yaml
permissions:
  actions: read
  contents: read
  pull-requests: read
  issues: write

steps:
  - uses: badoll/ci-doctor-agent@v0.1.0
    env:
      GITHUB_TOKEN: ${{ github.token }}
    with:
      mode: diagnose
      delivery: pr-comment
      provider: mock
```

对于 `delivery=pr-comment`，如果 `GITHUB_STEP_SUMMARY` 可用，CI Doctor 仍会写一份 Step Summary 副本。如果 PR diff 因权限、fork PR、403、404 等原因无法读取，诊断会继续基于 logs 进行，并在报告中用脱敏原因标记 PR diff unavailable。如果没有 PR number，或 GitHub 拒绝写 comment，Action 会明确说明 PR comment unavailable，并在可行时安全降级到 Step Summary。没有 PR number 且没有 Step Summary fallback 时，Action 会明确失败。

支持的交付方式是 `step-summary`、`stdout`、`file` 和显式 `pr-comment`；`output-file` 也可以写一份报告副本。Action 不会 rerun workflow、不会创建 branch、不会创建 pull request、不会 push commit、不会修改仓库文件，也不会调用真实 LLM provider。

权限摘要：

| Delivery | 所需 permissions |
| --- | --- |
| `step-summary` | `actions: read`、`contents: read`、`pull-requests: read` |
| `pr-comment` | `actions: read`、`contents: read`、`pull-requests: read`、`issues: write` |

fork PR 限制、权限不足、GitHub 403/404 写入响应都会让 PR comment 不可用；只要 Step Summary 可用，CI Doctor 会降级写入 Step Summary，而不会尝试其他远程写操作。

dry-run 模式仍然可用：

```yaml
- uses: badoll/ci-doctor-agent@v0.1.0
  with:
    mode: dry-run
    delivery: stdout
    provider: mock
    repo: owner/repo
    run-id: "123"
    pr: "456"
```

## Patch Guard

Patch Guard 用来检查 diff 文本是否包含削弱 CI 的危险模式。它不会生成、应用或提交 patch。

它会检测例如：

- `test.skip`、`it.skip`、`describe.skip`
- focused tests，例如 `.only`
- `pytest.mark.skip`、`pytest.mark.xfail`
- `continue-on-error: true`
- test/lint/build/typecheck 命令里的 `|| true`
- 删除测试文件或 workflow 文件
- 删除 CI quality steps
- 降低明显的 coverage thresholds
- lint/typecheck suppression comments

## 本地验证

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --format markdown
pnpm ci-doctor analyze --logs examples/fixtures/pytest-failure.log --diff examples/fixtures/pr-auth.diff --json
pnpm test -- apps/action/src/index.test.ts
pnpm test -- packages/github-client/src/index.test.ts
pnpm test -- packages/reporter/src/pr-comment.test.ts
pnpm test -- apps/cli/src/index.test.ts
pnpm test -- packages/patch-guard/src/index.test.ts
```

本地 package artifact 检查：

```sh
pnpm --filter @ci-doctor/cli pack --pack-destination /private/tmp/ci-doctor-pack-check
pnpm package-smoke
```

这些检查只会生成本地 tarball，不会 publish。`pnpm package-smoke` 会把 workspace packages pack 到 `/private/tmp`，在隔离临时目录中从本地 tarball 安装 CLI，并离线运行 fixture 诊断。

## 项目结构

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
docs/               architecture and safety notes
```

## Roadmap

- 更稳定的 CLI UX 和 JSON output contract
- 更强的 package provenance 和 release metadata checks
- 更强的 GitHub Action workflow fixtures
- 真实 LLM provider 的显式 opt-in 设计
- 人类审阅优先的 patch proposal workflow
