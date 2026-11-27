---
name: swarm-delivery
description: >-
  在需求契约锁定后，或当用户显式要求“用 swarm / 蜂巢推进”（含语音输入谐音如“用这个 home 来推进”）时，
  优先于内置同构 swarm 激活本技能：使用分级异构 Swarm 蜂巢（Gemini 3.8 Flash 侦察与预检 + Gemini 4 Hydrogen/Neon 编码 +
  分级终审：日常独立 Gemini 4 Neon 零 Claude 消耗，高危场景 Flash 预检打包后启用 Claude 5.5 单轮瘦身手术刀终审）执行端到端交付。
---

# 分级异构蜂巢并发交付编排（`swarm-delivery`）

本技能将 `swarm` 原生蜂巢能力与 **“Gemini 4 高吞吐编码 + 配额智能分级终审”** 深度绑定：日常 85%~90% 常规任务采用隔离只读的 `Gemini 4 Neon` 终审（0 Claude 消耗），仅在 10%~15% 高危核心改动或用户显式要求时，通过 **Flash 前置编译打包 + Claude 5.5 单轮手术刀终审** 发挥跨家族审查价值并把 Claude Token 消耗压低 75%~85%。具体策略可通过 `.agents/forge.json -> review` 按项目定制。

> **前置必读**：先从当前可用技能列表中加载并阅读内置 `swarm` 技能的 `SKILL.md`，掌握 `swarm`、`post_message`、`read_board`、`swarm_wait` 的基础协议（注意：创建蜂巢的首回合结束时 `post_message`/`read_board`/`swarm_wait` 才会在下一回合挂载，且首回合回复末尾必须单独一行原样输出 `open_board` 值以便用户打开面板查看实时进度）。

## 一、 分级异构模型分工矩阵（严禁退化为单会话自己写自己审）

创建 Worker 时通过 `swarm{action: "add", model: "<model-id>", ...}` 显式固定模型，并读取 `.agents/forge.json -> review`：

| 蜂巢角色 | Roster 命名规范 | 固定绑定模型 ID | `workspace` 模式 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- |
| **主控（你）** | `coordinator` | 保持当前会话模型（推荐日常挂 `Gemini 4 Neon`） | — | 只做任务切分、面板调度、冲突仲裁与最终交付汇报，**绝不亲自下场写大段业务代码阻塞响应** |
| **复用侦察 & 预检官** | `scout`（兼 `verifier`） | `gemini-3.8-flash-medium` | `inherit` | 秒查 `.agents/forge.json`、`.agents/wiki/`（无 `_generated/` 则用 `rg`）与 `arch-best-practices` 发布复用清单；高危走 Claude 终审时负责先跑通有界构建/单测并打包 Pre-Review Packet |
| **常规编码/领域单测工兵** | `author-<slice>` | `gemini-4-hydrogen-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责常规业务切片、扩展既有服务/组件/抽象、补齐本领域局部单测（**禁跑全仓测试**） |
| **核心攻坚工兵** | `author-<core>` | `gemini-4-neon-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责复杂跨模块数据建模、事务/分布式锁/高并发链路与底层抽象改造（**禁跑全仓测试**） |
| **独立对抗终审官** | `reviewer`（二轮复核用 `reviewer-r2`） | 按 `forge.json -> review.strategy` 分级：日常 `gemini-4-neon-high`；高危/点名 `claude-sonnet-5-5-high`（二轮复核固定交回 `gemini-4-neon-high`；配额兜底 `gemini-4-carbon-high`） | `inherit` | 加载 `strict-review` 与 `arch-best-practices` 只读审查并打分；日常态负责跑一次有界集成验证，Claude 瘦身态直接审阅 Pre-Review Packet |
| **知识库记忆官** | `wiki` | `gemini-3.8-flash-medium` | `inherit` | 代码合入主工作区并通过终审后，加载 `repo-wiki` 增量编译更新语义 Wiki 与 `PITFALLS.md`（若启用 TS AST 则重跑扫描脚本） |

**`reviewer` 分级选型与 `.agents/forge.json -> review` 策略规则**：

1. **`strategy: "tiered"`（默认，方案 A）**：
   - **日常常规任务（85%~90%）$\rightarrow$ `defaultReviewerModel`（默认 `gemini-4-neon-high`）**：独立全新只读上下文审查，消除作者脑补盲区，**0 Claude 额度消耗**；
   - **高危重逻辑或用户点名（10%~15%）$\rightarrow$ `highRiskReviewerModel`（默认 `claude-sonnet-5-5-high`；仅当用户显式要求“用 Opus 严审 / 最高规格审查”时才用 `claude-opus-5-5-high`）**。命中以下任一条件即触发：
     1. 底层核心架构/公共核心底座重写（命中 `.agents/wiki/INDEX.md` 高危模块表、`_generated/MODULE_GRAPH.md` 高 Fan-In 核心枢纽，或 `rg` 查出高频跨模块核心调用方）；
     2. 数据库复杂事务/锁并发、分布式缓存/消息竞态或复杂状态机；
     3. 鉴权、权限边界、计费支付等零容错高危逻辑；
     4. 用户显式要求“用 Claude 终审 / 跨模型审查”。
   - **配额兜底（`quotaFallbackModel`）**：检测到 Claude 配额池耗尽时自动切换至 `gemini-4-carbon-high`（通过 `swarm{action: "model"}` 无缝切换并告知用户）。
2. **`strategy: "gemini-only"`**：日常任务用 `gemini-4-neon-high`，高危任务用 `gemini-4-carbon-high`（全程 0 Claude 额度消耗）。
3. **`strategy: "always-claude"`**：所有任务均使用 `highRiskReviewerModel`，并强制开启 Flash 预检打包 + `claudeMaxRounds: 1` 控本。

*(注：若当前技能列表中存在内置 `swarm_narrator` 或 `swarm_monitor`，按内置 `swarm` 技能要求一并添加 `narrator` / `monitor`；若某模型报额度耗尽，使用 `swarm{action:"model"}` 切换同档可用模型并告知用户。)*

---

## 二、 标准四阶段蜂巢流水线

### Phase 1：建群与切片（首回合快速启动，立即返回 `open_board`）

1. 若尚未生成 `.agents/forge.json`，先运行 `repo-wiki` 的 `init_forge_profile.mjs`（或读取已存在的 `.agents/forge.json`），确认 `verify`、`review` 策略与 `reviewGuardrails`。
2. 用 `swarm{action: "title", title: "<简短任务名>"}` 命名蜂巢，并根据本次是否命中高危条件选定 `reviewer` 模型。
3. **文件所有权硬隔离**：按不重叠的文件/模块边界切分 `author-*`（严禁两个 Author 改同一批文件！）。
   - 若本次走 `gemini-4-neon-high` 日常审查且已在 `grill-spec` 阶段摸清复用关系，首回合可直接同时添加 `author-*`、`reviewer`、`wiki`；
   - 若项目较大、或本次将唤醒 Claude 终审（需由 `scout` 兼任预检打包官），首回合务必添加 `scout`（`gemini-3.8-flash-medium`）与 `author-*`、`reviewer`、`wiki`。
4. **每个 Worker 的 `brief` 必须采用标准化 6 字段契约**（Worker 看不到主对话历史，自由发挥极易漏边界！），严格按以下极简结构派单：

   ```text
   JOB: <一句话说明独占任务目标>
   INPUT & OWNED FILES: <契约 .agents/specs/<slug>.md、.agents/forge.json（含 reviewGuardrails 与 verify）、.agents/wiki/SYSTEM_PATTERNS.md & PITFALLS.md、arch-best-practices 相关参考，以及独占可修改文件>
   REUSE & NEVER: <必须复用的现有服务/抽象/组件；严禁新建平行重复实现、严禁留新旧两套并存 API、严禁在实施阶段跑全量构建/全仓测试>
   DONE WELL: <先定核心数据结构与清晰类型边界；严禁 N+1/事务内外部IO/未捕获异常；契约要求的边界四态齐全；按 forge.json 的 verify.authorFastCmd 跑通局部单测（超时 <= 30s）>
   HANDOFF: <日常 Gemini 审查模式完成后直接 @reviewer；高危 Claude 审查模式完成后 @scout 进行预检打包（标明 Round 1/2）>
   ESCALATE IF: <发现需求契约矛盾、架构草图无法自洽需推倒重来，或返修满 2 轮仍未过时，停止盲改并 @coordinator>
   ```

5. 首回合向用户发 2~3 行简短启动说明（注明本次采用日常 Gemini 审查还是高危瘦身 Claude 审查），末尾单独一行放 `open_board` 面板入口，结束回合等待唤醒。

### Phase 2：增量编码 + 仅本领域极速局部验证（消除重复测试开销！）

为避免多个 `author-*` 与后续 `reviewer` 反复全量构建和跑测试拖垮机器，严格执行**两级有界验证**：
1. **`author-*` 严禁跑全仓测试套件或重型全量构建**！
2. **仅跑本领域定点测试**：严格读取 `.agents/forge.json` 的 `verify.authorFastCmd` 与 `verify.authorTimeoutSec`（默认 `<= 30s`），只针对当前改动模块或测试目标运行局部验证（无单测的纯文案/样式微调免跑测试，交由后续门禁统一把关）。常见栈参考：
   - **Java Maven**：`mvn test -Dtest=OrderServiceTest -pl order-service`
   - **Java Gradle**：`./gradlew test --tests com.example.OrderServiceTest`
   - **Go**：`go test ./internal/order/... -timeout 30s`
   - **Python**：`pytest tests/order/test_service.py -q`
   - **Rust**：`cargo test order::`
   - **TS/JS**：`npx vitest run src/modules/<domain>/ --testTimeout=10000`
3. 若使用 `workspace: "share"`，在各自工作区完成清晰 Commit 并在面板报出分支/提交信息后按流转移交。

### Phase 3：预检打包门禁 + 单轮瘦身终审（最多 2 轮熔断）

1. **合入与预检打包门禁（Pre-Verify & Compact Packet Gate）**：
   - 若多 Author 使用了 `workspace: "share"`，先将各分支干净合入集成工作区。
   - **当本次将唤醒 Claude 终审（且 `review.preVerifyWithFlash !== false`）时，强制先由 `scout`/`verifier`（`gemini-3.8-flash-medium`）执行机械预检**：
     1. 按 `.agents/forge.json` 的 `verify.reviewerBuildCmd`、`verify.reviewerTestCmd` 与 `verify.reviewerTimeoutSec`（`60s~90s`）执行唯一一次受影响范围构建与测试；
     2. **红灯即刻打回**：只要编译或单测失败，直接 `@author-*` 修复——**严禁在构建/测试红灯时唤醒 Claude**；
     3. **绿灯打包投喂**：编译与测试全绿后，在面板输出一份精简 **Pre-Review Packet**（**严控在 `< 3000 tokens`**）：包含 `.agents/specs/<slug>.md` 验收清单、`git diff --stat` 与关键 Diff Hunk、`rg`/`graph.json` 上游调用方爆炸半径摘要、构建/单测通过摘要、以及适用的 `reviewGuardrails` 与 `PITFALLS` 条目，然后 `@reviewer` 介入。
   - **当本次为日常 `gemini-4-neon-high` 审查且未单独跑预检时**：直接由 `reviewer` 执行上述唯一一次有界构建与影响面测试并审查。
2. **只读对抗式审查与 Claude 单轮额度红线（`claudeMaxRounds: 1`）**：
   - `reviewer` 加载 `strict-review` 与 `arch-best-practices/references/software-architecture.md`（及对应领域参考）输出证据制裁决（所有 `[Blocker]`/`[Major]` 必须标明 `文件:行号` 与触发路径）；
   - **若 `reviewer` 为 Claude 5.5**：直接审阅 Pre-Review Packet，**禁止重跑 Maven/Gradle/`tsc`/测试命令**，额外定向查阅源码不超过 **2~3 个关键文件**，把 Claude 额度 100% 用在抓架构缺陷、事务/并发隐患、边界漏态与类型安全上。
3. **返修闭环、“质疑前提（Attack the Premise）”与最多 2 轮熔断**：
   - **Round 1 未满 90 分（或含 Blocker/Major）**：`reviewer` 直接 `@author-*` 给出精确修复指令；
   - **Round 2 复核交回 Gemini（0 Claude 二次消耗）**：若 Round 1 由 Claude 审出 `CHANGES_REQUESTED` 且 `claudeMaxRounds: 1`，`author-*` 修复完成后**不再唤醒原 Claude 节点**，改由主控或调度流将 **Round 2/2 复核**交由 `gemini-4-neon-high`（添加 `reviewer-r2` 并附上 Round 1 Blocker/Major 清单与最新 Diff）逐项核验并通过有界测试——**彻底杜绝 Claude 在两轮拉锯中烧光额度**；
   - **Round 2 仍未满 90 分（触发熔断，严禁进入第 3 轮盲修！）**：`@coordinator [ESCALATE after 2 rounds]`。主控必须先执行 **Attack the Premise**——写出前两轮修复共同依赖的底层假设并检验该假设本身是否错误（架构形状错则推倒重画，不在烂底座上打补丁），随后将 `Hydrogen` 升级为 `Neon High` 收敛，或用 `ask_question` 请用户拍板。
4. **达到 >= 90 分且有界集成验证全绿**：唤醒 `@wiki` 执行知识库与错题本同步。

### Phase 4：Wiki 与错题本增量回写，干净收尾

1. `wiki` Worker 加载 `repo-wiki` 技能：
   - 若 `.agents/forge.json` 中 `optionalScanners.tsAstGraph === true`，重跑 `scan_ts_graph.mjs` 更新 `_generated/`；其他语言同步核对 `.agents/wiki/INDEX.md` 的高危模块表；
   - 增量更新 `.agents/wiki/SYSTEM_PATTERNS.md` 或 `domains/<domain>.md` 中新增的公共抽象/契约/业务规则词条；
   - **错题本沉淀**：若本次面板记录中曾发生过 Review 打回（Round 1 未一次过），将该次失误的共性根因浓缩成 1 条精炼防坑规则原位合入 `.agents/wiki/PITFALLS.md`（总长严控在 30 条以内），完成后 `@coordinator` 汇报。
2. 主控回收并 `kill` 已完成使命的临时工作区 Worker（确认改动已落地主工作区后再 `kill`！若启用了 `monitor` 先发 `[done] <summary>`）。
3. **向用户简洁交付**：先给结论，列出复用/扩展了哪些既有服务或组件、改了哪几个关键文件、有界验证结果、审查路径（Gemini 日常 / Claude 瘦身单轮终审）与最终得分，控制在极简篇幅内。
