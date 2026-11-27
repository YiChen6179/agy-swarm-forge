#!/usr/bin/env node
/**
 * init_forge_profile.mjs
 * Language-agnostic Layer 2 project profiler for Swarm Forge.
 * Scans project manifests to generate `.agents/forge.json` and initializes
 * `.agents/wiki/` semantic skeleton files without overwriting existing knowledge.
 *
 * Usage:
 *   node init_forge_profile.mjs [targetRoot] [--force]
 */

import fs from 'node:fs';
import path from 'node:path';

const rawArgs = process.argv.slice(2);
let force = false;
let targetArg = '';

for (const arg of rawArgs) {
  if (arg === '--force' || arg === '-f') {
    force = true;
  } else if (arg === '--help' || arg === '-h') {
    console.log('Usage: node init_forge_profile.mjs [targetRoot] [--force]');
    process.exit(0);
  } else if (!arg.startsWith('-') && !targetArg) {
    targetArg = arg;
  } else {
    console.error(`[init_forge_profile] Unknown argument: ${arg}`);
    process.exit(1);
  }
}

const targetRoot = path.resolve(targetArg || process.cwd());
if (!fs.existsSync(targetRoot) || !fs.statSync(targetRoot).isDirectory()) {
  console.error(`[init_forge_profile] Target directory not found: ${targetRoot}`);
  process.exit(1);
}

const POLYGLOT_SUBDIRS = ['backend', 'server', 'api', 'frontend', 'web', 'apps'];

function readTextIfExists(filePath) {
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch {}
  return null;
}

function readJsonIfExists(filePath) {
  const raw = readTextIfExists(filePath);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function addUnique(set, items) {
  for (const item of items) {
    if (item) set.add(item);
  }
}

function detectInfraFromText(text, infraSet) {
  if (!text) return;
  const lower = text.toLowerCase();
  if (/postgres|postgresql|psycopg|pgx|asyncpg|lib\/pq|"pg"/.test(lower)) infraSet.add('postgresql');
  if (/mysql|mariadb|pymysql|mysql2|go-sql-driver\/mysql/.test(lower)) infraSet.add('mysql');
  if (/redis|redisson|lettuce|jedis|ioredis|go-redis/.test(lower)) infraSet.add('redis');
  if (/kafka|sarama|spring-kafka|kafkajs/.test(lower)) infraSet.add('kafka');
  if (/rabbitmq|spring-amqp|amqplib|pika/.test(lower)) infraSet.add('rabbitmq');
  if (/mongodb|mongoose|pymongo|mongo-driver/.test(lower)) infraSet.add('mongodb');
}

function hasPrimaryManifest(dir) {
  const manifests = [
    'pom.xml',
    'build.gradle',
    'build.gradle.kts',
    'go.mod',
    'pyproject.toml',
    'requirements.txt',
    'Cargo.toml',
    'tsconfig.json',
    'package.json'
  ];
  return manifests.some((name) => fs.existsSync(path.join(dir, name)));
}

function collectCandidateRoots(rootDir) {
  const roots = [rootDir];
  if (!hasPrimaryManifest(rootDir)) {
    for (const sub of POLYGLOT_SUBDIRS) {
      const subPath = path.join(rootDir, sub);
      if (!fs.existsSync(subPath) || !fs.statSync(subPath).isDirectory()) continue;
      if (sub === 'apps') {
        try {
          for (const entry of fs.readdirSync(subPath, { withFileTypes: true })) {
            if (entry.isDirectory()) {
              const appDir = path.join(subPath, entry.name);
              if (hasPrimaryManifest(appDir)) roots.push(appDir);
            }
          }
        } catch {}
      } else if (hasPrimaryManifest(subPath)) {
        roots.push(subPath);
      }
    }
  }
  return roots;
}

function analyzeDirectory(dir, state) {
  // 1. Java Maven
  const pomRaw = readTextIfExists(path.join(dir, 'pom.xml'));
  if (pomRaw !== null) {
    state.languages.add('java');
    const mvnCmd = fs.existsSync(path.join(dir, 'mvnw')) ? './mvnw' : 'mvn';
    const isMultiModule = /<modules>[\s\S]*?<module>/i.test(pomRaw);
    if (!state.primaryTool) {
      state.primaryTool = isMultiModule ? 'maven-multi-module' : 'maven';
      state.verify = isMultiModule
        ? {
            authorFastCmd: `${mvnCmd} test -Dtest={{testClass}} -pl {{module}}`,
            authorTimeoutSec: 30,
            reviewerBuildCmd: `${mvnCmd} test-compile -pl {{affectedModules}} -am`,
            reviewerTestCmd: `${mvnCmd} test -pl {{affectedModules}}`,
            reviewerTimeoutSec: 90
          }
        : {
            authorFastCmd: `${mvnCmd} test -Dtest={{testClass}}`,
            authorTimeoutSec: 30,
            reviewerBuildCmd: `${mvnCmd} test-compile`,
            reviewerTestCmd: `${mvnCmd} test -Dtest={{affectedTests}}`,
            reviewerTimeoutSec: 90
          };
    }
    const lower = pomRaw.toLowerCase();
    if (lower.includes('spring-boot')) state.frameworks.add('spring-boot');
    if (lower.includes('mybatis')) state.frameworks.add('mybatis');
    if (lower.includes('data-jpa') || lower.includes('hibernate') || lower.includes('jakarta.persistence')) {
      state.frameworks.add('jpa');
    }
    detectInfraFromText(pomRaw, state.infra);
  }

  // 2. Java / Kotlin Gradle
  const gradleKts = readTextIfExists(path.join(dir, 'build.gradle.kts'));
  const gradleGroovy = readTextIfExists(path.join(dir, 'build.gradle'));
  const gradleRaw = gradleKts ?? gradleGroovy;
  if (gradleRaw !== null) {
    state.languages.add('java');
    if (/kotlin/i.test(gradleRaw)) state.languages.add('kotlin');
    const gradleCmd = fs.existsSync(path.join(dir, 'gradlew')) ? './gradlew' : 'gradle';
    if (!state.primaryTool) {
      state.primaryTool = 'gradle';
      state.verify = {
        authorFastCmd: `${gradleCmd} test --tests {{testTarget}}`,
        authorTimeoutSec: 30,
        reviewerBuildCmd: `${gradleCmd} testClasses`,
        reviewerTestCmd: `${gradleCmd} test --tests {{affectedTests}}`,
        reviewerTimeoutSec: 90
      };
    }
    const lower = gradleRaw.toLowerCase();
    if (lower.includes('spring-boot') || lower.includes('org.springframework.boot')) {
      state.frameworks.add('spring-boot');
    }
    if (lower.includes('mybatis')) state.frameworks.add('mybatis');
    if (lower.includes('data-jpa') || lower.includes('hibernate') || lower.includes('jakarta.persistence')) {
      state.frameworks.add('jpa');
    }
    detectInfraFromText(gradleRaw, state.infra);
  }

  // 3. Go
  const goModRaw = readTextIfExists(path.join(dir, 'go.mod'));
  if (goModRaw !== null) {
    state.languages.add('go');
    if (!state.primaryTool) {
      state.primaryTool = 'go';
      state.verify = {
        authorFastCmd: 'go test ./{{package}}/... -timeout 30s',
        authorTimeoutSec: 30,
        reviewerBuildCmd: 'go vet ./...',
        reviewerTestCmd: 'go test {{affectedPackages}} -timeout 90s',
        reviewerTimeoutSec: 90
      };
    }
    const lower = goModRaw.toLowerCase();
    if (lower.includes('gin-gonic/gin')) state.frameworks.add('gin');
    if (lower.includes('labstack/echo')) state.frameworks.add('echo');
    if (lower.includes('gofiber/fiber')) state.frameworks.add('fiber');
    if (lower.includes('gorm.io/gorm')) state.frameworks.add('gorm');
    detectInfraFromText(goModRaw, state.infra);
  }

  // 4. Python
  const pyprojectRaw = readTextIfExists(path.join(dir, 'pyproject.toml'));
  const reqRaw = readTextIfExists(path.join(dir, 'requirements.txt'));
  if (pyprojectRaw !== null || reqRaw !== null) {
    state.languages.add('python');
    const combined = `${pyprojectRaw || ''}\n${reqRaw || ''}`;
    const lower = combined.toLowerCase();
    if (!state.primaryTool) {
      if (fs.existsSync(path.join(dir, 'uv.lock'))) state.primaryTool = 'uv';
      else if (fs.existsSync(path.join(dir, 'poetry.lock'))) state.primaryTool = 'poetry';
      else state.primaryTool = 'pip';

      const runner = state.primaryTool === 'uv'
        ? 'uv run pytest'
        : state.primaryTool === 'poetry'
          ? 'poetry run pytest'
          : 'pytest';
      const pyBin = state.primaryTool === 'uv'
        ? 'uv run python'
        : state.primaryTool === 'poetry'
          ? 'poetry run python'
          : 'python3';

      state.verify = {
        authorFastCmd: `${runner} {{testTarget}} -q`,
        authorTimeoutSec: 30,
        reviewerBuildCmd: `${pyBin} -m compileall -q .`,
        reviewerTestCmd: `${runner} {{affectedTests}} -q`,
        reviewerTimeoutSec: 90
      };
    }
    if (lower.includes('fastapi')) state.frameworks.add('fastapi');
    if (lower.includes('django')) state.frameworks.add('django');
    if (lower.includes('flask')) state.frameworks.add('flask');
    if (lower.includes('sqlalchemy')) state.frameworks.add('sqlalchemy');
    if (lower.includes('pytest')) state.frameworks.add('pytest');
    detectInfraFromText(combined, state.infra);
  }

  // 5. Rust
  const cargoRaw = readTextIfExists(path.join(dir, 'Cargo.toml'));
  if (cargoRaw !== null) {
    state.languages.add('rust');
    if (!state.primaryTool) {
      state.primaryTool = 'cargo';
      state.verify = {
        authorFastCmd: 'cargo test {{testTarget}}',
        authorTimeoutSec: 30,
        reviewerBuildCmd: 'cargo check --tests',
        reviewerTestCmd: 'cargo test {{affectedTests}}',
        reviewerTimeoutSec: 90
      };
    }
    const lower = cargoRaw.toLowerCase();
    if (lower.includes('axum')) state.frameworks.add('axum');
    if (lower.includes('actix-web')) state.frameworks.add('actix-web');
    if (lower.includes('tokio')) state.frameworks.add('tokio');
    if (lower.includes('sqlx')) state.frameworks.add('sqlx');
    if (lower.includes('diesel')) state.frameworks.add('diesel');
    detectInfraFromText(cargoRaw, state.infra);
  }

  // 6. TypeScript / JavaScript
  const hasTsConfig = fs.existsSync(path.join(dir, 'tsconfig.json'));
  const pkgJson = readJsonIfExists(path.join(dir, 'package.json'));
  if (hasTsConfig || pkgJson) {
    const deps = {
      ...(pkgJson?.dependencies || {}),
      ...(pkgJson?.devDependencies || {})
    };
    const depNames = Object.keys(deps);
    const hasTs = hasTsConfig || depNames.includes('typescript');
    state.languages.add(hasTs ? 'typescript' : 'javascript');
    state.tsAstGraph = true;

    if (depNames.includes('next')) state.frameworks.add('nextjs');
    if (depNames.includes('react')) state.frameworks.add('react');
    if (depNames.includes('vue')) state.frameworks.add('vue');
    if (depNames.includes('hono')) state.frameworks.add('hono');
    if (depNames.includes('drizzle-orm')) state.frameworks.add('drizzle');
    if (depNames.includes('vitest')) state.frameworks.add('vitest');
    if (depNames.includes('jest')) state.frameworks.add('jest');
    detectInfraFromText(depNames.join(' '), state.infra);

    if (!state.primaryTool) {
      let pm = 'npm';
      if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) pm = 'pnpm';
      else if (fs.existsSync(path.join(dir, 'yarn.lock'))) pm = 'yarn';
      else if (fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock'))) pm = 'bun';

      state.primaryTool = pm;
      const scripts = pkgJson?.scripts || {};
      const buildCmd = scripts.typecheck
        ? `${pm} run typecheck`
        : hasTs
          ? 'npx tsc --noEmit'
          : scripts.build
            ? `${pm} run build`
            : 'node --check {{changedFiles}}';

      let fastCmd = `${pm} test -- {{testTarget}}`;
      let testCmd = `${pm} test`;
      if (depNames.includes('vitest')) {
        fastCmd = 'npx vitest run {{testTarget}} --testTimeout=10000';
        testCmd = 'npx vitest related {{changedFiles}} --run';
      } else if (depNames.includes('jest')) {
        fastCmd = 'npx jest {{testTarget}}';
        testCmd = 'npx jest --findRelatedTests {{changedFiles}} --passWithNoTests';
      }

      state.verify = {
        authorFastCmd: fastCmd,
        authorTimeoutSec: 30,
        reviewerBuildCmd: buildCmd,
        reviewerTestCmd: testCmd,
        reviewerTimeoutSec: 90
      };
    }
  }

  // 7. Infra signals from Compose files
  for (const composeName of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
    const composeRaw = readTextIfExists(path.join(dir, composeName));
    if (composeRaw) detectInfraFromText(composeRaw, state.infra);
  }
}

function classifyProjectKind(languages, frameworks, infra) {
  const frontendSignals = new Set(['nextjs', 'react', 'vue', 'svelte', 'angular']);
  const backendFrameworks = new Set([
    'spring-boot', 'mybatis', 'jpa', 'hono', 'gin', 'echo', 'fiber',
    'gorm', 'fastapi', 'django', 'flask', 'sqlalchemy', 'axum', 'actix-web', 'drizzle'
  ]);
  const backendLangs = new Set(['java', 'kotlin', 'go', 'rust']);

  const hasFrontend = [...frameworks].some((f) => frontendSignals.has(f));
  const hasBackend =
    [...frameworks].some((f) => backendFrameworks.has(f)) ||
    [...languages].some((l) => backendLangs.has(l)) ||
    infra.size > 0;

  if (hasFrontend && hasBackend) {
    return languages.size > 1 ? 'polyglot' : 'fullstack';
  }
  if (hasBackend) return 'backend';
  if (hasFrontend) return 'frontend';
  return 'library';
}

function deriveGrillFocus(projectKind) {
  const backendFocus = ['api-contract', 'transaction-boundary', 'idempotency', 'error-codes', 'backward-compatibility'];
  const frontendFocus = ['component-reuse', 'ui-four-states', 'interaction-flow', 'data-sync'];

  if (projectKind === 'backend') return backendFocus;
  if (projectKind === 'frontend') return frontendFocus;
  if (projectKind === 'fullstack' || projectKind === 'polyglot') {
    return [...backendFocus, ...frontendFocus];
  }
  return ['public-api', 'edge-inputs', 'error-handling', 'backward-compatibility'];
}

function detectBuildFallback(rootDir, state) {
  if (state.primaryTool) return;
  if (fs.existsSync(path.join(rootDir, 'CMakeLists.txt'))) {
    state.primaryTool = 'cmake';
    state.verify = {
      authorFastCmd: 'ctest --test-dir build -R {{testTarget}} --output-on-failure',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'cmake --build build',
      reviewerTestCmd: 'ctest --test-dir build --output-on-failure',
      reviewerTimeoutSec: 90
    };
  } else if (fs.existsSync(path.join(rootDir, 'Makefile'))) {
    state.primaryTool = 'make';
    state.verify = {
      authorFastCmd: 'make test TARGET={{testTarget}}',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'make build',
      reviewerTestCmd: 'make test',
      reviewerTimeoutSec: 90
    };
  } else {
    state.primaryTool = 'custom';
    state.verify = {
      authorFastCmd: 'echo "TODO: configure verify.authorFastCmd in .agents/forge.json"',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'echo "TODO: configure verify.reviewerBuildCmd in .agents/forge.json"',
      reviewerTestCmd: 'echo "TODO: configure verify.reviewerTestCmd in .agents/forge.json"',
      reviewerTimeoutSec: 90
    };
  }
}

const candidateRoots = collectCandidateRoots(targetRoot);
const state = {
  languages: new Set(),
  frameworks: new Set(),
  infra: new Set(),
  primaryTool: '',
  verify: null,
  tsAstGraph: false
};

for (const dir of candidateRoots) {
  analyzeDirectory(dir, state);
}
// Also check root compose files if candidateRoots didn't include root (impossible since root is always [0])
detectBuildFallback(targetRoot, state);

const projectKind = classifyProjectKind(state.languages, state.frameworks, state.infra);
const grillFocus = deriveGrillFocus(projectKind);

const forgeProfile = {
  schemaVersion: 1,
  projectName: path.basename(targetRoot),
  projectKind,
  languages: [...state.languages],
  frameworks: [...state.frameworks],
  infra: [...state.infra],
  buildTool: state.primaryTool,
  grillFocus,
  verify: state.verify,
  review: {
    strategy: 'codex-cli',
    defaultReviewerModel: 'gemini-4-neon-high',
    highRiskReviewerModel: 'claude-sonnet-5-5-high',
    quotaFallbackModel: 'gemini-4-carbon-high',
    preVerifyWithFlash: true,
    claudeMaxRounds: 1,
    codexModel: 'gpt-6.2-sol',
    codexReasoningEffort: 'high',
    codexMaxRounds: 1,
    codexTimeoutSec: 180
  },
  reviewGuardrails: [],
  optionalScanners: {
    tsAstGraph: state.tsAstGraph
  }
};

const agentsDir = path.join(targetRoot, '.agents');
const wikiDir = path.join(agentsDir, 'wiki');
const forgeJsonPath = path.join(agentsDir, 'forge.json');
fs.mkdirSync(wikiDir, { recursive: true });

let forgeJsonCreated = false;
let forgeJsonUpdated = false;

if (!fs.existsSync(forgeJsonPath)) {
  fs.writeFileSync(forgeJsonPath, JSON.stringify(forgeProfile, null, 2) + '\n', 'utf8');
  forgeJsonCreated = true;
} else if (force) {
  fs.writeFileSync(forgeJsonPath, JSON.stringify(forgeProfile, null, 2) + '\n', 'utf8');
  forgeJsonUpdated = true;
}

// Always preserve existing semantic Wiki files (never overwrite even with --force)
const createdWikiFiles = [];
const hasGeneratedDir = fs.existsSync(path.join(wikiDir, '_generated'));

const indexPath = path.join(wikiDir, 'INDEX.md');
if (!fs.existsSync(indexPath)) {
  const optionalGeneratedLines = hasGeneratedDir
    ? [
        `- [组件变体与符号索引](./_generated/COMPONENT_INDEX.md) — TS/JS 自动提取（可选增强）`,
        `- [模块依赖图谱](./_generated/MODULE_GRAPH.md) — TS/JS 自动生成拓扑与核心枢纽`
      ]
    : [
        `- _（若项目启用 TS/JS AST 增强，运行 \`scan_ts_graph.mjs\` 后会在此出现 \`_generated/\` 链接；非 TS 仓库默认使用 \`rg\` 检索调用方评估爆炸半径）_`
      ];

  fs.writeFileSync(
    indexPath,
    [
      `# 项目架构与知识图谱总索引（Wiki Index）`,
      ``,
      `> 本目录由 **Swarm Forge** 维护：结合项目画像 [forge.json](../forge.json) 与增量编译型语义词条，消除跨会话失忆与重复造轮子。`,
      ``,
      `## 1. 结构与复用必查索引`,
      `- [项目技术画像与验证契约](../forge.json) — 技术栈、受影响构建/测试命令模板与 \`reviewGuardrails\` 红线`,
      `- [系统技术约定与设计模式](./SYSTEM_PATTERNS.md) — 分层边界、既有复用资产、数据/错误处理规范`,
      `- [高频踩坑与错题本](./PITFALLS.md) — **编码与 Review 前必读，防止重犯历史扣分项**`,
      ...optionalGeneratedLines,
      ``,
      `## 2. 核心高危模块 / High-Impact Modules（修改前必查爆炸半径）`,
      `| 模块 / 文件路径 | 职责说明 | 主要上游调用方（可用 \`rg\` 核查） |`,
      `| :--- | :--- | :--- |`,
      `| _待补充_ | _例如：公共认证、分布式锁、全局错误码、基础 UI 原语_ | _待补充_ |`,
      ``,
      `## 3. 业务域词条（Domains）`,
      `_随着功能迭代在 \`./domains/\` 下按模块沉淀，原位更新当前设计，不记流水账。_`,
      ``
    ].join('\n'),
    'utf8'
  );
  createdWikiFiles.push('INDEX.md');
}

const patternsPath = path.join(wikiDir, 'SYSTEM_PATTERNS.md');
if (!fs.existsSync(patternsPath)) {
  const stackSummary = [
    forgeProfile.languages.join(', ') || 'TBD',
    forgeProfile.frameworks.join(', '),
    forgeProfile.infra.join(', ')
  ]
    .filter(Boolean)
    .join(' / ');

  fs.writeFileSync(
    patternsPath,
    [
      `# 系统技术约定与复用模式（System Patterns）`,
      ``,
      `> 探测技术栈：\`${stackSummary}\`（构建工具：\`${forgeProfile.buildTool}\`）。待首次任务或 \`repo-wiki\` 技能结合源码补全（原位精炼更新，控制在 150 行以内）：`,
      ``,
      `## 1. 架构分层与模块边界约定（Architecture & Layering）`,
      `- **目录与分层结构**：_待补充（如 Controller / Domain Service / Repository 或模块边界）_`,
      `- **单向依赖规则**：_待补充_`,
      ``,
      `## 2. 可复用核心抽象（Services / Components / Utils / DTOs）`,
      `- **既有共享服务与工具包**：_待补充（新增 Helper/Util/Service/Component 前先查此处与 \`rg\`）_`,
      `- **扩展约定**（如 UI \`variant/slot\` 或后端策略/适配器扩展方式）：_待补充_`,
      ``,
      `## 3. 数据访问、状态流转与错误处理约定`,
      `- **数据库/事务/缓存规范**：_待补充_`,
      `- **统一异常、错误码与外部调用超时**：_待补充_`,
      ``,
      `## 4. 项目红线与增量开发禁区`,
      `- 严禁绕过既有基础设施封装重复造轮子；重构时必须同批清理旧入口，禁止留下“同一件事两套并存写法”。`,
      `- 建议将最硬性的红线同步写入 \`.agents/forge.json\` 的 \`reviewGuardrails\` 数组中，供每次 Review 强制核查。`,
      ``
    ].join('\n'),
    'utf8'
  );
  createdWikiFiles.push('SYSTEM_PATTERNS.md');
}

const pitfallsPath = path.join(wikiDir, 'PITFALLS.md');
if (!fs.existsSync(pitfallsPath)) {
  fs.writeFileSync(
    pitfallsPath,
    [
      `# 项目高频踩坑与错题本（Pitfalls & Guardrails）`,
      ``,
      `> 本文件记录历次 \`strict-review\` 打回暴露出的真实项目易错点（原位去重合并，严控在 30 条以内，不记日期流水账）。所有 Author 动工前必读：`,
      ``,
      `- _暂无历史打回记录；首次发生 Review 返修后由 \`wiki\` 节点自动提炼沉淀。_`,
      ``
    ].join('\n'),
    'utf8'
  );
  createdWikiFiles.push('PITFALLS.md');
}

console.log(
  JSON.stringify({
    ok: true,
    forgeJsonCreated,
    forgeJsonUpdated,
    detected: {
      projectKind: forgeProfile.projectKind,
      languages: forgeProfile.languages,
      frameworks: forgeProfile.frameworks,
      infra: forgeProfile.infra,
      buildTool: forgeProfile.buildTool,
      reviewStrategy: forgeProfile.review.strategy,
      tsAstGraph: forgeProfile.optionalScanners.tsAstGraph
    },
    wikiDir: path.relative(targetRoot, wikiDir),
    createdWikiFiles
  })
);
