---
name: swarm-delivery
description: >-
  编排异构多代理工程交付，覆盖契约确认、独占切片、并发编码、
  独立只读审查与 Wiki 回写。用户显式要求 swarm、蜂巢、多代理推进、
  “用这个 home 来推进”或 /swarm-delivery 时优先激活。
---

# 蜂巢交付

主控负责分工、依赖、仲裁与交付。
作者负责实现，独立审查者负责裁决。禁止作者自审。

默认采用 `tiered-codex` 分级审查：Gemini 4（Helium / Neon）编码，常规任务由 Carbon 独立只读审查，高风险或显式指定时调用本机 Codex CLI 跨家族终审。

## 1. 建立交付上下文

1. 检查 `.agents/forge.json` 与 `.agents/wiki/`，缺失时调用 `repo-wiki`。
2. 获取 `.agents/specs/<slug>.md`。缺少明确契约时调用 `grill-spec`，显式蜂巢请求优先用一轮提问解决关键歧义。
3. 在任何实施改动前记录 Git 基线 `BASE_SHA`，识别工作区既有改动，保护用户未提交的工作。
4. 确认复用资产、影响面、项目红线及 `review` 策略。
5. 按宿主 `swarm` 协议建群并显式绑定模型；模型 ID 不确定时先查询 `swarm{action:"models"}`，存在内置 `swarm_pane` / `swarm_monitor` 时按其协议配合维护面板。

已有可靠侦察结果时直接复用。

## 2. 异构分工

| 角色 | 默认模型 | 工作区 | 职责 |
| :--- | :--- | :--- | :--- |
| `coordinator` | 当前会话 | 主工作区 | 切片、调度、整合、仲裁 |
| `scout` | `gemini-helium-high` | `inherit` | 查复用、调用方及高风险边界 |
| `author-<slice>` | `gemini-helium-xhigh` | `share` / `inherit` | 常规实现与领域测试 |
| `author-<core>` | `gemini-4-neon-xhigh` | `share` / `inherit` | 核心抽象、数据一致性及复杂并发 |
| `reviewer` | 按审查策略 | `inherit` | 执行 `strict-review` |
| `wiki` | `gemini-helium-high` | `inherit` | PASS 后执行 `repo-wiki` |

多作者使用 `share` 隔离工作区，单作者可用 `inherit`。
按需创建角色，避免无意义并发。审查始终独立于作者。

### 审查策略

以 `.agents/forge.json -> review.strategy` 为准，缺省为 `tiered-codex`。各策略模型优先读取 `.agents/forge.json -> review` 中的 `defaultReviewerModel` / `highRiskReviewerModel` / `quotaFallbackModel`，缺省依次回退至 `gemini-4-carbon-high` / `claude-sonnet-5-5-high` / `gemini-4-neon-xhigh`。

| 策略 | 常规任务 | 高风险任务 |
| :--- | :--- | :--- |
| `codex-cli` | Codex | Codex |
| `tiered-codex` | 常规模型（Carbon） | Codex |
| `tiered` | 常规模型（Carbon） | 高风险模型（Claude） |
| `gemini-only` | 常规模型（Carbon） | 回退模型（Neon） |

高风险包括高影响共享底座、复杂事务与并发、鉴权、计费及项目声明的关键路径。
用户明确指定审查模型时优先遵循其要求。

- **Codex**：由 `gemini-helium-high` 调度本机 Codex CLI，模型与推理参数优先读取 `review.codexModel` / `codexReasoningEffort` / `codexServiceTier` / `codexTimeoutSec`。
- **常规 / 回退模型（Carbon / Neon）**：优先读取 `review.defaultReviewerModel`（缺省 `gemini-4-carbon-high`）与 `review.quotaFallbackModel`（缺省 `gemini-4-neon-xhigh`）。
- **高风险模型（Claude）**：优先读取 `review.highRiskReviewerModel`（缺省 `claude-sonnet-5-5-high`），仅显式指定时使用 `claude-opus-5-5-high`。启用 `preVerifyWithFlash` 时由 `scout` 预检，提供精简的验证证据与变更摘要。
- **复核**：`codexMaxRounds` / `claudeMaxRounds` 缺省为 1。外部审查轮次用尽后，由独立的 `reviewer-r2` 使用常规模型（`defaultReviewerModel`，缺省 `gemini-4-carbon-high`）复核。
- **不可用**：仅当外部审查服务不可用（`review_with_codex.mjs` 退出码 `2` 或配额/服务中断）时，常规任务回退 `defaultReviewerModel`（缺省 `gemini-4-carbon-high`），高风险任务回退 `quotaFallbackModel`（缺省 `gemini-4-neon-xhigh`），并说明原因。用户明确要求特定模型且不允许替代时，报告阻塞。

所有审查路径执行同一份 `strict-review` 门禁。
验证失败、快照漂移、完整性错误（退出码 `1`）与有效的负面裁决不得通过切换模型绕过。

## 3. 切片与派工

先确定共享契约，再并行展开独立切片。

- 每个可修改文件只能有一个所有者，包括测试、配置及共享声明。
- 共享文件指定唯一作者，其他作者通过明确的接口协作。
- 文件边界无法隔离时串行处理，禁止并发覆盖。
- 所有权变化由主控统一协调。

Worker 不依赖主会话历史。每份 brief 至少包含：

```text
目标：负责的结果与验收条件
输入：契约路径、项目画像、相关上下文与依赖
权限：独占文件、只读边界与禁止事项
完成：验证要求、交付对象与升级条件
```

审查者额外获得基线、轮次、审查策略与对应脚本路径。

按宿主协议维护任务面板。启动时简述分工与本次审查路径，提供 `open_board` 入口，后续通过面板交接与唤醒。

## 4. 两级有界验证

验证范围、混合仓映射、免测与证据要求统一遵循 `strict-review` 的「验证协议」。

### L1：作者局部验证

各作者只修改所属文件，补充相关测试，执行 L1。

完成后提交：

- 变更摘要与对应验收条件。
- 局部验证命令、结果与未覆盖风险。
- 隔离工作区的分支及提交信息。

禁止作者执行全仓测试或重型集成构建。

### L2：集成验证与独立审查

主控收齐切片，将变更干净整合至集成工作区。
解决合并冲突后冻结本轮待审内容。

由 `reviewer` 执行 `strict-review`：

1. 绑定基线与待审快照。
2. 对本轮快照执行一次 L2 有界集成验证。
3. 验证通过后进行只读审查，发布结构化裁决。

预检与终审共享同一份快照和验证证据，禁止重复构建。

## 5. 返修与熔断

最多两轮。每轮覆盖一次集成验证与对应审查。

| 结果 | 动作 |
| :--- | :--- |
| `PASS` | 确认通过的变更已落地主工作区，进入知识回写 |
| Round 1 未通过 | 将有证据的问题交回对应作者，修复后重新整合，进入 Round 2 |
| Round 2 未通过 | `ESCALATE`，停止派发返修，主控执行 Attack the Premise |

第二轮必须重新验证最新快照，逐项核对原有问题，并检查修复引入的回归。

### Attack the Premise

1. 找出前两轮共同依赖的关键假设。
2. 用源码、实验或失败证据检验该假设。
3. 判断问题来自实现、架构、验收契约还是验证环境。
4. 给出重新切分、重设架构或升级执行能力的处理建议。仅当涉及真实业务取舍时使用 `ask_question`。

禁止直接进入第三轮，禁止以更换模型重置轮次。

## 6. 收尾

通过审查后，由 `wiki` 调用 `repo-wiki`，传入最终变更与历轮审查发现。

确认成果已落地后再释放临时工作区及 Worker。
使用 `monitor` 时按宿主协议发送完成信号。

向用户简洁汇报：

- 完成结果及关键复用点。
- 验证范围与结果。
- 实际审查路径、轮次与得分。
- 剩余风险或阻塞项。

未通过门禁不得宣称交付完成。
