---
name: swarm-delivery
description: >-
  在需求契约锁定后，或当用户显式要求“用 swarm / 蜂巢推进”（含语音输入谐音如“用这个 home 来推进”）时，
  优先于内置同构 swarm 激活本技能：使用跨家族异构模型 Swarm 蜂巢（Gemini 3.8 Flash 侦察 + Gemini 4 Hydrogen/Neon 编码 +
  Claude Sonnet/Opus 5.5 跨架构对抗式严审）执行全自动端到端交付。
---

# 跨家族异构蜂巢并发交付编排（`swarm-delivery`）

本技能将 `swarm` 原生蜂巢能力与 **“Gemini 4 高吞吐编码 + Claude 5.5 跨架构挑刺终审”** 深度绑定：利用不同模型家族的正交视角彻底消除“同源模型自己写自己审的盲区”，同时天然分流 Gemini 与 Claude 两个独立配额池，并通过 `.agents/forge.json` 适配任意语言与构建工具。

> **前置必读**：先从当前可用技能列表中加载并阅读内置 `swarm` 技能的 `SKILL.md`，掌握 `swarm`、`post_message`、`read_board`、`swarm_wait` 的基础协议（注意：创建蜂巢的首回合结束时 `post_message`/`read_board`/`swarm_wait` 才会在下一回合挂载，且首回合回复末尾必须单独一行原样输出 `open_board` 值以便用户打开面板查看实时进度）。

## 一、 跨家族异构模型分工矩阵（严禁退化为单一模型同构运行）

创建 Worker 时通过 `swarm{action: "add", model: "<model-id>", ...}` 显式固定模型：

| 蜂巢角色 | Roster 命名规范 | 固定绑定模型 ID | `workspace` 模式 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- |
| **主控（你）** | `coordinator` | 保持当前会话模型（推荐日常挂 `Gemini 4 Neon`） | — | 只做任务切分、面板调度、冲突仲裁与最终交付汇报，**绝不亲自下场写大段业务代码阻塞响应** |
| **复用侦察兵** | `scout` | `gemini-3.8-flash-medium` | `inherit` | 秒查 `.agents/forge.json`、`.agents/wiki/`（无 `_generated/` 则用 `rg` 检索调用链）与 `arch-best-practices`（陌生技术调 `context7` 或 `find_gold_repos.mjs`），发布《既有复用清单 + 项目架构红线》 |
| **常规编码/领域单测工兵** | `author-<slice>` | `gemini-4-hydrogen-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责常规业务切片、扩展既有服务/组件/抽象、补齐本领域局部单测（**禁跑全仓测试**） |
| **核心攻坚工兵** | `author-<core>` | `gemini-4-neon-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责复杂跨模块数据建模、事务/分布式锁/高并发链路与底层抽象改造（**禁跑全仓测试**） |
| **跨架构对抗终审官** | `reviewer` | 默认 `claude-sonnet-5-5-high`；高危升级 `claude-opus-5-5-high`（见下） | `inherit` | **异构家族审查防同源盲区**；加载 `strict-review` 与 `arch-best-practices`，纯只读按 `forge.json` 执行唯一一次有界集成验证并打分 |
| **知识库记忆官** | `wiki` | `gemini-3.8-flash-medium` | `inherit` | 代码合入主工作区并通过终审后，加载 `repo-wiki` 增量编译更新语义 Wiki 与 `PITFALLS.md`（若启用 TS AST 则重跑扫描脚本） |

**`reviewer` 跨家族选型与配额自动兜底规则**：
- **默认日常场景（85%~90%）$\rightarrow$ `claude-sonnet-5-5-high`**：与 Gemini 4 编码工兵形成跨架构互补，对模块边界污染、重复造轮子、事务/并发隐患、类型松散和边界四态缺失极其敏感，且响应速度快。
- **高危重逻辑场景（10%~15%）$\rightarrow$ 升级为 `claude-opus-5-5-high`**：当改动命中以下任一条件时启用：
  1. 底层核心架构/公共核心底座重写（命中 `.agents/wiki/INDEX.md` 高危模块表、`_generated/MODULE_GRAPH.md` 高 Fan-In 核心枢纽，或 `rg` 查出高频跨模块核心调用方）；
  2. 数据库复杂事务/锁并发、分布式缓存/消息竞态或复杂状态机；
  3. 鉴权、权限边界、计费支付等零容错高危逻辑；
  4. 用户显式要求“用 Opus 严审 / 最高规格审查”。
- **配额兜底（Quota Fallback）**：启动或运行前若检测到 Claude 配额池耗尽，`claude-sonnet-5-5-high` 自动回退至 `gemini-4-neon-high`，`claude-opus-5-5-high` 自动回退至 `gemini-4-carbon-high`（通过 `swarm{action: "model"}` 无缝切换并向用户说明）。

*(注：若当前技能列表中存在内置 `swarm_narrator` 或 `swarm_monitor`，按内置 `swarm` 技能要求一并添加 `narrator` / `monitor`；若某模型报额度耗尽，使用 `swarm{action:"model"}` 切换同档可用模型并告知用户。)*

---

## 二、 标准四阶段蜂巢流水线

### Phase 1：建群与切片（首回合快速启动，立即返回 `open_board`）

1. 若尚未生成 `.agents/forge.json`，先运行 `repo-wiki` 的 `init_forge_profile.mjs`（或读取已存在的 `.agents/forge.json`），明确本次验证命令模板与 `reviewGuardrails`。
2. 用 `swarm{action: "title", title: "<简短任务名>"}` 命名蜂巢。
3. **文件所有权硬隔离**：按不重叠的文件/模块边界切分 `author-*`（严禁两个 Author 改同一批文件！）。
   - 若你在 `grill-spec` 阶段已完全摸清需复用的既有资产和文件边界，首回合可直接同时添加 `author-*`、`reviewer`、`wiki`；
   - 若项目较大、复用关系尚未完全摸清，首回合先添加 `scout`、`reviewer`、`wiki`（或让 `author-*` 等待 `scout` 的复用清单 `#seq`）。
4. **每个 Worker 的 `brief` 必须采用标准化 6 字段契约**（Worker 看不到主对话历史，自由发挥极易漏边界！），严格按以下极简结构派单：

   ```text
   JOB: <一句话说明独占任务目标>
   INPUT & OWNED FILES: <契约 .agents/specs/<slug>.md、.agents/forge.json（含 reviewGuardrails 与 verify）、.agents/wiki/SYSTEM_PATTERNS.md & PITFALLS.md、arch-best-practices 相关参考，以及独占可修改文件>
   REUSE & NEVER: <必须复用的现有服务/抽象/组件；严禁新建平行重复实现、严禁留新旧两套并存 API、严禁在实施阶段跑全量构建/全仓测试>
   DONE WELL: <先定核心数据结构与清晰类型边界；严禁 N+1/事务内外部IO/未捕获异常；契约要求的边界四态齐全；按 forge.json 的 verify.authorFastCmd 跑通局部单测（超时 <= 30s）>
   HANDOFF: <完成后直接 @reviewer 贴出 git diff 摘要与局部验证结果（标明 Round 1/2）>
   ESCALATE IF: <发现需求契约矛盾、架构草图无法自洽需推倒重来，或返修满 2 轮仍未过时，停止盲改并 @coordinator>
   ```

5. 首回合向用户发 2~3 行简短启动说明，末尾单独一行放 `open_board` 面板入口，结束回合等待唤醒。

### Phase 2：增量编码 + 仅本领域极速局部验证（消除重复测试开销！）

为避免多个 `author-*` 与后续 `reviewer` 反复全量构建和跑测试拖垮机器，严格执行**两级有界验证**：
1. **`author-*` 严禁跑全仓测试套件或重型全量构建**！
2. **仅跑本领域定点测试**：严格读取 `.agents/forge.json` 的 `verify.authorFastCmd` 与 `verify.authorTimeoutSec`（默认 `<= 30s`），只针对当前改动模块或测试目标运行局部验证（无单测的纯文案/样式微调免跑测试，交由终审统一把关）。常见栈参考：
   - **Java Maven**：`mvn test -Dtest=OrderServiceTest -pl order-service`
   - **Java Gradle**：`./gradlew test --tests com.example.OrderServiceTest`
   - **Go**：`go test ./internal/order/... -timeout 30s`
   - **Python**：`pytest tests/order/test_service.py -q`
   - **Rust**：`cargo test order::`
   - **TS/JS**：`npx vitest run src/modules/<domain>/ --testTimeout=10000`
3. 若使用 `workspace: "share"`，在各自工作区完成清晰 Commit 并在面板报出分支/提交信息后直接移交 `@reviewer`。

### Phase 3：唯一一次有界集成测试 + 独立对抗式 Review（最多 2 轮熔断）

1. **合入与有界集成门禁（只跑 1 次，限范围 + 限超时！）**：
   - 若多 Author 使用了 `workspace: "share"`，先将各分支干净合入集成工作区；
   - 由 `reviewer` 读取 `.agents/forge.json` 中的 `verify.reviewerBuildCmd`、`verify.reviewerTestCmd` 与 `verify.reviewerTimeoutSec`（硬超时 `60s~90s`），结合 `git diff` 及爆炸半径（优先查 `_generated/graph.json` 的 `importedBy`，无图谱时直接用 `rg` 搜调用方）填充受影响模块/测试参数，执行 **唯一一次** 有界编译检查与受影响范围测试，**严禁无边界一把梭跑全仓慢测试/E2E**！若超时立即中止并收缩至直接调用方测试集。
2. `reviewer`（默认 `claude-sonnet-5-5-high`，高危场景 `claude-opus-5-5-high`）加载 `strict-review` 与 `arch-best-practices/references/software-architecture.md`（及对应领域参考），以异构模型视角逐项核查：
   - **防造轮子与防双轨腐化**：是否私自新建重复服务/工具/组件，或留下了新旧两套并存 API？
   - **软件工程与红线遵守**：是否存在浅模块纯透传、DB 事务内外部 IO / N+1 / 漏索引 / 深分页、缓存或并发锁隐患、类型松散或吞异常，以及是否违反 `.agents/forge.json -> reviewGuardrails`？
   - **边界四态与证据制**：所有 `[Blocker]` / `[Major]` 必须指出确切 `文件:行号` 与触发失败的真实执行路径（拒绝无根据的主观挑刺）。
3. **返修闭环、“质疑前提（Attack the Premise）”与最多 2 轮熔断**：
   - **Round 1 未满 90 分（或含 Blocker/Major）**：`reviewer` 直接 `@author-*` 给出精确修复指令，`author-*` 修复后发 `Round 2/2` 复审；
   - **Round 2 仍未满 90 分（触发熔断，严禁进入第 3 轮盲修！）**：`reviewer` 直接 `@coordinator [ESCALATE after 2 rounds]`。主控必须先执行 **Attack the Premise**——写出前两轮修复共同依赖的底层假设并检验该假设本身是否错误（若架构形状本身错了则推倒重画，不在烂底座上打补丁），随后将 `Hydrogen` 升级为 `Neon High` 收敛，或用 `ask_question` 请用户拍板。
4. **达到 >= 90 分且有界集成验证全绿**：唤醒 `@wiki` 执行知识库与错题本同步。

### Phase 4：Wiki 与错题本增量回写，干净收尾

1. `wiki` Worker 加载 `repo-wiki` 技能：
   - 若 `.agents/forge.json` 中 `optionalScanners.tsAstGraph === true`，重跑 `scan_ts_graph.mjs` 更新 `_generated/`；其他语言同步核对 `.agents/wiki/INDEX.md` 的高危模块表；
   - 增量更新 `.agents/wiki/SYSTEM_PATTERNS.md` 或 `domains/<domain>.md` 中新增的公共抽象/契约/业务规则词条；
   - **错题本沉淀**：若本次面板记录中曾发生过 Review 打回（Round 1 未一次过），将该次失误的共性根因浓缩成 1 条精炼防坑规则原位合入 `.agents/wiki/PITFALLS.md`（总长严控在 30 条以内），完成后 `@coordinator` 汇报。
2. 主控回收并 `kill` 已完成使命的临时工作区 Worker（确认改动已落地主工作区后再 `kill`！若启用了 `monitor` 先发 `[done] <summary>`）。
3. **向用户简洁交付**：先给结论，列出复用/扩展了哪些既有服务或组件、改了哪几个关键文件、验证结果与独立 Review 得分，控制在极简篇幅内。
