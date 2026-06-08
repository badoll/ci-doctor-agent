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
- 在失败 workflow 后通过 GitHub Action 执行安全诊断，并把报告写入 GitHub Actions Step Summary
- 在 GitHub Action 中显式设置 `delivery=pr-comment` 时，幂等 upsert 一条带固定 marker 的 PR 诊断评论
- 在构建上下文、provider 渲染和报告渲染前自动脱敏常见 secrets
- 使用确定性的 `mock` diagnosis provider，不调用真实 LLM
- 提供 Patch Guard，用于检查可能削弱 CI 的 diff pattern
- 支持离线本地验证和远端验证检查

## 安全边界

当前实现不会：

- 调用 OpenAI、Anthropic、Gemini 或其他真实 LLM provider
- 自动生成或应用业务代码 patch
- 创建 branch、commit、pull request、tag、release 或 push
- 默认 post PR comment，或从 CLI post PR comment
- rerun GitHub workflow
- 修改 repository 文件、refs、branches、workflows，或除显式请求的单条 marker 评论以外的 PR metadata
- 跳过测试、降低 coverage、隐藏 CI 失败

完整安全边界见 [docs/safety.md](docs/safety.md)。

## 快速开始

```sh
pnpm install
pnpm build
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

本地开发和验证需要 Node.js 20+。

## 文档

- [文档索引](docs/index.md)
- [快速开始](docs/getting-started.md)
- [GitHub Action](docs/github-action.md)
- [安全边界](docs/safety.md)
- [架构](docs/architecture.md)
- [开发验证](docs/development.md)
- [远端 CI](docs/remote-ci.md)

## 开发

运行标准本地检查：

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
```

完整本地验证和 package smoke 流程见 [docs/development.md](docs/development.md)。

GitHub Actions 远端验证流程见 [docs/remote-ci.md](docs/remote-ci.md)。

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
docs/               public user and contributor documentation
```

## License

MIT
