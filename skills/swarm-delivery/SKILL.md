---
name: swarm-delivery
description: >-
  在需求契约锁定后，或当用户显式要求“用 swarm / 蜂巢推进”（含语音输入谐音如“用这个 home 来推进”）时，
  优先于内置同构 swarm 激活本技能：使用分级异构 Swarm 蜂巢（Gemini 3.8 Flash 侦察与预检 + Gemini 4 Hydrogen/Neon 编码 +
  默认通过本机 Codex CLI 调度 GPT 只读跨家族终审，亦支持 tiered-codex / tiered / gemini-only 策略）执行端到端交付。
---

# 分级异构蜂巢并发交付编排（`swarm-delivery`）

本技能将 `swarm` 原生蜂巢能力与 **“Gemini 4 高吞吐编码 + 跨家族只读终审（默认本机 Codex CLI / GPT，零 Claude 消耗）”** 深度绑定：利用异构模型视角消除同源盲区，同时通过前置有界验证与单轮复核机制省掉重复构建和二审开销。具体策略由 `.agents/forge.json -> review` 驱动。

> **前置必读**：先从当前可用技能列表中加载并阅读内置 `swarm` 技能的 `SKILL.md`，掌握 `swarm`、`post_message`、`read_board`、`swarm_wait` 的基础协议（注意：创建蜂巢的首回合结束时 `post_message`/`read_board`/`swarm_wait` 才会在下一回合挂载，且首回合回复末尾必须单独一行原样输出 `open_board` 值以便用户打开面板查看实时进度）。

## 一、 分级异构模型分工矩阵（严禁退化为单会话自己写自己审）

创建 Worker 时通过 `swarm{action: "add", model: "<model-id>", ...}` 显式固定模型，并读取 `.agents/forge.json -> review`：

| 蜂巢角色 | Roster 命名规范 | 固定绑定模型 ID | `workspace` 模式 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- |
| **主控（你）** | `coordinator` | 保持当前会话模型（推荐日常挂 `Gemini 4 Neon`） | — | 只做任务切分、面板调度、冲突仲裁与最终交付汇报，**绝不亲自下场写大段业务代码阻塞响应** |
| **复用侦察官** | `scout` | `gemini-3.8-flash-medium` | `inherit` | 秒查 `.agents/forge.json`、`.agents/wiki/`（无 `_generated/` 则用 `rg`）与 `arch-best-practices` 发布复用清单与高危模块边界 |
| **常规编码/领域单测工兵** | `author-<slice>` | `gemini-4-hydrogen-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责常规业务切片、扩展既有服务/组件/抽象、补齐本领域局部单测（**禁跑全仓测试**） |
| **核心攻坚工兵** | `author-<core>` | `gemini-4-neon-high` | 多作者并发用 `share`，单作者用 `inherit` | 负责复杂跨模块数据建模、事务/分布式锁/高并发链路与底层抽象改造（**禁跑全仓测试**） |
| **独立对抗终审官** | `reviewer`（二轮复核用 `reviewer-r2`） | 按 `forge.json -> review.strategy` 选型（见下表） | `inherit` | 执行唯一一次有界集成验证并产出 100 分只读审查裁决；`codex-cli` 模式下挂 `gemini-4-neon-medium` 稳定调度壳驱动本机 GPT 审查 |
| **知识库记忆官** | `wiki` | `gemini-3.8-flash-medium` | `inherit` | 代码合入主工作区并通过终审后，加载 `repo-wiki` 增量编译更新语义 Wiki 与 `PITFALLS.md`（若启用 TS AST 则重跑扫描脚本） |

**`.agents/forge.json -> review.strategy` 四种可选策略（默认 `codex-cli`）**：

1. **`strategy: "codex-cli"`（默认，0 Claude 额度 + 本机 ChatGPT/GPT 跨家族终审）**：
   - `reviewer` 使用 **`gemini-4-neon-medium`** 作为稳定调度壳：先可靠跑通 `.agents/forge.json` 有界构建与测试（红灯直接打回 Author），全绿后运行 `strict-review/scripts/review_with_codex.mjs` 调用本机 `codex exec -s read-only` 让 GPT 出具 Round 1 审查裁决并原样发到面板；
   - **`codexMaxRounds: 1`（默认）**：若 Round 1 GPT 给出 `CHANGES_REQUESTED`，`author-*` 修复后交由 `reviewer-r2`（`gemini-4-neon-high`）逐项核对修复并重跑有界验证（不重复消耗 GPT 额度；如团队希望二审也走 GPT，可将 `codexMaxRounds` 改为 `2`）；
   - **自动兜底**：若 `review_with_codex.mjs` 返回非零退出码（本机未装 `codex`、未登录、超限或超时），`reviewer` 在面板注明原因并自动回退到独立 `gemini-4-neon-high`（高危任务使用 `gemini-4-carbon-high`）完成审查。
2. **`strategy: "tiered-codex"`（日常纯 Gemini + 高危/点名才用 Codex GPT）**：
   - 日常 85%~90% 常规任务直接由 `reviewer`（`gemini-4-neon-high`）独立只读审查；
   - 仅当命中高危条件（核心高 Fan-In 底座、复杂数据库事务/锁并发、鉴权计费、或用户点名“用 GPT/Codex 审”）时，走上述 `gemini-4-neon-medium` + `review_with_codex.mjs` 跨家族审查。
3. **`strategy: "tiered"`（日常纯 Gemini + 高危单轮瘦身 Claude 5.5）**：
   - 日常 85%~90% 任务用 `gemini-4-neon-high`；高危 10%~15% 或用户点名“用 Claude 终审”时，先由 `scout`（`gemini-3.8-flash-medium`）跑绿构建测试并打包 `< 3000 tokens` 的 Pre-Review Packet，再唤醒 `claude-sonnet-5-5-high`（仅显式点名 Opus 时用 `claude-opus-5-5-high`）做单轮手术刀审查（`claudeMaxRounds: 1`），Round 2 复核交回 `gemini-4-neon-high`；Claude 配额耗尽自动回退 `gemini-4-carbon-high`。
4. **`strategy: "gemini-only"`（纯 Gemini 零外部依赖流）**：
   - 日常使用 `gemini-4-neon-high`，高危使用 `gemini-4-carbon-high`。

*(注：若当前技能列表中存在内置 `swarm_narrator` 或 `swarm_monitor`，按内置 `swarm` 技能要求一并添加 `narrator` / `monitor`；若某模型报额度耗尽，使用 `swarm{action:"model"}` 切换同档可用模型并告知用户。)*

---

## 二、 标准四阶段蜂巢流水线

### Phase 1：建群与切片（首回合快速启动，立即返回 `open_board`）

1. 若尚未生成 `.agents/forge.json`，先运行 `repo-wiki` 的 `init_forge_profile.mjs`（或读取已存在的 `.agents/forge.json`），确认 `review` 策略与 `reviewGuardrails`；单项目仓库确认 `verify.configured !== false`（若存在 `verify.subprojects` 多子项目混合仓，**不在 Phase 1 因无关未配置子项目阻塞启动**，延后至影响面映射时按实际命中子项目校验 `configured !== false`）。若为 Git 仓库，先记录当前基线提交 `BASE_SHA=$(git --no-optional-locks rev-parse HEAD)`（供多作者合入或已提交变更后准确计算全量 Diff）。
2. 用 `swarm{action: "title", title: "<简短任务名>"}` 命名蜂巢，按 `.agents/forge.json -> review.strategy` 为 `reviewer` 绑定对应模型（`codex-cli` 绑定 `gemini-4-neon-medium` 调度壳）。
3. **文件所有权硬隔离**：按不重叠的文件/模块边界切分 `author-*`（严禁两个 Author 改同一批文件！）。
   - 若你在 `grill-spec` 阶段已摸清复用关系和文件边界，首回合可直接添加 `author-*`、`reviewer`、`wiki`（大型仓库或需 Claude Pre-Verify 时同步添加 `scout`）。
4. **每个 Worker 的 `brief` 必须采用标准化 6 字段契约**（Worker 看不到主对话历史，自由发挥极易漏边界！）：
   - 给 `author-*` 的 Brief：
     ```text
     JOB: <一句话说明独占任务目标>
     INPUT & OWNED FILES: <契约 .agents/specs/<slug>.md、.agents/forge.json（含 reviewGuardrails 与 verify）、.agents/wiki/SYSTEM_PATTERNS.md & PITFALLS.md、arch-best-practices 相关参考，以及独占可修改文件>
     REUSE & NEVER: <必须复用的现有服务/抽象/组件；严禁新建平行重复实现、严禁留新旧两套并存 API、严禁在实施阶段跑全量构建/全仓测试>
     DONE WELL: <先定核心数据结构与清晰类型边界；严禁 N+1/事务内外部IO/未捕获异常；契约要求的边界四态齐全；按 forge.json 的 verify.authorFastCmd 跑通局部单测（超时 <= 30s）>
     HANDOFF: <完成后直接 @reviewer 贴出 git diff 摘要与局部验证结果（标明 Round 1/2）；若为 tiered-claude 模式先 @scout 预检打包>
     ESCALATE IF: <发现需求契约矛盾、架构草图无法自洽需推倒重来，或返修满 2 轮仍未过时，停止盲改并 @coordinator>
     ```
   - 给 `reviewer` 的 Brief（`codex-cli` 模式时显式指明 `review_with_codex.mjs` 脚本路径、契约路径、策略及失败兜底模型）。
5. 首回合向用户发 2~3 行简短启动说明（注明本次审查策略），末尾单独一行放 `open_board` 面板入口，结束回合等待唤醒。

### Phase 2：增量编码 + 仅本领域极速局部验证（消除重复测试开销！）

严格执行**两级有界验证**：
1. **`author-*` 严禁跑全仓测试套件或重型全量构建**！
2. **仅跑本领域定点测试（与 Test-Exempt 免测边界）**：严格读取 `.agents/forge.json` 的 `verify.authorFastCmd` 与 `verify.authorTimeoutSec`（默认 `<= 30s`），只针对当前改动模块或测试目标运行局部验证。若 `.agents/forge.json` 包含 `verify.subprojects`（多语言/多子项目混合仓），必须与 Phase 3 复用同一套 **`path` 前缀 + `fileGlobs` 过滤规则**（如同目录同时存在 `go.mod` 与 `CMakeLists.txt` 时，仅改 `.cpp` 必须精准命中 `cmake` 子项目）匹配对应的 `subprojects[].verify.authorFastCmd`，并确认其 `configured !== false`。**免测红线（Test-Exempt Policy）**：仅“纯文档/注释/文案/静态样式”且零可执行代码、脚本或配置清单改动的任务可豁免测试（须在交接信息与 `--verify-summary` 中明确标注 `test-exempt` 依据）；其余所有代码/脚本/配置改动均须至少实际执行 `>= 1` 条非 skipped 测试。
3. 若使用 `workspace: "share"`，在各自工作区完成清晰 Commit 并在面板报出分支/提交信息后移交后续门禁。

### Phase 3：有界验证门禁 + 跨家族只读终审（最多 2 轮熔断）

1. **合入与唯一一次有界集成验证**：
   - 若多 Author 使用了 `workspace: "share"`，先将各分支干净合入集成工作区。
   - **在 `codex-cli`（默认）或 `tiered-codex` 高危路径下**：
     1. 挂在 `gemini-4-neon-medium` 上的 `reviewer` 先锁定评审快照并收集完整变更文件清单：
        - **Pre-Verify 快照绑定（防 TOCTOU）**：执行构建/测试前先采集当前快照摘要：
          ```bash
          SNAP=$(node "<strict-review目录>/scripts/review_with_codex.mjs" "<repoRoot>" --base="<BASE_SHA>" --print-snapshot | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).snapshotDigest)")
          ```
        - **变更文件清单（含 Rename/Copy 源目标双路径）**：合并 `git --no-optional-locks -c core.quotepath=false diff --name-status -z "$BASE_SHA" HEAD`、`--cached`、unstaged `diff --name-status -z`（对 `R*`/`C*` 记录**同时提取 `oldPath` 与 `newPath`**）及 `ls-files -z --others --exclude-standard` 去重，用同一份文件清单驱动预检与终审：
        - 若存在 `verify.subprojects`（多子项目混合仓）：将该清单逐条按 `path` 前缀**与 `fileGlobs` 扩展名/清单过滤**映射到所有命中的 `verify.subprojects`（同目录下共存多生态如 `go.mod` + `CMakeLists.txt` 时仅跑命中生态，避免跨目录 Move 或无关子项目误跳/误跑；存在实质变更却无法映射到任何子项目、或命中 `configured === false` 的子项目时立即中止放行，禁止跳过或默认绿灯）；
        - 若为单项目仓库：确认 `verify.configured !== false` 并执行 `verify.reviewerBuildCmd` 与 `verify.reviewerTestCmd`（硬超时 `60s~90s`，按影响面收敛）；
        - **非免测实跑铁律**：除非全部改动严格满足 Phase 2 的 `test-exempt` 纯文档/注释/文案/静态样式条件并已显式记录，否则构建与测试命令均须确认实际执行了 `>= 1` 条非 skipped 测试（0 条执行或仅 skipped 均判为 Pre-Verify 失败）。
     2. **红灯即刻打回**：构建或单测失败时直接 `@author-*` 修复——**严禁在红灯时调用 Codex CLI**；
     3. **绿灯调用 Codex GPT 终审**：务必同时传入前置记录的基线 `--base="<BASE_SHA>"` 与 Pre-Verify 前采集的 `--snapshot="$SNAP"`（若 Pre-Verify 期间或之后工作区发生变化、或未传 `--base` 导致 Diff 为空，脚本会安全中止）：
        ```bash
        node "<strict-review目录>/scripts/review_with_codex.mjs" "<repoRoot>" --base="<BASE_SHA>" --snapshot="$SNAP" --spec="<spec路径>" --round=1 --verify-summary="<构建与单测通过摘要>"
        ```
        将返回的结构化裁决原样发到 Swarm 面板。若命令返回非零错误（未安装/未登录/超时/限流），立即触发兜底，切换为 `gemini-4-neon-high` / `gemini-4-carbon-high` 独立完成审查并在面板说明。
   - **在 `tiered` 高危 Claude 路径下**：由 `scout`（`gemini-3.8-flash-medium`）先跑绿有界验证并输出 `< 3000 tokens` Pre-Review Packet，再唤醒 Claude 5.5 审查，禁止 Claude 重复跑构建/测试命令且定向读文件不超过 2~3 个。
   - **在纯 Gemini 审查路径下**：直接由 `gemini-4-neon-high`（或 `carbon-high`）完成一次有界验证与只读审查。
2. **返修闭环、“质疑前提（Attack the Premise）”与最多 2 轮熔断**：
   - **Round 1 未达 `PASS`（得分 < 90 分或含 `[Blocker]` / `[Major]`）**：`reviewer` 直接 `@author-*` 给出精确修复指令；
   - **Round 2 复核交回 Gemini（不重复消耗 GPT/Claude 二审额度）**：当 `codexMaxRounds: 1`（或 `claudeMaxRounds: 1`）时，`author-*` 修复后由 `reviewer-r2`（`gemini-4-neon-high`）对照 Round 1 Blocker/Major 清单与最新 `git diff` 逐项复核并重跑一次有界验证（除非配置把 MaxRounds 设为 `2`）；
   - **Round 2 仍未达 `PASS`（得分 < 90 分或仍含 `[Blocker]` / `[Major]`，触发熔断，严禁进入第 3 轮盲修！）**：`@coordinator [ESCALATE after 2 rounds]`。主控必须先执行 **Attack the Premise**——写出前两轮修复共同依赖的底层假设并检验该假设本身是否错误（架构形状错则推倒重画，不在烂底座上打补丁），随后将 `Hydrogen` 升级为 `Neon High` 收敛，或用 `ask_question` 请用户拍板。
3. **裁决为 `PASS`（`>= 90` 分、零 `[Blocker]` / `[Major]` 且有界集成验证全绿）**：唤醒 `@wiki` 执行知识库与错题本同步。

### Phase 4：Wiki 与错题本增量回写，干净收尾

1. `wiki` Worker 加载 `repo-wiki` 技能：
   - 若 `.agents/forge.json` 中 `optionalScanners.tsAstGraph === true`，重跑 `scan_ts_graph.mjs` 更新 `_generated/`；其他语言同步核对 `.agents/wiki/INDEX.md` 的高危模块表；
   - 增量更新 `.agents/wiki/SYSTEM_PATTERNS.md` 或 `domains/<domain>.md` 中新增的公共抽象/契约/业务规则词条；
   - **错题本根因沉淀与裁剪**：若本次面板记录中曾发生过 Review 打回（Round 1 未一次过），按 `- **[domain/topic]** Why: <机制根因> | Rule: <禁止 X -> 必须 Y>` 格式原位覆写同主键条目写入 `.agents/wiki/PITFALLS.md`（绝不记日期日志、绝不并存多套近似说法；若条目 `> 20` 条顺手执行一次冲突裁剪与过期规则淘汰，硬上限 `30` 条），完成后 `@coordinator` 汇报。
2. 主控回收并 `kill` 已完成使命的临时工作区 Worker（确认改动已落地主工作区后再 `kill`！若启用了 `monitor` 先发 `[done] <summary>`）。
3. **向用户简洁交付**：先给结论，列出复用/扩展了哪些既有服务或组件、改了哪几个关键文件、有界验证结果、审查模型路径（Codex GPT / Gemini Neon / 瘦身 Claude）与最终得分，控制在极简篇幅内。
