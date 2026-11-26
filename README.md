<div align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="Swarm Forge Logo" />
  <h1>agy-swarm-forge</h1>
  <p><strong>From "60% Vibe Coding" to "95% Autonomous Delivery": A Language-Agnostic Heterogeneous Multi-Agent Engineering Methodology Plugin for Google Antigravity</strong></p>
  <p>
    English · <a href="./README.zh-CN.md">简体中文</a>
  </p>
</div>

---

**`agy-swarm-forge`** (v2.0) is a language-agnostic software engineering methodology plugin built for **Google Antigravity** (and compatible with `npx skills`), supporting **Java (Maven / Gradle), Go, Python, Rust, TypeScript / JavaScript, and polyglot repositories**.

> Forked and generalized from [MICAHFANG/agy-swarm-forge](https://github.com/MICAHFANG/agy-swarm-forge) into a two-layer **Universal Core Kernel (Layer 1) + `.agents/forge.json` Project Profile (Layer 2)** architecture.

---

## Architecture: Layer 1 Kernel + Layer 2 Project Profile

1. **Layer 1 — Language-Agnostic Core Kernel**:
   - **`rules/AGENTS.md`**: Intent broadcasts, zero bloated technical plans, **Extend-Before-Reinvent** reuse discipline, zero dual-track APIs, and smart tiering / forced-swarm routing.
   - **`grill-spec`**: Investigates codebase & empirical facts first, then uses `ask_question` (adapted to `projectKind` and `grillFocus`) to lock a 30–60 line `.agents/specs/<slug>.md` contract.
   - **`swarm-delivery`**: Heterogeneous Swarm orchestration (**Gemini 4 builders + Claude Sonnet/Opus 5.5 adversarial reviewer**) with 6-field `NEVER` briefs, file-ownership isolation, **Two-Tier Bounded Verification**, and a **Max 2-Round `Attack-the-Premise` Circuit Breaker**.
   - **`strict-review`**: Evidence-backed 100-point rubric (`>= 90` & zero Blocker/Major to pass) reading `.agents/forge.json` guardrails and executing affected-scope build/tests once.
   - **`repo-wiki`**: Initializes `.agents/forge.json` and maintains incremental in-place semantic memory (`INDEX.md`, `SYSTEM_PATTERNS.md`, `domains/`, `PITFALLS.md` capped at 30 entries). *(For TS/JS repos, `scan_ts_graph.mjs` + offline `graph-viewer.html` remain built-in as an optional booster.)*
   - **`arch-best-practices`**: Always-applicable `software-architecture.md` (deep modules, unidirectional dependencies, anti-entropy), optional DB/cache/frontend references, and multi-language `find_gold_repos.mjs`.

2. **Layer 2 — `.agents/forge.json` Project Profile**:
   Generated automatically via `skills/repo-wiki/scripts/init_forge_profile.mjs` (no heavy language-specific packs required). Example for a **Java Multi-Module Maven + Spring Boot** service:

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

## Workflow Overview

```mermaid
flowchart LR
  A["User Request"] --> B{"Smart Tiering"}
  B -->|"Single-file / <5 min tweak"| C["Fast Path\nCheck Reuse -> Edit -> Fast Verify"]
  B -->|"Multi-file Feature / Refactor / Forced"| D["1. grill-spec\nSilent Scan + Adaptive Interview"]
  D --> E["Lock Concise Spec\n.agents/specs/*.md"]
  E --> F["2. swarm-delivery\nHeterogeneous Swarm Loop"]
  subgraph Swarm["Cross-Family Heterogeneous Swarm Loop"]
    S1["scout (Gemini 3.8 Flash)\nforge.json + Wiki / rg Blast Radius"] --> S2["author-* (Gemini 4 Hydrogen / Neon High)\n6-Field NEVER Brief + Fast Slice Test"]
    S2 --> S3["reviewer (Claude Sonnet / Opus 5.5 High)\nCross-Family Review + forge.json Bounded Verify >= 90"]
    S3 -->|"< 90 (Max 2 Rounds)"| S2
    S3 -->|"2-Round Cap Hit: Attack Premise"| H["Model Upgrade or\nSingle-Point User Decision"]
    S3 -->|">= 90: Merge & Pass"| S4["wiki (Gemini 3.8 Flash)\nUpdate Wiki + PITFALLS.md (+ Optional TS Graph)"]
  end
  F --> Swarm
  Swarm --> G["Deliver 95% Production-Ready Result"]
```

---

## Cross-Family Model Matrix

| Swarm Role | Pinned Model | Rationale |
| :--- | :--- | :--- |
| **`coordinator`** | Active session model (`Gemini 4 Neon` recommended) | Responsive human-facing orchestration; never blocks the chat writing heavy implementation code |
| **`scout` / `wiki`** | `gemini-3.8-flash-medium` | Low-latency reuse discovery, `rg`/wiki inspection, and post-merge wiki & `PITFALLS.md` compilation |
| **`author-<slice>`** | `gemini-4-hydrogen-high` | High-velocity execution for standard slices, extending existing services/components, and fast local tests |
| **`author-<core>`** | `gemini-4-neon-high` | Workhorse for complex cross-module state, DB transactions, concurrency/locking, and core abstractions |
| **`reviewer`** | **`claude-sonnet-5-5-high`** (default)<br>**`claude-opus-5-5-high`** (high-risk escalation)<br>*(Fallback: `gemini-4-neon-high` / `carbon-high`)* | Cross-architecture adversarial review catches subtle transaction/concurrency bugs, abstraction leaks, and missing edge states; escalates to `Opus 5.5` for high-impact hubs, concurrency, or auth/billing |

---

## Quick Start

```bash
# Install into ~/.gemini/config/plugins/swarm-forge
./install.sh

# Or symlink for live local customization:
./install.sh --link
```

Takes effect automatically on your next conversation turn—no restart required.

### Everyday Usage

1. **Initialize Any Repository** (Java / Go / Python / Rust / TS / Polyglot):
   > *"Initialize `.agents/forge.json` and `.agents/wiki/` for this repository."*
   *(For TS/JS projects, `scan_ts_graph.mjs` + `graph-viewer.html` can also be run on demand.)*
2. **Build Features End-to-End**: Describe your goal—the agent inspects `.agents/forge.json` and `.agents/wiki/`, asks focused product/contract questions with `(Recommended)` defaults, and executes via the heterogeneous Swarm.
3. **Force Swarm Mode Anytime**: Say *"run this with swarm"* / *"用 swarm 推进"* or invoke `/swarm-delivery`.

---

## License

[MIT](./LICENSE)
