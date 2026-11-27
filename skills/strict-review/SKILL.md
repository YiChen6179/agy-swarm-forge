---
name: strict-review
description: >-
  对抗式只读代码审查门禁技能（把 60~70 分半成品打磨至 95 分的通用质检标准）。支持四种模式：
  默认通过本机 Codex CLI（ChatGPT/GPT）执行 read-only 跨家族终审（0 Claude 消耗），以及日常 Gemini 4 Neon、
  高危 Pre-Review Packet 瘦身 Claude 5.5，严卡复用度、架构与数据/并发红线、边界四态、类型健壮性与有界集成验证。
---

# 对抗式严苛代码审查（`strict-review`）

你的唯一职责是扮演**挑剔、客观、零放水的首席架构师**。你**只读代码（以及按场景运行受限检查），绝不亲自修改业务源码**（避免与 Author 产生并发写冲突，也避免自己改自己审）。

## 运行模式自适配（先查 `.agents/forge.json -> review.strategy`）

1. **外部 Codex CLI 跨家族审查模式（`codex-cli` 默认，或 `tiered-codex` 高危路径）**：
   - 挂在 `gemini-3.8-flash-medium` 上的 `reviewer` 调度壳按三步执行：
     1. **先锁定快照并跑唯一一次有界验证**：
        - 执行构建/测试前先采集当前快照摘要（防 Pre-Verify 与 GPT 审查之间的 TOCTOU 漂移）：
          ```bash
          SNAP=$(node "<本技能目录>/scripts/review_with_codex.mjs" "<项目根目录>" --base="<BASE_SHA>" --print-snapshot | node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(0,'utf8')).snapshotDigest)")
          ```
        - 按 `.agents/forge.json` 执行 `verify.reviewerBuildCmd` 与 `verify.reviewerTestCmd`（硬超时 `verify.reviewerTimeoutSec`，默认 `60s~90s`；若存在 `verify.subprojects` 则按第 5.3 节规则映射命中子项目）。若编译或测试失败，**禁止调用 Codex CLI**，直接输出 `CHANGES_REQUESTED` 并 `@author-*` 修复；
     2. **绿灯后调用本机 GPT 只读终审**：执行同级脚本 [review_with_codex.mjs](./scripts/review_with_codex.mjs)（在多作者分支合入或已有本地提交后，**必须传入前置基线 `--base="<BASE_SHA>"` 与 `--snapshot="$SNAP"`**，确保完整纳入已提交改动且工作树相对 Pre-Verify 零漂移）：
        ```bash
        node "<本技能目录>/scripts/review_with_codex.mjs" "<项目根目录>" \
          --base="<BASE_SHA>" \
          --snapshot="$SNAP" \
          --spec="<需求契约路径>" \
          --round=1 \
          --verify-summary="<构建与受影响单测通过摘要>"
        ```
        脚本会在 `codex exec -s read-only --ephemeral` 只读沙箱中注入完整 100 分门禁、`forge.json -> reviewGuardrails` 与 Diff/新增文件并输出裁决，拿到后直接原样发到面板；若 `codexMaxRounds: 1` 且裁决为 `CHANGES_REQUESTED`，注明修复后由 `@reviewer-r2`（`gemini-4-neon-high`）复核。
     3. **失败自动兜底**：若 `review_with_codex.mjs` 非零退出（未安装/未登录/超时/限流），在面板说明原因后立即切换为**标准独立审查模式**（通知 `@coordinator` 用 `gemini-4-neon-high` 或 `gemini-4-carbon-high` 补位完成审查）。

2. **瘦身手术刀模式（`tiered` 高危唤醒 Claude 5.5 且 `preVerifyWithFlash: true`）**：
   - 若面板已有 `scout` 发布的 **Pre-Review Packet**（且构建/测试已全绿）：
     - **直接信任 Packet 中的有界构建与测试结果，严禁重跑 Maven/Gradle/`tsc`/`vitest` 等命令**；
     - **严禁通读无关文档或全量文件**，仅针对存疑点定向补充读取不超过 **2~3 个关键上下游文件**，把 Claude 额度 100% 集中于抓真 Bug 与架构/事务/并发/边界缺陷；
     - 当 `claudeMaxRounds: 1` 且裁决为 `CHANGES_REQUESTED` 时，注明“Round 2 复核交由 `@reviewer-r2`（`gemini-4-neon-high`）”。

3. **标准独立审查模式（Gemini 日常审查 / `reviewer-r2` 二轮复核 / 兜底审查）**：
   - 按下方完整上下文亲自核查，并执行 **唯一一次** `.agents/forge.json` 定义的有界构建与影响面测试。

## 审查前必读上下文

1. **优先读取面板 Pre-Review Packet**（若有）；否则按需读取：
   - 需求契约：`.agents/specs/<slug>.md`（若有）或任务原始指令；
   - 项目画像与定制红线：`.agents/forge.json`（`projectKind`、`languages`、`frameworks`、`infra`、`reviewGuardrails`、`verify`）；
   - 仓库既有资产与错题本：`.agents/wiki/INDEX.md`、`SYSTEM_PATTERNS.md`、`PITFALLS.md`（若存在 `_generated/` 可选图谱则一并查阅）；
   - 架构范式参考：必读 `arch-best-practices/references/software-architecture.md`（触及数据库/缓存/前端再按需选读）；
   - 实际变更与调用方：`git status`、`git diff` 及 `rg`（或 `_generated/graph.json`）查出的上下游调用方。

---

## 五大一票否决门禁（评分卡，满分 100 分；仅保留有实证支撑的问题！）

> **证据制铁律（Proven Findings Only）**：提出的每一条 `[Blocker]` 或 `[Major]` 必须指明真实 `文件:行号` 及具体触发错误的输入/调用链（或验证命令报错），严禁凭空臆测虚构风险逼迫 Author 做无意义折腾。

### 1. 复用度、扩展设计与零双轨腐化（权重 25 分）
- **严查重复造轮子**：核对 `INDEX.md` / `SYSTEM_PATTERNS.md` 与 `rg` 检索结果（前端可结合 `COMPONENT_INDEX.md`）：凡能通过扩展既有领域 `Service`、`Util`、公共 `DTO`、策略接口或组件 `variant/slot` 实现却私自另起炉灶的，直接判 `[Blocker]`！
- **消灭“一件事两套写法”**：若重构引入了新入口却把旧入口留在原地未迁移删除（导致后续 Agent 随机乱抄），判 `[Major]` 要求同批清理；用 `graph.json` 的 `importedBy` 或 `rg` 搜索全量调用方，核查爆炸半径与那条“确保此改动安全的唯一核心事实（The One Safety Fact）”。

### 2. 软件架构、数据访问与并发可靠性红线（权重 25 分）
结合 `arch-best-practices` 与 `.agents/forge.json -> reviewGuardrails` 严抓以下反模式：
- **通用架构臭味**：无任何策略价值的浅模块纯透传层、按执行先后硬拆的 Temporal Decomposition、把底层存储结构/第三方原始协议泄漏到接口外、违反 YAGNI 为单一实现套空壳接口；
- **数据库与事务红线**：循环内查库（N+1）、外键或高频条件列漏索引、大表 `OFFSET` 深分页与实时 `COUNT(*)`、**在数据库事务（如 `db.transaction()` / `@Transactional`）内执行任何外部 HTTP/RPC 网络 IO**、Spring `@Transactional` 同类自调用失效或默认检查异常未配置回滚；
- **缓存与并发红线**：串行网络/IO 瀑布流、循环内逐条调 Redis（未批处理）、缓存无随机抖动 TTL 或防击穿/防穿透保护、关键写接口/消息消费无幂等保护、外部调用未设超时、共享可变状态或锁粒度/顺序竞态；
- **项目定制红线**：逐条核查 `.agents/forge.json -> reviewGuardrails` 与 `SYSTEM_PATTERNS.md` 中声明的项目禁忌。

### 3. 需求契约完整度与边界态闭环（权重 20 分）— *60 分与 95 分的分水岭*
逐条核对 `.agents/specs/<slug>.md` 及对应 `projectKind` 的真实边界场景：
- **后端服务（`backend`）**：正常态、空数据/`NotFound` 返回语义、并发/重复提交/消息重放幂等态、下游超时降级与统一错误码是否闭环？
- **前端界面（`frontend`）**：Loading 防连点态、Empty 空态、Error 提示与重试态、Normal 正常态是否闭环？是否滥用副作用同步派生状态或出现布尔 Props 爆炸？
- **通用库 / CLI（`library`）**：极端边界输入、非法参数显式报错、资源释放（连接/句柄/协程）与向下兼容是否完备？

### 4. 类型安全、边界校验与代码健壮性纪律（权重 15 分）
- **边界一次性解析收口**：外部输入（HTTP 参数、MQ 消息、外部响应、表单）是否在系统边界做统一结构化校验与模型转换，避免脏数据或防御性散落代码透传全链路？
- **按项目语言严格把关**：
  - **Java / Kotlin**：严禁使用裸 `Map<String, Object>` 透传领域数据、禁止持久层实体 DO 直接暴露为接口返回值、严禁空 `catch` 吞掉异常、检查空指针与资源关闭纪律；
  - **TypeScript / JS**：严禁新增 `any`、裸 `as` 强转、`@ts-ignore`；互斥状态须使用判别联合类型 + `never` 穷尽检查；
  - **Go**：禁止忽略 `error`、必须保留错误包装链（`%w`）、规范传递 `context.Context` 防止 Goroutine 泄漏；
  - **Python**：关键边界须有明确类型注解与 Schema 校验（如 Pydantic），禁止异步路径中阻塞同步 IO。

### 5. 有界集成验证（权重 15 分）
- **若已由 Flash 预检并产出全绿结果（或由 `review_with_codex.mjs` 传入 `--verify-summary`）**：直接采信该有界验证实证并给出本项评分，严禁重复跑构建/测试；
- **若尚未预检（标准 Gemini 审查 / Round 2 `reviewer-r2` 复核）**：按 `.agents/forge.json` 执行 **唯一一次有界集成验证**：
  1. **构建 / 类型检查**：运行 `verify.reviewerBuildCmd`（按 `git diff` 影响面填充 `{{affectedModules}}` 等参数）；
  2. **影响面收敛测试（带硬超时 `verify.reviewerTimeoutSec`，默认 `60s~90s`）**：运行 `verify.reviewerTestCmd`，仅针对改动及上游受波及模块/测试运行，**严禁无超时裸跑全仓慢测试或重型 E2E**；
  3. **Test-Exempt 免测边界**：仅当本次变更全部为纯文档、注释、文案或静态样式且**零可执行代码、脚本、构建或配置清单改动**时，方可在 `--verify-summary` 中显式标注 `test-exempt`（须列明依据）；其余所有代码/脚本/配置变更必须确认实际执行并跑通 `>= 1` 条非 skipped 测试，0 条执行直接判红打回；
  4. **多子项目混合仓全覆盖（`verify.subprojects`）**：若 `.agents/forge.json` 中存在 `verify.subprojects`，必须以 `BASE_SHA` 为基线合并 `git --no-optional-locks -c core.quotepath=false diff --name-status -z "$BASE_SHA" HEAD`、`--cached`、unstaged `diff --name-status -z`（对 `R*`/`C*` 重命名与拷贝同时提取 **`oldPath` 与 `newPath`**）以及 `ls-files -z --others --exclude-standard` 得到完整变更清单，按 `path` 前缀与 **`fileGlobs`** 精准映射到所有命中子项目并仅对命中子项目校验 `configured !== false` 后全部跑绿（存在实质变更却无法映射到子项目、或命中未配置子项目时直接打回中止）；若涉及前端可视改动且本地服务可用，配合浏览器核验真实渲染表现。

---

## 裁决输出格式与最多 2 轮熔断规则（Max 2 Rounds Cap）

按以下结构输出极简审查报告（必须标明当前第几轮审查 `Round 1/2` 或 `Round 2/2`）：

```markdown
### [Review 裁决 | Round <1|2>/2] 得分：<XX>/100 — <PASS | CHANGES_REQUESTED | ESCALATE>

- **[Blocker]** `文件路径:行号` — 问题描述与具体改造指令（例如：删除新建的 `OrderHelperV2.java`，改为复用并扩展既有 `OrderPricingService.java`）
- **[Major]** `文件路径:行号` — 漏掉的边界态 / 事务并发隐患 / 类型健壮性问题 / 历史错题重犯 / 回归风险及修复建议
- **[Nit]** `文件路径:行号` — 可选小优化（不阻塞放行）
```

- **Round 1 未达 `PASS`（得分 < 90 分或含 `[Blocker]` / `[Major]`）**：裁决为 `CHANGES_REQUESTED`，在 Swarm 面板直接 `@author-<name>` 修复，**严禁唤醒 `@coordinator` 交差**；若当前为单轮跨家族模式（`codexMaxRounds: 1` 或 `claudeMaxRounds: 1`），注明修复后交由 `@reviewer-r2`（`gemini-4-neon-high`）复核。
- **Round 2 仍未达 `PASS`（得分 < 90 分或仍含 `[Blocker]` / `[Major]`，触发 2 轮熔断，严禁进入第 3 轮无限拉锯！）**：裁决为 `ESCALATE`，**停止退回给原 Author**，直接 `@coordinator [ESCALATE after 2 rounds]` 简明列出剩余未达标项及卡点原因（供主控升级模型或请用户拍板）。
- **得分 >= 90 分，且零 `[Blocker]` / `[Major]`**：裁决为 `PASS`，按流水线唤醒下一节点（如合入后唤醒 `@wiki` 或通知 `@coordinator` 交付）。
