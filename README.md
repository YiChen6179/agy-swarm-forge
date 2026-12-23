<div align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="Swarm Forge Logo" />
  <h1>agy-swarm-forge</h1>
  <p>English · <a href="./README.zh-CN.md">简体中文</a></p>
</div>

**Swarm Forge** (v2.3.0) is a language-agnostic engineering plugin for Google Antigravity.

It provides requirements clarification, multi-agent delivery, independent evidence-based review, and repository knowledge management across Java, Go, Python, Rust, C/C++, TypeScript, and polyglot repositories.

The default `tiered-codex` configuration uses Gemini 4 (Helium / Neon) for implementation, `gemini-4-carbon-high` for standard independent review, and the local OpenAI Codex CLI for high-risk or explicitly requested cross-family review.

## Quick Start

From the plugin repository root, install or symlink the plugin:

```bash
./install.sh --link
```

For high-risk cross-family review under the default `tiered-codex` strategy (or full `codex-cli` mode), install and authenticate the OpenAI Codex CLI:

```bash
npm install -g @openai/codex
codex login
```

Run the plugin's zero-dependency regression tests:

```bash
node --test
```

Open any target repository in Antigravity and ask:

> Initialize `.agents/forge.json` and `.agents/wiki/` for this repository.

## Architecture

Swarm Forge separates reusable engineering methods (Layer 1) from repository-specific facts and verification commands (Layer 2).

```mermaid
flowchart TB
  subgraph L1["Layer 1 - Language-agnostic kernel"]
    R["AGENTS.md"]
    G["grill-spec"]
    S["swarm-delivery"]
    V["strict-review"]
    W["repo-wiki"]
    A["arch-best-practices"]

    R --> G
    R --> S
    G --> S
    S --> V
    S --> W
    A -.-> S
    A -.-> V
  end

  subgraph L2["Layer 2 - Repository context"]
    P[".agents/forge.json"]
    K[".agents/wiki/"]
  end

  W --> P
  W --> K
  P -.-> S
  P -.-> V
  K -.-> S
  K -.-> V
```

### Layer 1 — Language-agnostic kernel

| Component | Responsibility |
| :--- | :--- |
| [AGENTS.md](./rules/AGENTS.md) | Collaboration rules, engineering principles, and task routing |
| [grill-spec](./skills/grill-spec/SKILL.md) | Clarify requirements and write verifiable acceptance contracts |
| [swarm-delivery](./skills/swarm-delivery/SKILL.md) | Coordinate heterogeneous workers, file ownership, and 2-round review cap |
| [strict-review](./skills/strict-review/SKILL.md) | Define bounded L1/L2 verification, snapshot integrity, and 100-point gate |
| [repo-wiki](./skills/repo-wiki/SKILL.md) | Initialize the project profile and maintain incremental repository knowledge |
| [arch-best-practices](./skills/arch-best-practices/SKILL.md) | Provide language-agnostic architecture references and technical verification |

Architecture references cover module design, data and transactions, concurrency, caching, and reliability. Language and framework conventions belong to each target repository.

### Layer 2 — Repository context

| Path | Responsibility |
| :--- | :--- |
| `.agents/forge.json` | Project profile, verification commands, review strategy, and guardrails |
| `.agents/wiki/INDEX.md` | Navigation, public entry points, and high-impact modules |
| `.agents/wiki/SYSTEM_PATTERNS.md` | Architecture, shared abstractions, and project-specific conventions |
| `.agents/wiki/domains/` | Domain rules, contracts, and state transitions |
| `.agents/wiki/PITFALLS.md` | Recurring failure mechanisms without effective automated safeguards |

`grill-spec` maintains per-feature acceptance contracts separately under `.agents/specs/`.

## Project Configuration

Use `repo-wiki` to initialize the project profile, or run the initializer directly:

```bash
node skills/repo-wiki/scripts/init_forge_profile.mjs /absolute/path/to/project
# Re-detect stack and verify commands while preserving custom review & reviewGuardrails:
node skills/repo-wiki/scripts/init_forge_profile.mjs /absolute/path/to/project --force
```

Example `.agents/forge.json` excerpt:

```json
{
  "verify": {
    "configured": true,
    "authorFastCmd": "go test -v -count=1 -timeout 30s ./internal/orders/...",
    "authorTimeoutSec": 30,
    "reviewerBuildCmd": "go vet ./...",
    "reviewerTestCmd": "go test -v -count=1 -timeout 90s ./internal/orders/...",
    "reviewerTimeoutSec": 90
  },
  "review": {
    "strategy": "tiered-codex",
    "codexModel": "gpt-6.3-astra",
    "codexReasoningEffort": "medium",
    "codexServiceTier": "default",
    "codexMaxRounds": 1,
    "codexTimeoutSec": 300
  },
  "reviewGuardrails": [
    "All order state changes must use the shared transition rules.",
    "Repeated payment callbacks must not create duplicate charges."
  ]
}
```

Match verification commands, test selection, and timeouts to the repository's actual build and test entry points. For mixed-language repositories, `verify.subprojects` maps directory scopes and `fileGlobs` independently. Leave unverified configuration marked `configured: false`.

## Default Model Roles

The default `tiered-codex` strategy uses `gemini-4-carbon-high` for routine reviews (zero Codex quota) and escalates high-risk or explicitly requested reviews to the local OpenAI Codex CLI (other strategies configurable in `.agents/forge.json`: `codex-cli`, `tiered`, `gemini-only`).

| Role | Model | Responsibility |
| :--- | :--- | :--- |
| `coordinator` | Active session model | Coordinate slicing, integration, and escalation |
| `scout` | `gemini-helium-high` | Identify existing capabilities and affected callers |
| `author-<slice>` | `gemini-helium-xhigh` | Implement scoped changes and local L1 verification |
| `author-<core>` | `gemini-4-neon-xhigh` | Handle core abstractions, transactions, and complex concurrency |
| `reviewer` | Routine & Round 2: `gemini-4-carbon-high`; High-risk: `gemini-helium-high` shell + Codex CLI (`gpt-6.3-astra` / `medium`) | Run L2 verification, enforce snapshot integrity, and issue read-only verdicts |
| `wiki` | `gemini-helium-high` | Update repository knowledge after `PASS` |

`review_with_codex.mjs` invokes `codex exec -s read-only --ephemeral` with explicit exit codes: `0` for valid verdicts, `2` for service unavailability (fallback allowed), and `1` for snapshot drift, truncation gates, or integrity failures (fallback forbidden).

## Usage

| Request | Behavior |
| :--- | :--- |
| A clearly scoped local adjustment | Inspect surrounding code, edit, and verify locally |
| A cross-file feature, refactor, core abstraction change, or unclear requirement | Establish an acceptance contract with `grill-spec`, then deliver via `swarm-delivery` |
| An explicit swarm request or `/swarm-delivery` | Start `swarm-delivery` directly, regardless of task size |
| An independent review | Use `strict-review` |
| Repository initialization or knowledge maintenance | Use `repo-wiki` |
| Architecture research or technical investigation | Use `arch-best-practices` |

## License

[MIT](./LICENSE)
