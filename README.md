<div align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="Swarm Forge Logo" />
  <h1>agy-swarm-forge</h1>
  <p><strong>From "60% Vibe Coding" to "95% Autonomous Delivery": A Language-Agnostic Heterogeneous Multi-Agent Engineering Methodology Plugin for Google Antigravity</strong></p>
  <p>
    English · <a href="./README.zh-CN.md">简体中文</a>
  </p>
</div>

---

**`agy-swarm-forge`** (v2.2) is a language-agnostic software engineering methodology plugin built for **Google Antigravity** (and compatible with `npx skills`), supporting **Java (Maven / Gradle), Go, Python, Rust, TypeScript / JavaScript, and polyglot repositories**.

> Forked and generalized from [MICAHFANG/agy-swarm-forge](https://github.com/MICAHFANG/agy-swarm-forge) into a two-layer **Universal Core Kernel (Layer 1) + `.agents/forge.json` Project Profile (Layer 2)** architecture, with **Gemini 4 builders + local OpenAI Codex CLI (GPT) read-only cross-family review** by default.

---

## Architecture: Layer 1 Kernel + Layer 2 Project Profile

1. **Layer 1 — Language-Agnostic Core Kernel**:
   - **`rules/AGENTS.md`**: Intent broadcasts, zero bloated technical plans, **Extend-Before-Reinvent** reuse discipline, zero dual-track APIs, and smart tiering / forced-swarm routing.
   - **`grill-spec`**: Investigates codebase & empirical facts first, then uses `ask_question` (adapted to `projectKind` and `grillFocus`) to lock a 30–60 line `.agents/specs/<slug>.md` contract.
   - **`swarm-delivery`**: Cross-family Swarm orchestration (**Gemini 4 builders + local Codex CLI `codex exec -s read-only` GPT review by default, zero Claude quota; also supports `tiered-codex`, `tiered`, and `gemini-only`**) with 6-field `NEVER` briefs, file-ownership isolation, **Two-Tier Bounded Verification**, and a **Max 2-Round `Attack-the-Premise` Circuit Breaker**.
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
    "authorFastCmd": "(LOG=\"$(mktemp)\" || exit 1; trap 'rm -f \"$LOG\"' EXIT; mvn -B test -pl \"{{module}}\" -am -Dtest=\"{{testClass}}\" -DfailIfNoTests=false -Dsurefire.failIfNoSpecifiedTests=false >\"$LOG\" 2>&1; RC=$?; cat \"$LOG\"; [ \"$RC\" -eq 0 ] || exit \"$RC\"; awk '/Tests run:[ \\t]*[0-9]+,[ \\t]*Failures:[ \\t]*[0-9]+,[ \\t]*Errors:[ \\t]*[0-9]+/{t=0;s=0;if(match($0,/Tests run:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Tests run:[ \\t]*/,\"\",v);t=v+0}if(match($0,/Skipped:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Skipped:[ \\t]*/,\"\",v);s=v+0}if(t>s)executed+=(t-s)} END{exit (executed>0?0:1)}' \"$LOG\")",
    "authorTimeoutSec": 30,
    "reviewerBuildCmd": "mvn test-compile -pl {{affectedModules}} -am",
    "reviewerTestCmd": "(LOG=\"$(mktemp)\" || exit 1; trap 'rm -f \"$LOG\"' EXIT; mvn -B test -pl {{affectedModules}} -am -DfailIfNoTests=false >\"$LOG\" 2>&1; RC=$?; cat \"$LOG\"; [ \"$RC\" -eq 0 ] || exit \"$RC\"; awk '/Tests run:[ \\t]*[0-9]+,[ \\t]*Failures:[ \\t]*[0-9]+,[ \\t]*Errors:[ \\t]*[0-9]+/{t=0;s=0;if(match($0,/Tests run:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Tests run:[ \\t]*/,\"\",v);t=v+0}if(match($0,/Skipped:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Skipped:[ \\t]*/,\"\",v);s=v+0}if(t>s)executed+=(t-s)} END{exit (executed>0?0:1)}' \"$LOG\")",
    "reviewerTimeoutSec": 90
  },
  "review": {
    "strategy": "codex-cli",
    "defaultReviewerModel": "gemini-4-neon-high",
    "highRiskReviewerModel": "claude-sonnet-5-5-high",
    "quotaFallbackModel": "gemini-4-carbon-high",
    "preVerifyWithFlash": true,
    "claudeMaxRounds": 1,
    "codexModel": "gpt-6.3-astra",
    "codexReasoningEffort": "high",
    "codexServiceTier": "default",
    "codexMaxRounds": 1,
    "codexTimeoutSec": 300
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
  E --> F["2. swarm-delivery\nCross-Family Swarm Loop"]
  subgraph Swarm["Gemini 4 Builders + Local Codex CLI (GPT) Review Loop"]
    S1["scout (Gemini 3.8 Flash)\nforge.json + Wiki / rg Blast Radius"] --> S2["author-* (Gemini 4 Hydrogen / Neon High)\n6-Field NEVER Brief + Fast Slice Test"]
    S2 --> PV["reviewer shell (Gemini 3.8 Flash)\nRun forge.json Build & Tests Green"]
    PV -->|"Green"| S3["review_with_codex.mjs\ncodex exec -s read-only (GPT) PASS"]
    PV -->|"Red (0 GPT cost)"| S2
    S3 -->|"CHANGES_REQUESTED (<90 or Blocker/Major)\nFix then R2 -> Gemini Neon"| S2
    S3 -->|"2-Round Cap Hit: Attack Premise"| H["Model Upgrade or\nSingle-Point User Decision"]
    S3 -->|"PASS (>= 90 & 0 Blocker/Major): Merge"| S4["wiki (Gemini 3.8 Flash)\nUpdate Wiki + PITFALLS.md (+ Optional TS Graph)"]
  end
  F --> Swarm
  Swarm --> G["Deliver 95% Production-Ready Result"]
```

---

## Cross-Family Model Matrix (`codex-cli` Default)

| Swarm Role | Pinned Model | Rationale |
| :--- | :--- | :--- |
| **`coordinator`** | Active session model (`Gemini 4 Neon` recommended) | Responsive human-facing orchestration; never blocks the chat writing heavy implementation code |
| **`scout` / `wiki`** | `gemini-3.8-flash-medium` | Low-latency reuse discovery, `rg`/wiki inspection, and post-merge wiki & `PITFALLS.md` compilation |
| **`author-<slice>`** | `gemini-4-hydrogen-high` | High-velocity execution for standard slices, extending existing services/components, and fast local tests |
| **`author-<core>`** | `gemini-4-neon-high` | Workhorse for complex cross-module state, DB transactions, concurrency/locking, and core abstractions |
| **`reviewer`** | **Round 1 (`codex-cli` default)**: `gemini-4-neon-medium` shell runs bounded build/tests, then invokes **`codex exec -s read-only` (ChatGPT/GPT)**<br>**Round 2 fix-check**: `gemini-4-neon-high`<br>*(Fallback if Codex unavailable: `gemini-4-neon-high` / `carbon-high`; also configurable as `tiered-codex`, `tiered`, or `gemini-only`)* | Pairs Gemini 4 builders with an orthogonal OpenAI GPT reviewer using your existing local ChatGPT login—zero Claude quota needed—while `gemini-4-neon-medium` reliably pre-runs builds/tests so GPT spends tokens strictly on architectural & defect analysis |

---

## Quick Start

```bash
# 1. Install or symlink into ~/.gemini/config/plugins/swarm-forge
./install.sh --link

# 2. (Optional, for default `codex-cli` GPT review) Ensure OpenAI Codex CLI is installed & logged in:
npm i -g @openai/codex
codex login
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
