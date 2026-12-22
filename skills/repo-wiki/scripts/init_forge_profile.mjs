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
import { ensureWikiSkeleton } from './wiki_skeleton.mjs';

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
    'package.json',
    'CMakeLists.txt',
    'Makefile'
  ];
  return manifests.some((name) => fs.existsSync(path.join(dir, name)));
}

function collectCandidateRoots(rootDir) {
  const roots = [rootDir];
  const seen = new Set([path.resolve(rootDir)]);
  const pushIfManifest = (dirPath) => {
    const resolved = path.resolve(dirPath);
    if (seen.has(resolved)) return;
    if (hasPrimaryManifest(resolved)) {
      seen.add(resolved);
      roots.push(resolved);
    }
  };

  // Always inspect well-known polyglot subdirectories even when rootDir also has a manifest
  for (const sub of POLYGLOT_SUBDIRS) {
    const subPath = path.join(rootDir, sub);
    if (!fs.existsSync(subPath) || !fs.statSync(subPath).isDirectory()) continue;
    if (sub === 'apps') {
      try {
        for (const entry of fs.readdirSync(subPath, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            pushIfManifest(path.join(subPath, entry.name));
          }
        }
      } catch {}
    } else {
      pushIfManifest(subPath);
    }
  }
  return roots;
}

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

function scopeCmd(relDir, cmd) {
  if (!relDir || relDir === '.') return cmd;
  const safeDir = !relDir.startsWith('-') && /^[A-Za-z0-9._/-]+$/.test(relDir)
    ? relDir
    : shellSingleQuote(relDir);
  return `cd ${safeDir} && ${cmd}`;
}

function scopeVerify(relDir, verify) {
  return {
    configured: verify.configured,
    authorFastCmd: scopeCmd(relDir, verify.authorFastCmd),
    authorTimeoutSec: verify.authorTimeoutSec,
    reviewerBuildCmd: scopeCmd(relDir, verify.reviewerBuildCmd),
    reviewerTestCmd: scopeCmd(relDir, verify.reviewerTestCmd),
    reviewerTimeoutSec: verify.reviewerTimeoutSec
  };
}

function recordSubproject(state, relDir, buildTool, verify, fileGlobs = []) {
  const scoped = scopeVerify(relDir, verify);
  state.subprojects.push({
    path: relDir || '.',
    buildTool,
    fileGlobs,
    verify: scoped
  });
  if (!state.primaryTool) {
    state.primaryTool = buildTool;
    state.verify = scoped;
  }
}

function mvnRunWithExecutedCheck(mvnCmd, mvnArgs) {
  return `(LOG="$(mktemp)" || exit 1; trap 'rm -f "$LOG"' EXIT; ${mvnCmd} -B ${mvnArgs} >"$LOG" 2>&1; RC=$?; cat "$LOG"; [ "$RC" -eq 0 ] || exit "$RC"; awk '/Tests run:[ \\t]*[0-9]+,[ \\t]*Failures:[ \\t]*[0-9]+,[ \\t]*Errors:[ \\t]*[0-9]+/{t=0;s=0;if(match($0,/Tests run:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Tests run:[ \\t]*/,"",v);t=v+0}if(match($0,/Skipped:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Skipped:[ \\t]*/,"",v);s=v+0}if(t>s)executed+=(t-s)} END{exit (executed>0?0:1)}' "$LOG")`;
}

function ctestRunWithExecutedCheck(argsTail = '') {
  const suffix = argsTail ? ` _ ${argsTail}` : '';
  return `sh -c 'OUT=$(ctest --test-dir build "$@" --output-on-failure 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "Test #[0-9]+:.*[[:space:]]Passed([[:space:]]|$)"'${suffix}`;
}

function analyzeDirectory(dir, rootDir, state) {
  const relDir = path.relative(rootDir, dir).split(path.sep).join('/') || '.';
  const beforeCount = state.subprojects.length;

  // 1. Java Maven
  const pomRaw = readTextIfExists(path.join(dir, 'pom.xml'));
  if (pomRaw !== null) {
    state.languages.add('java');
    const mvnCmd = fs.existsSync(path.join(dir, 'mvnw')) ? './mvnw' : 'mvn';
    const isMultiModule = /<modules>[\s\S]*?<module>/i.test(pomRaw);
    const buildTool = isMultiModule ? 'maven-multi-module' : 'maven';
    const verify = isMultiModule
      ? {
          configured: true,
          authorFastCmd: mvnRunWithExecutedCheck(
            mvnCmd,
            'test -pl "{{module}}" -am -Dtest="{{testClass}}" -DfailIfNoTests=false -Dsurefire.failIfNoSpecifiedTests=false'
          ),
          authorTimeoutSec: 30,
          reviewerBuildCmd: `${mvnCmd} test-compile -pl {{affectedModules}} -am`,
          reviewerTestCmd: mvnRunWithExecutedCheck(
            mvnCmd,
            'test -pl {{affectedModules}} -am -DfailIfNoTests=false'
          ),
          reviewerTimeoutSec: 90
        }
      : {
          configured: true,
          authorFastCmd: mvnRunWithExecutedCheck(mvnCmd, 'test -Dtest={{testClass}}'),
          authorTimeoutSec: 30,
          reviewerBuildCmd: `${mvnCmd} test-compile`,
          reviewerTestCmd: mvnRunWithExecutedCheck(mvnCmd, 'test -Dtest={{affectedTests}}'),
          reviewerTimeoutSec: 90
        };
    recordSubproject(state, relDir, buildTool, verify, ['**/*.java', '**/pom.xml', 'pom.xml', 'mvnw']);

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
    recordSubproject(state, relDir, 'gradle', {
      configured: true,
      authorFastCmd: `${gradleCmd} test --tests {{testTarget}}`,
      authorTimeoutSec: 30,
      reviewerBuildCmd: `${gradleCmd} testClasses`,
      reviewerTestCmd: `${gradleCmd} test --tests {{affectedTests}}`,
      reviewerTimeoutSec: 90
    }, ['**/*.java', '**/*.kt', '**/*.kts', '**/build.gradle', '**/build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradlew']);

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
    recordSubproject(state, relDir, 'go', {
      configured: true,
      authorFastCmd: 'go test ./{{package}}/... -timeout 30s',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'go vet ./...',
      reviewerTestCmd: 'go test {{affectedPackages}} -timeout 90s',
      reviewerTimeoutSec: 90
    }, ['**/*.go', 'go.mod', 'go.sum', 'go.work', 'go.work.sum']);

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
    const pyTool = fs.existsSync(path.join(dir, 'uv.lock'))
      ? 'uv'
      : fs.existsSync(path.join(dir, 'poetry.lock'))
        ? 'poetry'
        : 'pip';

    const runner = pyTool === 'uv'
      ? 'uv run pytest'
      : pyTool === 'poetry'
        ? 'poetry run pytest'
        : 'pytest';
    const pyBin = pyTool === 'uv'
      ? 'uv run python'
      : pyTool === 'poetry'
        ? 'poetry run python'
        : 'python3';

    recordSubproject(state, relDir, pyTool, {
      configured: true,
      authorFastCmd: `${runner} {{testTarget}} -q`,
      authorTimeoutSec: 30,
      reviewerBuildCmd: `${pyBin} -m compileall -q .`,
      reviewerTestCmd: `${runner} {{affectedTests}} -q`,
      reviewerTimeoutSec: 90
    }, ['**/*.py', 'pyproject.toml', 'requirements*.txt', 'uv.lock', 'poetry.lock']);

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
    recordSubproject(state, relDir, 'cargo', {
      configured: true,
      authorFastCmd: 'sh -c \'OUT=$(timeout 30s cargo test "$@" 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;"\' _ {{testTarget}}',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'cargo check --tests',
      reviewerTestCmd: 'timeout 90s sh -c \'if [ "$#" -eq 0 ]; then OUT=$(cargo test 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;"; else for t in "$@"; do OUT=$(cargo test "$t" 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit 1; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;" || exit 1; done; fi\' _ {{affectedTests}}',
      reviewerTimeoutSec: 90
    }, ['**/*.rs', '**/Cargo.toml', 'Cargo.toml', 'Cargo.lock']);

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

    let pm = 'npm';
    if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) pm = 'pnpm';
    else if (fs.existsSync(path.join(dir, 'yarn.lock'))) pm = 'yarn';
    else if (fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock'))) pm = 'bun';

    const scripts = pkgJson?.scripts || {};
    const buildCmd = scripts.typecheck
      ? `${pm} run typecheck`
      : hasTs
        ? 'npx tsc --noEmit'
        : scripts.build
          ? `${pm} run build`
          : 'for f in {{changedFiles}}; do [ -f "$f" ] || continue; case "$f" in *.js|*.mjs|*.cjs) node --check "$f" || exit 1 ;; esac; done';

    const hasPkgTestScript =
      typeof scripts.test === 'string' &&
      scripts.test.trim().length > 0 &&
      !/no test specified/i.test(scripts.test);

    let configured = true;
    let fastCmd = `${pm} test -- {{testTarget}}`;
    let testCmd = `${pm} test`;
    if (depNames.includes('vitest')) {
      fastCmd = 'npx vitest run {{testTarget}} --testTimeout=10000';
      testCmd = 'npx vitest related {{changedFiles}} --run';
    } else if (depNames.includes('jest')) {
      fastCmd = 'npx jest {{testTarget}}';
      testCmd = 'npx jest --findRelatedTests {{changedFiles}}';
    } else if (!hasPkgTestScript) {
      configured = false;
      fastCmd = 'echo "[Swarm Forge] ERROR: verify.authorFastCmd has no JS/TS test script configured in .agents/forge.json" >&2; exit 2';
      testCmd = 'echo "[Swarm Forge] ERROR: verify.reviewerTestCmd has no JS/TS test script configured in .agents/forge.json" >&2; exit 2';
    }

    recordSubproject(state, relDir, pm, {
      configured,
      authorFastCmd: fastCmd,
      authorTimeoutSec: 30,
      reviewerBuildCmd: buildCmd,
      reviewerTestCmd: testCmd,
      reviewerTimeoutSec: 90
    }, ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs', 'package.json', 'tsconfig*.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb']);
  }

  // 6b. CMake (always detect even if co-located with another language manifest in the same directory)
  if (fs.existsSync(path.join(dir, 'CMakeLists.txt'))) {
    recordSubproject(state, relDir, 'cmake', {
      configured: true,
      authorFastCmd: ctestRunWithExecutedCheck('-R {{testTarget}}'),
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'cmake --build build',
      reviewerTestCmd: ctestRunWithExecutedCheck(),
      reviewerTimeoutSec: 90
    }, ['**/*.c', '**/*.cc', '**/*.cpp', '**/*.cxx', '**/*.h', '**/*.hh', '**/*.hpp', 'CMakeLists.txt', '**/CMakeLists.txt', '**/*.cmake']);
  }

  // 6c. Make (fallback only when directory had no higher-priority language/build manifest)
  if (state.subprojects.length === beforeCount && fs.existsSync(path.join(dir, 'Makefile'))) {
    recordSubproject(state, relDir, 'make', {
      configured: true,
      authorFastCmd: 'make test TARGET={{testTarget}}',
      authorTimeoutSec: 30,
      reviewerBuildCmd: 'make build',
      reviewerTestCmd: 'make test',
      reviewerTimeoutSec: 90
    }, ['**/*.c', '**/*.cc', '**/*.cpp', '**/*.cxx', '**/*.h', '**/*.hh', '**/*.hpp', 'Makefile', '**/Makefile', '*.mk', '**/*.mk']);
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

function detectBuildFallback(state) {
  if (state.subprojects.length > 0) return;
  state.primaryTool = 'custom';
  state.verify = {
    configured: false,
    authorFastCmd: 'echo "[Swarm Forge] ERROR: verify.authorFastCmd is not configured in .agents/forge.json" >&2; exit 2',
    authorTimeoutSec: 30,
    reviewerBuildCmd: 'echo "[Swarm Forge] ERROR: verify.reviewerBuildCmd is not configured in .agents/forge.json" >&2; exit 2',
    reviewerTestCmd: 'echo "[Swarm Forge] ERROR: verify.reviewerTestCmd is not configured in .agents/forge.json" >&2; exit 2',
    reviewerTimeoutSec: 90
  };
}

const candidateRoots = collectCandidateRoots(targetRoot);
const state = {
  languages: new Set(),
  frameworks: new Set(),
  infra: new Set(),
  primaryTool: '',
  verify: null,
  subprojects: [],
  tsAstGraph: false
};

for (const dir of candidateRoots) {
  analyzeDirectory(dir, targetRoot, state);
}
detectBuildFallback(state);

const projectKind = classifyProjectKind(state.languages, state.frameworks, state.infra);
const grillFocus = deriveGrillFocus(projectKind);
const verifyBlock = state.subprojects.length > 1
  ? {
      ...state.verify,
      configured: state.subprojects.every((s) => s.verify.configured),
      subprojects: state.subprojects
    }
  : state.verify;

const forgeProfile = {
  schemaVersion: 1,
  projectName: path.basename(targetRoot),
  projectKind,
  languages: [...state.languages],
  frameworks: [...state.frameworks],
  infra: [...state.infra],
  buildTool: state.primaryTool,
  grillFocus,
  verify: verifyBlock,
  review: {
    strategy: 'codex-cli',
    defaultReviewerModel: 'gemini-4-neon-high',
    highRiskReviewerModel: 'claude-sonnet-5-5-high',
    quotaFallbackModel: 'gemini-4-carbon-high',
    preVerifyWithFlash: true,
    claudeMaxRounds: 1,
    codexModel: 'gpt-6.3-astra',
    codexReasoningEffort: 'high',
    codexServiceTier: 'default',
    codexMaxRounds: 1,
    codexTimeoutSec: 300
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

// Always preserve existing semantic Wiki files via unified helper (never overwrite even with --force)
const stackSummary = [
  forgeProfile.languages.join(', ') || 'TBD',
  forgeProfile.frameworks.join(', '),
  forgeProfile.infra.join(', ')
]
  .filter(Boolean)
  .join(' / ');

const createdWikiFiles = ensureWikiSkeleton({
  targetRoot,
  wikiDir,
  stackSummary,
  buildTool: forgeProfile.buildTool
});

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
      verifyConfigured: forgeProfile.verify.configured,
      subprojectsCount: state.subprojects.length,
      reviewStrategy: forgeProfile.review.strategy,
      tsAstGraph: forgeProfile.optionalScanners.tsAstGraph
    },
    wikiDir: path.relative(targetRoot, wikiDir),
    createdWikiFiles
  })
);
