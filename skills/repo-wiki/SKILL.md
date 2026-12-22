---
name: repo-wiki
description: >-
  初始化与增量维护通用代码仓库的 Layer 2 项目画像（`.agents/forge.json`）与语义知识库（`.agents/wiki/`），
  并在检测到 TS/JS 项目时可选调用 AST 图谱扫描器与离线交互看板。当工作区缺少 `.agents/forge.json` / `.agents/wiki/`、
  用户要求扫描项目结构，或在完成功能迭代收尾需要同步架构记忆与错题本时激活此技能。
---

# 通用仓库知识库与项目画像技能（`repo-wiki`）

本技能通过 **Layer 2 项目画像契约（`.agents/forge.json`）+ 增量编译型业务 Wiki（Karpathy `llm-wiki` 模式）**，让任何语言栈（Java / Go / Python / Rust / TS / 混合仓）都能沉淀项目复用资产、高危底座边界、有界验证命令与历史错题本。

对于 TypeScript / JavaScript 仓库，还保留了零外部依赖的确定性 AST 图谱扫描器作为**可选增强器**。

## 目录结构约定（项目根目录下）

```text
.agents/
├── forge.json                    # Layer 2 项目画像：语言/框架/基础设施、grillFocus、有界验证命令、review 分级策略、reviewGuardrails 红线
├── specs/                        # grill-spec 落盘的极简需求验收契约（30~60 行）
└── wiki/
    ├── INDEX.md                  # 知识库总入口（导航 + 核心高危模块表，LLM 增量维护）
    ├── SYSTEM_PATTERNS.md        # 分层架构、既有共享抽象清单、数据/缓存/错误处理规范
    ├── PITFALLS.md               # 高频踩坑与错题本（主键因果格式，>20 条触发裁剪，硬上限 <= 30 条）
    ├── domains/                  # 按业务域/核心特性划分的语义词条卡片（按需创建，增量覆写）
    │   └── <domain>.md
    └── _generated/               # [可选 TS/JS 增强] 由 scan_ts_graph.mjs 自动生成，禁止手改
        ├── COMPONENT_INDEX.md
        ├── MODULE_GRAPH.md
        ├── graph.json
        └── graph-viewer.html
```

---

## 操作流程

### 1. 运行 Layer 2 项目画像初始化脚本

在目标工作区运行本技能自带的 [init_forge_profile.mjs](./scripts/init_forge_profile.mjs)（零外部依赖，自动探测 Maven / Gradle / Go / Python / Rust / TS-JS 及 Docker Compose 信号）：

```bash
node "<本技能目录>/scripts/init_forge_profile.mjs" "<项目根目录绝对路径>"
# 如需根据最新依赖重算 .agents/forge.json（不会覆盖已有 .agents/wiki/ 语义文档）：
node "<本技能目录>/scripts/init_forge_profile.mjs" "<项目根目录绝对路径>" --force
```

脚本会生成 `.agents/forge.json` 及 `.agents/wiki/` 初始骨架（`INDEX.md`、`SYSTEM_PATTERNS.md`、`PITFALLS.md`）。生成后请核对 `.agents/forge.json` 中的 `verify` 命令模板（如 Maven 多模块 `-pl` 参数、Gradle 子项目名、测试过滤方式）是否贴合当前仓库真实脚本，并按需调整 `review` 策略（默认 `codex-cli`：由本机已登录 Codex CLI / GPT 执行跨家族只读终审；可选 `tiered-codex`、`tiered` 或 `gemini-only`）及 `reviewGuardrails` 硬红线。

### 2. 爆炸半径检索与可选 TS/JS AST 图谱增强

- **通用仓库（Java / Go / Python / Rust 等，或未开启 AST 增强）**：
  - 查询复用资产与调用方爆炸半径时，直接使用 `rg` 搜索核心类/接口/Service/Util 的引用方；
  - 将仓库中最关键的共享底座、跨模块核心接口和公共契约登记到 `.agents/wiki/INDEX.md` 的 **“核心高危模块 / High-Impact Modules”** 表中，避免后续改动误伤上游。
- **可选 TS/JS AST 增强器（仅当 `.agents/forge.json` 中 `optionalScanners.tsAstGraph === true` 时运行）**：
  - 若需生成精准组件变体索引、模块依赖图和离线 HTML 看板，可运行同级脚本 [scan_ts_graph.mjs](./scripts/scan_ts_graph.mjs)：
    ```bash
    node "<本技能目录>/scripts/scan_ts_graph.mjs" "<项目根目录绝对路径>"
    ```
  - 该脚本会生成 `_generated/COMPONENT_INDEX.md`、`_generated/MODULE_GRAPH.md`、`graph.json` 与离线交互式看板 `graph-viewer.html`（也可配合内置 `generative_ui` 技能在对话中展示 `graph.json` 拓扑）。

### 3. 首次初始化语义层（仅当 `SYSTEM_PATTERNS.md` 仍为初始占位符时）

1. 结合 `.agents/forge.json`、构建文件（如 `pom.xml` / `build.gradle*` / `go.mod` / `pyproject.toml` / `package.json`）及顶层目录结构摸清真实工程布局（若已生成 `_generated/MODULE_GRAPH.md` 则一并参考）。
2. 抽样阅读 3~5 个最核心的入口、基础服务或公共模块文件，提炼：
   - 真实分层与依赖方向（如 Controller/Handler $\rightarrow$ Domain Service $\rightarrow$ Repository/Client）；
   - 既有公共抽象与扩展惯例（如共用 DTO/Util/Service 组织方式、UI 组件 `variant/slot` 约定）；
   - 数据访问、事务/并发、统一错误码与外部调用超时的项目标准写法。
3. 将这些事实精炼写入 `.agents/wiki/SYSTEM_PATTERNS.md` 与 `.agents/wiki/INDEX.md`（每个文件严格控制在 **150 行以内**，只写事实与真实路径，不写空话）。

### 4. 功能迭代后的增量编译回写（Post-Delivery Wiki Update）

每次完成跨文件新功能、公共抽象扩展或模块重构后：

1. 若 `.agents/forge.json` 开启了 `optionalScanners.tsAstGraph: true`，重跑 `scan_ts_graph.mjs` 刷新 `_generated/`；其他仓库同步检查 `INDEX.md` 的核心高危模块表是否需要增补。
2. **像维护百科词条一样“原位编译更新”，严禁追加流水账（No Changelog Bloat）**：
   - 若新增或扩展了关键抽象、接口契约或业务域规则，直接原位更新 `.agents/wiki/SYSTEM_PATTERNS.md` 或 `.agents/wiki/domains/<domain>.md` 的当前状态描述；
   - 若删除或合并了旧模块，直接从词条中清理过时描述；
   - **提炼 Review 错题本与防冲突裁剪（`PITFALLS.md`）**：
     - **记根因不记日志**：若本次开发曾被 `reviewer` 打回，必须按 `- **[domain/topic]** Why: <机制根因> | Rule: <禁止 X -> 必须 Y>` 格式写入（写清“为什么错”而非“哪次错了”，绝不记日期流水账）；
     - **同主键覆写防打架（Keyed Supersede）**：写入前必查现有条目，若已存在相同 `[domain/topic]` 或近似说法，**直接整条覆写淘汰旧表述**，严禁同一毛病并存多套互相打架的说法；
     - **满 20 条强制裁剪 + 结构化退出**：当条目 **> 20 条**（或周度巡检时），执行一次全量裁剪——合并同源条目、解决冲突只留最新权威说法，并将反复出现 $\ge 2$ 次的失误推动按 **“架构收拢唯一入口 > 静态类型/编译锁死 > Lint/脚本门禁 > 行为测试”** 固化进代码或 `.agents/forge.json -> reviewGuardrails`，固化后立即从 `PITFALLS.md` 删除该文字规则（硬上限 `<= 30` 条）；
   - 同步更新 `.agents/wiki/INDEX.md` 中的域词条链接表。

### 5. 可选：周度自我进化巡检（配合 Antigravity `/schedule`）

若用户希望定期迭代团队规范，可建议创建每周一次的定时任务（运行在 `Gemini 4 Neon`）：读取 `.agents/wiki/PITFALLS.md` 中反复出现的最高频痛点，向用户提议 **唯一 1 条** 最具杠杆率的 `SYSTEM_PATTERNS.md`、`.agents/forge.json -> reviewGuardrails` 或项目级 `.agents/rules/` 改进草案，待用户确认后生效。
