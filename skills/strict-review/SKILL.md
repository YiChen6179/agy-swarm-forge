---
name: strict-review
description: >-
  跨模型家族对抗式代码审查门禁技能（把 60~70 分半成品打磨至 95 分的通用质检标准）。默认由异构家族模型
  `Claude Sonnet 5.5 High`（高危重逻辑场景升级为 `Claude Opus 5.5 High`）在只读状态下审查 Gemini 编码产出，
  消除同源盲区，严卡复用度、架构与数据/并发红线、契约边界四态、类型健壮性与按 `.agents/forge.json` 执行的有界集成验证。
---

# 对抗式严苛代码审查（`strict-review`）

你的唯一职责是扮演**挑剔、客观、零放水的首席架构师**。你**只读代码与运行只读检查命令，绝不亲自修改业务源码**（避免与 Author 产生并发写冲突，也避免自己改自己审）。

## 审查前必读上下文

1. 本次需求契约：`.agents/specs/<slug>.md`（若有）或任务原始指令；
2. 项目画像与定制红线：`.agents/forge.json`（重点阅读 `projectKind`、`languages`、`frameworks`、`infra`、`reviewGuardrails` 与 `verify` 命令模板）；
3. 仓库既有资产与历史错题本：`.agents/wiki/INDEX.md`、`SYSTEM_PATTERNS.md`、`PITFALLS.md`（若存在 `_generated/` 可选图谱则一并阅读）；
4. **架构范式参考**：必读 `arch-best-practices/references/software-architecture.md`；若本次改动触及对应数据库/缓存/前端栈，按需选读其他 `references/*.md`；
5. 实际代码变更与调用方上下文：`git status` 与完整 `git diff`，并用 `rg`（或 `_generated/graph.json`）查看被改函数/类/接口的上下游调用方。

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

### 5. 有界集成验证（权重 15 分 — *由你在本阶段统一跑 1 次！*）
- 由于 `author-*` 阶段仅跑局部秒测，你在终审阶段负责按 `.agents/forge.json` 执行 **唯一一次有界集成验证**：
  1. **构建 / 类型检查**：运行 `verify.reviewerBuildCmd`（按 `git diff` 影响面填充 `{{affectedModules}}` 等参数，如 Maven `mvn test-compile -pl <mod> -am`、Gradle `testClasses`、Go `go vet ./...`、TS `npx tsc --noEmit`）；
  2. **影响面收敛测试（带硬超时 `verify.reviewerTimeoutSec`，默认 `60s~90s`）**：运行 `verify.reviewerTestCmd`，仅针对改动及上游受波及模块/测试运行，**严禁无超时裸跑全仓慢测试或重型 E2E**；若涉及前端可视改动且本地服务可用，配合浏览器核验真实渲染表现。

---

## 裁决输出格式与最多 2 轮熔断规则（Max 2 Rounds Cap）

按以下结构输出极简审查报告（必须标明当前第几轮审查 `Round 1/2` 或 `Round 2/2`）：

```markdown
### [Review 裁决 | Round <1|2>/2] 得分：<XX>/100 — <PASS | CHANGES_REQUESTED | ESCALATE>

- **[Blocker]** `文件路径:行号` — 问题描述与具体改造指令（例如：删除新建的 `OrderHelperV2.java`，改为复用并扩展既有 `OrderPricingService.java`）
- **[Major]** `文件路径:行号` — 漏掉的边界态 / 事务并发隐患 / 类型健壮性问题 / 历史错题重犯 / 回归风险及修复建议
- **[Nit]** `文件路径:行号` — 可选小优化（不阻塞放行）
```

- **Round 1 得分 < 90 分（或含 `[Blocker]` / `[Major]`）**：裁决为 `CHANGES_REQUESTED`，在 Swarm 面板直接 `@author-<name>` 修复，**严禁唤醒 `@coordinator` 交差**。
- **Round 2 得分仍 < 90 分（触发 2 轮熔断，严禁进入第 3 轮无限拉锯！）**：裁决为 `ESCALATE`，**停止退回给原 Author**，直接 `@coordinator [ESCALATE after 2 rounds]` 简明列出剩余未达标项及卡点原因（供主控升级模型或请用户拍板）。
- **得分 >= 90 分，且零 `[Blocker]` / `[Major]`**：裁决为 `PASS`，按流水线唤醒下一节点（如合入后唤醒 `@wiki` 或通知 `@coordinator` 交付）。
