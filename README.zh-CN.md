<div align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="Swarm Forge Logo" />
  <h1>agy-swarm-forge</h1>
  <p><strong>从 60 分“能跑就行”到 95 分“免督促一次交付”的通用异构多代理工程方法论插件</strong></p>
  <p>
    <a href="./README.md">English</a> · 简体中文
  </p>
</div>

---

**`agy-swarm-forge`** (v2.0) 是一套面向 **Google Antigravity**（同时兼容 `npx skills`）的**语言无关端到端研发方法论插件**，原生适配 **Java（Maven / Gradle）、Go、Python、Rust、TypeScript / JavaScript 及多语言混合仓库**。

> 本仓库基于上游 [MICAHFANG/agy-swarm-forge](https://github.com/MICAHFANG/agy-swarm-forge) 改造，采用 **Layer 1（语言无关微内核）+ Layer 2（`.agents/forge.json` 项目画像契约）** 的轻量双层架构，在保持跨语言通用性的同时保留工程审查的锐度。

---

## 核心架构：Layer 1 微内核 + Layer 2 项目画像

### Layer 1：语言无关核心方法论（Core Kernel）
- **`rules/AGENTS.md`**：反黑盒一句话意图播报、严禁倾倒冗长技术实现计划、**既有抽象与资产复用优先（Extend Before You Reinvent）**、消灭“一件事两套写法”、智能分级与强制 Swarm 路由。
- **`grill-spec`**：先查代码与实证（能查到或跑 10 行脚本测出来的绝不问人），再读取 `.agents/forge.json` 中的 `projectKind` 与 `grillFocus` 自适应提出带 `(Recommended)` 的选择题，落盘 30~60 行极简验收契约 `.agents/specs/<slug>.md`。
- **`swarm-delivery`**：**Gemini 4 高吞吐编码 + Claude Sonnet/Opus 5.5 跨家族对抗终审**，含 6 字段 `NEVER` Brief、多作者文件隔离、**两级有界验证**与 **最多 2 轮 `Attack-the-Premise` 熔断**。
- **`strict-review`**：证据制 100 分只读门禁（`>= 90` 且零 Blocker/Major 放行），逐条核对 `.agents/forge.json -> reviewGuardrails`，并统一跑一次受影响范围构建与测试。
- **`repo-wiki`**：自动初始化 `.agents/forge.json` 与增量编译型语义知识库（`INDEX.md`、高危模块表、`SYSTEM_PATTERNS.md`、`domains/`、`PITFALLS.md` 错题本严控 30 条以内）。*（若仓库包含 TS/JS，内置 `scan_ts_graph.mjs` 与离线交互看板 `graph-viewer.html` 仍作为可选增强器保留。）*
- **`arch-best-practices`**：通用必读 `software-architecture.md`（深模块、单向依赖、先减后加），配合可选基础设施原则手册及多语言高信噪比开源标杆检索脚本 `find_gold_repos.mjs`。
- **`hooks.json`**：`SessionStart` 毫秒级探测 `.agents/forge.json`、`.agents/wiki/` 或主流工程构建清单并注入上下文（支持 `jq` 与 `python3` 双兜底）。

### Layer 2：`.agents/forge.json` 项目画像契约
无需编写复杂的语言扩展包，运行 `init_forge_profile.mjs` 即可为项目自动生成专属画像。例如 **Java 多模块 Maven + Spring Boot** 后端项目：

```json
{
  "schemaVersion": 1,
  "projectName": "order-platform",
  "projectKind": "backend",
  "languages": ["java"],
  "frameworks": ["spring-boot", "mybatis"],
  "infra": ["mysql", "redis"],
  "buildTool": "maven-multi-module",
  "grillFocus": [
    "api-contract",
    "transaction-boundary",
    "idempotency",
    "error-codes",
    "backward-compatibility"
  ],
  "verify": {
    "authorFastCmd": "mvn test -Dtest={{testClass}} -pl {{module}}",
    "authorTimeoutSec": 30,
    "reviewerBuildCmd": "mvn test-compile -pl {{affectedModules}} -am",
    "reviewerTestCmd": "mvn test -pl {{affectedModules}}",
    "reviewerTimeoutSec": 90
  },
  "reviewGuardrails": [
    "禁止在 @Transactional 事务内调用 Feign/HTTP 外部接口",
    "禁止用裸 Map<String, Object> 透传领域对象或直接暴露 DO"
  ],
  "optionalScanners": {
    "tsAstGraph": false
  }
}
```

---

## 核心工作流

```mermaid
flowchart LR
  A["用户提出需求"] --> B{"颗粒度路由"}
  B -->|"5分钟内单文件微调"| C["极速直出通道\n查复用 -> 修改 -> 按 forge.json 快检"]
  B -->|"跨文件新功能 / 重构 / 强制口令"| D["1. grill-spec\n静默查证 + 自适应选择题拷问"]
  D --> E["锁定极简契约\n.agents/specs/*.md"]
  E --> F["2. swarm-delivery\n异构模型蜂巢并发推进"]
  subgraph Swarm["跨模型家族异构 Swarm 蜂巢闭环"]
    S1["scout (Gemini 3.8 Flash)\nforge.json + Wiki / rg 爆炸半径"] --> S2["author-* (Gemini 4 Hydrogen / Neon High)\n6字段NEVER契约 + 局部秒测 <=30s"]
    S2 --> S3["reviewer (Claude Sonnet / Opus 5.5 High)\n跨架构对抗终审 + 有界集成验证 >= 90"]
    S3 -->|"未达标打回 (最多2轮)"| S2
    S3 -->|"满2轮先质疑前提防空转"| H["主控自动升模或提炼单点决策"]
    S3 -->|"通过并合入"| S4["wiki (Gemini 3.8 Flash)\n增量更新 Wiki + PITFALLS错题本"]
  end
  F --> Swarm
  Swarm --> G["一次性向用户交付 95 分成品"]
```

---

## 跨家族异构模型分工矩阵

| 蜂巢角色 | 模型配置 | 设计原因 |
| :--- | :--- | :--- |
| **`coordinator`（主控）** | 当前会话模型（推荐 `Gemini 4 Neon`） | 保持主界面跟手响应，只做切片调度与仲裁，不下场写重代码 |
| **`scout` / `wiki`** | `gemini-3.8-flash-medium` | 低延迟查阅 `forge.json` / Wiki / `rg` 爆炸半径，及收尾知识库增量回写 |
| **`author-<slice>`（常规工兵）** | `gemini-4-hydrogen-high` | 高速完成常规业务切片、扩展既有服务/组件抽象与局部单测 |
| **`author-<core>`（核心攻坚）** | `gemini-4-neon-high` | 处理复杂跨模块建模、数据库事务与并发锁链路、底层抽象改造 |
| **`reviewer`（跨架构终审官）** | 默认 **`claude-sonnet-5-5-high`**<br>高危升级 **`claude-opus-5-5-high`**<br>*(配额兜底：`gemini-4-neon/carbon-high`)* | 用不同架构的 Claude 5.5 对抗挑刺 Gemini 4 产出，打破同源盲区并分流配额；涉及高危核心底座、并发锁或鉴权计费时升级 `Opus 5.5` |

---

## 快速安装

```bash
# 拷贝安装到 ~/.gemini/config/plugins/swarm-forge
./install.sh

# 本地修改调试推荐软链接模式：
./install.sh --link
```

安装后无需重启 Antigravity，下一轮对话起自动生效，也可在 **Skills & Customizations** 面板中随时开关。

---

## 日常使用姿势

1. **老项目初始化画像与知识库**（Java / Go / Python / Rust / TS 均可）：
   > “扫描当前项目技术栈，初始化 `.agents/forge.json` 画像与 `.agents/wiki/` 知识库”
   *(TS/JS 项目如有需要，可顺带运行 `scan_ts_graph.mjs` 生成组件变体索引与 `graph-viewer.html`。)*
2. **开发新功能（自动分级）**：直接描述需求，Agent 会先核对现有抽象并抛出带 `(Recommended)` 的关键业务/契约选择题，确认后自动拉起异构 Swarm 交付。
3. **强制拉起异构蜂巢**：任何时候说 **“用 swarm 推进” / “起蜂巢”** 或调用 **`/swarm-delivery`**，即可强制启动完整多代理并发与跨架构独立终审。

---

## License

[MIT](./LICENSE)
