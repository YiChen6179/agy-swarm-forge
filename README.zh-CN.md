<div align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="Swarm Forge Logo" />
  <h1>agy-swarm-forge</h1>
  <p><a href="./README.md">English</a> · 简体中文</p>
</div>

**Swarm Forge**（v2.3.0）是面向 Google Antigravity 的语言无关工程插件。

提供需求澄清、多代理交付、独立实证审查与项目知识维护能力，统一适配 Java、Go、Python、Rust、C/C++、TypeScript 及多语言混合仓库。

默认采用 `tiered-codex` 分级策略：Gemini 4（Helium / Neon）编码，常规任务由 `gemini-4-carbon-high` 独立审查，高风险或显式指定时调用本机 OpenAI Codex CLI 执行只读跨家族终审。

## 快速安装

在插件仓库根目录安装或创建软链接：

```bash
./install.sh --link
```

在默认 `tiered-codex` 高风险审查路径（或 `codex-cli` 全量模式）下，安装并登录 OpenAI Codex CLI：

```bash
npm install -g @openai/codex
codex login
```

在插件仓库根目录运行内置零依赖回归测试：

```bash
node --test
```

在 Antigravity 中打开任意目标仓库，发起初始化请求：

> 初始化当前项目的 `.agents/forge.json` 与 `.agents/wiki/`。

## 架构

Swarm Forge 将通用工程方法（Layer 1）与项目特有事实及验证配置（Layer 2）分层维护。

```mermaid
flowchart TB
  subgraph L1["Layer 1 - 语言无关微内核"]
    R["AGENTS.md"]
    G["grill-spec"]
    S["swarm-delivery"]
    V["strict-review"]
    W["repo-wiki"]
    A["arch-best-practices"]

    R --> G
    R --> S
    G --> S
    S --> V
    S --> W
    A -.-> S
    A -.-> V
  end

  subgraph L2["Layer 2 - 项目上下文"]
    P[".agents/forge.json"]
    K[".agents/wiki/"]
  end

  W --> P
  W --> K
  P -.-> S
  P -.-> V
  K -.-> S
  K -.-> V
```

### Layer 1 — 语言无关微内核

| 组件 | 职责 |
| :--- | :--- |
| [AGENTS.md](./rules/AGENTS.md) | 协作准则、工程原则与任务路由 |
| [grill-spec](./skills/grill-spec/SKILL.md) | 澄清需求，生成可验证的验收契约 |
| [swarm-delivery](./skills/swarm-delivery/SKILL.md) | 编排异构分工、文件所有权与最多 2 轮熔断 |
| [strict-review](./skills/strict-review/SKILL.md) | 统一 L1/L2 有界验证、快照一致性与百分制门禁 |
| [repo-wiki](./skills/repo-wiki/SKILL.md) | 初始化项目画像，增量编译维护项目知识 |
| [arch-best-practices](./skills/arch-best-practices/SKILL.md) | 提供语言无关架构原理参考与技术查证流程 |

架构参考手册覆盖模块设计、数据与事务、并发、缓存及可靠性。具体语言与框架惯例由目标项目维护。

### Layer 2 — 项目上下文

| 路径 | 职责 |
| :--- | :--- |
| `.agents/forge.json` | 项目画像、验证命令、审查策略与强制约束 |
| `.agents/wiki/INDEX.md` | 知识导航、核心入口与高影响模块 |
| `.agents/wiki/SYSTEM_PATTERNS.md` | 项目架构、共享抽象与工程惯例 |
| `.agents/wiki/domains/` | 业务规则、领域契约与状态变化 |
| `.agents/wiki/PITFALLS.md` | 尚未被工程机制消除的可复发错误根因 |

验收契约由 `grill-spec` 单独维护在 `.agents/specs/`。

## 项目配置

使用 `repo-wiki` 初始化项目画像，也可以在插件仓库根目录直接运行初始化脚本：

```bash
node skills/repo-wiki/scripts/init_forge_profile.mjs /absolute/path/to/project
# 重新探测依赖与验证命令，同时保留已有 review 策略与 reviewGuardrails：
node skills/repo-wiki/scripts/init_forge_profile.mjs /absolute/path/to/project --force
```

`.agents/forge.json` 配置示例片段：

```json
{
  "verify": {
    "configured": true,
    "authorFastCmd": "go test -v -count=1 -timeout 30s ./internal/orders/...",
    "authorTimeoutSec": 30,
    "reviewerBuildCmd": "go vet ./...",
    "reviewerTestCmd": "go test -v -count=1 -timeout 90s ./internal/orders/...",
    "reviewerTimeoutSec": 90
  },
  "review": {
    "strategy": "tiered-codex",
    "codexModel": "gpt-6.3-astra",
    "codexReasoningEffort": "medium",
    "codexServiceTier": "default",
    "codexMaxRounds": 1,
    "codexTimeoutSec": 300
  },
  "reviewGuardrails": [
    "订单状态变更必须经过统一的状态转换规则。",
    "重复支付回调不得产生重复扣款。"
  ]
}
```

根据项目真实构建入口与测试行为校准验证命令、测试选择及超时。混合仓通过 `verify.subprojects` 与 `fileGlobs` 分别映射各目录范围的验证方式。无法确认可用的验证项保留 `configured: false`。

## 默认模型分工

默认 `tiered-codex` 策略在常规任务下由 `gemini-4-carbon-high` 独立审查（零 Codex 消耗），高风险或用户点名时调用本机 OpenAI Codex CLI 跨家族终审（也可在 `.agents/forge.json` 中切换为 `codex-cli`、`tiered` 或 `gemini-only`）。

| 角色 | 模型 | 职责 |
| :--- | :--- | :--- |
| `coordinator` | 当前会话模型 | 协调切片、整合与熔断决策 |
| `scout` | `gemini-helium-high` | 查找既有能力与受影响调用方 |
| `author-<slice>` | `gemini-helium-xhigh` | 实现常规切片并执行 L1 局部验证 |
| `author-<core>` | `gemini-4-neon-xhigh` | 处理核心抽象、事务与复杂并发 |
| `reviewer` | 常规与 Round 2 复核：`gemini-4-carbon-high`；高风险：`gemini-helium-high` 调度壳 + Codex CLI（`gpt-6.3-astra` / `medium`） | 执行 L2 集成验证、校验快照一致性并输出只读裁决 |
| `wiki` | `gemini-helium-high` | 审查 `PASS` 后增量维护项目知识 |

`review_with_codex.mjs` 通过 `codex exec -s read-only --ephemeral` 执行审查，并以退出码严格区分结果：`0` 为有效裁决，`2` 为外部服务不可用（允许按策略回退），`1` 为快照漂移、截断门禁或完整性失败（禁止回退绕过）。

## 日常使用

| 请求 | 执行方式 |
| :--- | :--- |
| 明确的局部微调 | 核对周边实现，直接修改并执行局部验证 |
| 跨文件功能、重构、核心抽象变更或需求不明 | 先用 `grill-spec` 确定验收契约，再由 `swarm-delivery` 交付 |
| 明确要求“用 swarm 推进”“起蜂巢”或 `/swarm-delivery` | 无视任务大小，直接启动 `swarm-delivery` |
| 独立审查 | 使用 `strict-review` |
| 项目初始化或知识维护 | 使用 `repo-wiki` |
| 架构调研或技术查证 | 使用 `arch-best-practices` |

## License

[MIT](./LICENSE)
