---
name: arch-best-practices
description: >-
  软件工程通用底层架构范式、跨语言基础设施原则（数据库调优、缓存与并发可靠性）与高质量开源标杆项目寻优技能。
  在设计模块边界、编写数据访问/缓存/并发接口、引入新库或执行架构级 Code Review 时激活，按需懒加载对应 `references/`。
---

# 软件工程范式与开源标杆最佳实践（`arch-best-practices`）

本技能解决“只照抄当前项目旧代码可能延续烂设计，而面对陌生技术栈又不知道业界最佳写法”的问题。采用**渐进式按需加载**：**不要一次性把所有 `references/` 全读进上下文**，只根据当前任务触及的层面精准读取最相关的 1~2 份参考手册。

---

## 一、 架构与领域范式路由表（按需懒加载）

动工设计、编写核心代码或执行 `strict-review` 前，按触及面选择性读取：

| 适用范围与触及面 | 定位与建议读法 | 参考手册 | 核心原则焦点 |
| :--- | :--- | :--- | :--- |
| **全语言必读：跨模块边界、目录分层、重构、防双轨腐化** | **通用必读**（Java / Go / Python / TS / Rust 通用） | [software-architecture.md](./references/software-architecture.md) | 深模块 vs 浅透传层、单向依赖、防“一件事两套写法”、先减后加、实用设计模式与 YAGNI 红线、结构化防错 |
| **关系型数据库访问、索引、分页与事务并发** | **可选原则参考**（语法示例为 PG+Drizzle，数据库底层原则通用于 Java/Go/Python） | [postgres-drizzle-data.md](./references/postgres-drizzle-data.md) | 消灭循环 N+1、外键/复合索引、游标分页替深 `OFFSET`/`COUNT(*)`、严禁事务内网络 IO 防长锁与 MVCC 膨胀 |
| **缓存防击穿/雪崩、并发控制、边界校验与幂等** | **可选原则参考**（路由示例为 Hono，Redis 与高并发原则全后端通用） | [hono-redis-backend.md](./references/hono-redis-backend.md) | 边界一次性校验、消除串行 IO 瀑布流、Redis 防击穿/穿透/抖动 TTL/Pipeline、写接口幂等键、外部调用超时 |
| **前端 React / Next.js / 严格 TypeScript** | **可选 TS 前端参考**（仅前端 TS/React 项目读取） | [nextjs-ts-frontend.md](./references/nextjs-ts-frontend.md) | 判别联合类型消灭非法状态、RSC/Client 边界最小化、状态就近下沉、Variant 扩展替代布尔 Props 爆炸 |

> **说明**：对于 Java（Spring Boot / MyBatis / JPA）、Go、Python、Rust 等仓库，重点读透 [software-architecture.md](./references/software-architecture.md)，并结合 `.agents/forge.json` 与 `.agents/wiki/SYSTEM_PATTERNS.md` 中的项目约束落地；涉及 SQL/事务或 Redis/幂等时，可借鉴后两份文档中的基础设施红线原则并映射为本语言的标准写法。

---

## 二、 前沿框架与陌生领域：三层开源标杆寻优 SOP

当你引入新库、使用快速迭代的框架特性，或遇到拿不准最佳架构的复杂问题时，**严禁凭过时记忆硬猜或照搬低星玩具 Demo**，按以下三步快速寻优：

### Step 1：先核对当前精确版本的官方文档（若有 `context7` 优先调用）
- 检查项目构建清单（`pom.xml` / `build.gradle*` / `go.mod` / `pyproject.toml` / `Cargo.toml` / `package.json`）中目标库的真实版本号；
- 若当前环境已启用 `context7` MCP（`resolve-library-id` $\rightarrow$ `query-docs`），优先拉取对应版本的最新官方示例与 API 签名，杜绝幻觉出已废弃配置。

### Step 2：用量化筛选脚本从顶级生产开源仓“扒真经”
运行本技能自带的高信噪比仓库检索脚本 [find_gold_repos.mjs](./scripts/find_gold_repos.mjs)（自动剔除 `awesome-*` 纯列表、`tutorial/demo/starter` 玩具仓和超 1 年停更项目，支持多语言检索；未指定 `--lang` 时不限语言）：

```bash
node "<本技能目录>/scripts/find_gold_repos.mjs" "spring boot redis distributed lock idempotency" --lang=Java
node "<本技能目录>/scripts/find_gold_repos.mjs" "graceful shutdown worker pool" --lang=Go
node "<本技能目录>/scripts/find_gold_repos.mjs" "drizzle postgres cursor pagination" --lang=TypeScript
node "<本技能目录>/scripts/find_gold_repos.mjs" "outbox pattern transactional messaging"
```

**标杆源码阅读准则**：
1. **认准经过真实流量毒打的标杆仓**：例如 Java 优先参考 `spring-projects` / `apache` / `netflix` / `square` 等生产级项目；Go 参考 `golang` / `kubernetes` / `hashicorp`；Python 参考 `tiangolo` / `pydantic`；Rust 参考 `tokio-rs`；TS 全栈参考 `calcom` / `dubinc` / `triggerdotdev` / `honojs` / `drizzle-team`。
2. **只读核心模块实现，不抄业务噪音**：通过 GitHub API / `search_web` 定位标杆仓里解决同类问题的 1~2 个核心文件，提炼其**数据结构定义、边界错误处理与并发/查询合并手法**。

### Step 3：复利沉淀回本地项目 Wiki
一旦验证某套外部最佳实践适配当前仓库，在任务收尾时由 `wiki` 节点将其浓缩为 5~10 行项目规范写入 `.agents/wiki/SYSTEM_PATTERNS.md`（必要时将硬约束同步进 `.agents/forge.json -> reviewGuardrails`），让后续所有会话直接享受复利，无需重复调研。
