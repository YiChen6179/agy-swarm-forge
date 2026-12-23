#!/usr/bin/env node
/**
 * init_forge_profile.mjs
 * Language-agnostic Layer 2 project profiler for Swarm Forge.
 * Scans project manifests to generate `.agents/forge.json` and initializes
 * `.agents/wiki/` semantic skeleton files without overwriting existing knowledge.
 *
 * Usage:
 *   node init_forge_profile.mjs [targetRoot] [--force | --reset]
 *     --force  Re-detect stack & verify commands while preserving custom `review` & `reviewGuardrails`
 *     --reset  Overwrite `.agents/forge.json` completely with fresh defaults (never overwrites `.agents/wiki/`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { ensureWikiSkeleton } from './wiki_skeleton.mjs';

const rawArgs = process.argv.slice(2);
let force = false;
let reset = false;
let targetArg = '';

for (const arg of rawArgs) {
  if (arg === '--force' || arg === '-f') {
    force = true;
  } else if (arg === '--reset') {
    reset = true;
  } else if (arg === '--help' || arg === '-h') {
    console.log('Usage: node init_forge_profile.mjs [targetRoot] [--force | --reset]');
    process.exit(0);
  } else if (!arg.startsWith('-') && !targetArg) {
    targetArg = arg;
  } else {
    console.error(`[init_forge_profile] Unknown argument: ${arg}`);
    process.exit(1);
  }
}

if (force && reset) {
  console.error('[init_forge_profile] Cannot combine --force and --reset; choose one.');
  process.exit(1);
}

const targetRoot = path.resolve(targetArg || process.cwd());
if (!fs.existsSync(targetRoot) || !fs.statSync(targetRoot).isDirectory()) {
  console.error(`[init_forge_profile] Target directory not found: ${targetRoot}`);
  process.exit(1);
}

const POLYGLOT_SUBDIRS = ['backend', 'server', 'api', 'frontend', 'web'];
const MONOREPO_CONTAINER_DIRS = ['apps', 'packages', 'services', 'libs'];
const SKIP_SCAN_DIRS = new Set([
  '.git', 'node_modules', 'build', 'dist', 'target', '.venv', 'venv',
  '__pycache__', 'out', 'cmake-build-debug', 'cmake-build-release'
]);
const JS_APP_OR_TEST_DEPS = new Set([
  'typescript', 'next', 'react', 'vue', 'svelte', 'angular', '@angular/core',
  'hono', 'express', 'fastify', 'koa', '@nestjs/core', 'drizzle-orm',
  'prisma', '@prisma/client', 'vitest', 'jest', 'mocha', 'ava',
  'vite', 'webpack', 'rollup', 'esbuild', 'tsup', 'nuxt', 'astro', 'remix'
]);
const JS_TOOLING_ONLY_DEPS = new Set([
  'husky', 'lint-staged', 'prettier', 'eslint', 'commitlint',
  '@commitlint/cli', '@commitlint/config-conventional',
  'standard-version', 'semantic-release', 'changesets', '@changesets/cli',
  'rimraf', 'cross-env', 'concurrently', 'npm-run-all', 'turbo', 'lerna'
]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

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
    pushIfManifest(subPath);
  }
  for (const container of MONOREPO_CONTAINER_DIRS) {
    const containerPath = path.join(rootDir, container);
    if (!fs.existsSync(containerPath) || !fs.statSync(containerPath).isDirectory()) continue;
    try {
      for (const entry of fs.readdirSync(containerPath, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          pushIfManifest(path.join(containerPath, entry.name));
        }
      }
    } catch {}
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

function recordSubproject(state, relDir, buildTool, verify, fileGlobs = [], meta = {}) {
  const scoped = scopeVerify(relDir, verify);
  state.subprojects.push({
    path: relDir || '.',
    buildTool,
    fileGlobs,
    verify: scoped,
    _meta: meta
  });
}

function resolveWrapperCmd(dir, rootDir, wrapperName, fallbackCmd) {
  if (fs.existsSync(path.join(dir, wrapperName))) {
    return `./${wrapperName}`;
  }
  const rootWrapper = path.join(rootDir, wrapperName);
  if (path.resolve(dir) !== path.resolve(rootDir) && fs.existsSync(rootWrapper)) {
    const rel = path.relative(dir, rootWrapper).split(path.sep).join('/');
    return rel.startsWith('.') ? rel : `./${rel}`;
  }
  return fallbackCmd;
}

function parsePackageManagerField(pkgJson) {
  const pmField = pkgJson?.packageManager;
  if (typeof pmField !== 'string') return '';
  const match = pmField.trim().match(/^(pnpm|yarn|bun|npm)(?:@|$)/i);
  return match ? match[1].toLowerCase() : '';
}

function detectJsPackageManagerInDir(dir, pkgJson) {
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock'))) return 'bun';
  if (fs.existsSync(path.join(dir, 'package-lock.json')) || fs.existsSync(path.join(dir, 'npm-shrinkwrap.json'))) return 'npm';
  return parsePackageManagerField(pkgJson);
}

function detectJsPackageManager(dir, rootDir, dirPkgJson) {
  const localPm = detectJsPackageManagerInDir(dir, dirPkgJson);
  if (localPm) return localPm;
  if (path.resolve(dir) !== path.resolve(rootDir)) {
    const rootPkgJson = readJsonIfExists(path.join(rootDir, 'package.json'));
    const rootPm = detectJsPackageManagerInDir(rootDir, rootPkgJson);
    if (rootPm) return rootPm;
  }
  return 'npm';
}

function detectPythonTool(dir, rootDir) {
  if (fs.existsSync(path.join(dir, 'uv.lock'))) return 'uv';
  if (fs.existsSync(path.join(dir, 'poetry.lock'))) return 'poetry';
  if (path.resolve(dir) !== path.resolve(rootDir)) {
    if (fs.existsSync(path.join(rootDir, 'uv.lock'))) return 'uv';
    if (fs.existsSync(path.join(rootDir, 'poetry.lock'))) return 'poetry';
  }
  return 'pip';
}

function hasWorkspacesField(pkgJson) {
  const ws = pkgJson?.workspaces;
  if (Array.isArray(ws)) return ws.length > 0;
  if (isPlainObject(ws)) {
    if (Array.isArray(ws.packages)) return ws.packages.length > 0;
    return Object.keys(ws).length > 0;
  }
  return false;
}

function isRootJsWorkspace(rootDir, rootPkgJson) {
  return fs.existsSync(path.join(rootDir, 'pnpm-workspace.yaml')) || hasWorkspacesField(rootPkgJson);
}

function isRootGradleWorkspace(rootDir) {
  const settings =
    readTextIfExists(path.join(rootDir, 'settings.gradle.kts')) ??
    readTextIfExists(path.join(rootDir, 'settings.gradle'));
  if (!settings) return false;
  const withoutBlockComments = settings.replace(/\/\*[\s\S]*?\*\//g, '');
  return /^[ \t]*include(?:Flat)?\b/m.test(withoutBlockComments);
}

function hasJsSourceDir(dir) {
  const jsFileRe = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;

  function containsJsFile(currentDir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isFile() && jsFileRe.test(entry.name)) return true;
      if (entry.isDirectory() && depth < 2 && !SKIP_SCAN_DIRS.has(entry.name)) {
        if (containsJsFile(path.join(currentDir, entry.name), depth + 1)) return true;
      }
    }
    return false;
  }

  for (const name of ['src', 'app', 'lib']) {
    const p = path.join(dir, name);
    try {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory() && containsJsFile(p, 0)) {
        return true;
      }
    } catch {}
  }
  return false;
}

function scanCCppSourceExtensions(dir, maxDepth = 2) {
  let hasC = false;
  let hasCpp = false;

  function walk(currentDir, depth) {
    if (hasC && hasCpp) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (hasC && hasCpp) return;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (depth < maxDepth && !SKIP_SCAN_DIRS.has(entry.name)) {
          walk(path.join(currentDir, entry.name), depth + 1);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ext === '.cpp' || ext === '.cc' || ext === '.cxx' || ext === '.hpp' || ext === '.hh' || ext === '.hxx') {
          hasCpp = true;
        } else if (ext === '.c') {
          hasC = true;
        }
      }
    }
  }

  walk(dir, 0);
  return { hasC, hasCpp };
}

function detectCmakeLanguages(dir, cmakeRaw, languagesSet) {
  const scanned = scanCCppSourceExtensions(dir);
  const noComments = (cmakeRaw || '').replace(/#[^\n]*/g, '');
  const hasCppText =
    /\b(?:CXX|CMAKE_CXX_\w+|CXX_STANDARD)\b/.test(noComments) ||
    /[A-Za-z0-9_./-]+\.(?:cpp|cc|cxx|hpp|hh|hxx)(?=[\s)"';]|$)/i.test(noComments);
  const hasCText =
    /\bproject\s*\(\s*[^\s)]+\s+[^)]*\bC\b/.test(noComments) ||
    /\benable_language\s*\([^)]*\bC\b/.test(noComments) ||
    /\bCMAKE_C_(?:STANDARD|COMPILER|FLAGS)\b/.test(noComments) ||
    /[A-Za-z0-9_./-]+\.c(?=[\s)"';]|$)/.test(noComments);

  const detectedCpp = scanned.hasCpp || hasCppText;
  const detectedC = scanned.hasC || hasCText;
  if (detectedCpp) languagesSet.add('cpp');
  if (detectedC) languagesSet.add('c');
  if (!detectedCpp && !detectedC) languagesSet.add('cpp');
}

function detectMakeLanguages(dir, makefileRaw, languagesSet) {
  const scanned = scanCCppSourceExtensions(dir);
  const noComments = (makefileRaw || '').replace(/#[^\n]*/g, '');
  const hasCppText =
    /(?:^|[^\w+])(?:g\+\+|clang\+\+|c\+\+|CXX|CXXFLAGS)\b/.test(noComments) ||
    /[A-Za-z0-9_./-]+\.(?:cpp|cc|cxx|hpp|hh|hxx)(?=[\s:;)"']|$)/i.test(noComments);
  const hasCText =
    /(?:^|[^\w+])(?:gcc|clang(?!\+\+)|CC|CFLAGS)\b/.test(noComments) ||
    /[A-Za-z0-9_./-]+\.c(?=[\s:;)"']|$)/.test(noComments);

  if (scanned.hasCpp || hasCppText) languagesSet.add('cpp');
  if (scanned.hasC || hasCText) languagesSet.add('c');
}

function jsSyntaxCheckCmd(relDir) {
  if (relDir && relDir !== '.') {
    const quotedRel = shellSingleQuote(relDir);
    return `sh -c 'rel="$1"; shift; prefix="\${rel}/"; [ "$#" -gt 0 ] || { echo "[Swarm Forge] ERROR: no changedFiles provided" >&2; exit 1; }; for f in "$@"; do p=\${f#./}; case "$p" in *.js|*.mjs|*.cjs) target=""; if [ -f "$p" ]; then target="$p"; else stripped=\${p#"$prefix"}; if [ "$stripped" != "$p" ] && [ -f "$stripped" ]; then target="$stripped"; fi; fi; if [ -z "$target" ]; then echo "[Swarm Forge] ERROR: changed JS file not found: $f" >&2; exit 1; fi; node --check "$target" || exit 1 ;; esac; done' _ ${quotedRel} {{changedFiles}}`;
  }
  return `sh -c '[ "$#" -gt 0 ] || { echo "[Swarm Forge] ERROR: no changedFiles provided" >&2; exit 1; }; for f in "$@"; do p=\${f#./}; case "$p" in *.js|*.mjs|*.cjs) if [ ! -f "$p" ]; then echo "[Swarm Forge] ERROR: changed JS file not found: $f" >&2; exit 1; fi; node --check "$p" || exit 1 ;; esac; done' _ {{changedFiles}}`;
}

function mvnRunWithExecutedCheck(mvnCmd, mvnArgs) {
  return `(LOG="$(mktemp)" || exit 1; trap 'rm -f "$LOG"' EXIT; ${mvnCmd} -B ${mvnArgs} >"$LOG" 2>&1; RC=$?; cat "$LOG"; [ "$RC" -eq 0 ] || exit "$RC"; awk '/Tests run:[ \\t]*[0-9]+,[ \\t]*Failures:[ \\t]*[0-9]+,[ \\t]*Errors:[ \\t]*[0-9]+/{t=0;s=0;if(match($0,/Tests run:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Tests run:[ \\t]*/,"",v);t=v+0}if(match($0,/Skipped:[ \\t]*[0-9]+/)){v=substr($0,RSTART,RLENGTH);sub(/^Skipped:[ \\t]*/,"",v);s=v+0}if(t>s)executed+=(t-s)} END{exit (executed>0?0:1)}' "$LOG")`;
}

function goTestWithExecutedCheck(timeoutSec, targetArgs) {
  return `sh -c 'OUT=$(go test -v -count=1 -timeout ${timeoutSec}s "$@" 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "^--- PASS:"' _ ${targetArgs}`;
}

function cargoTestWithPortableTimeout(timeoutSec, mode) {
  const runCmd = `if command -v timeout >/dev/null 2>&1; then timeout ${timeoutSec}s cargo test "$@"; elif command -v gtimeout >/dev/null 2>&1; then gtimeout ${timeoutSec}s cargo test "$@"; else cargo test "$@"; fi`;
  if (mode === 'single') {
    return `sh -c 'OUT=$(${runCmd} 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;"' _ {{testTarget}}`;
  }
  return `sh -c 'run_one() { if command -v timeout >/dev/null 2>&1; then timeout ${timeoutSec}s cargo test "$@"; elif command -v gtimeout >/dev/null 2>&1; then gtimeout ${timeoutSec}s cargo test "$@"; else cargo test "$@"; fi; }; if [ "$#" -eq 0 ]; then OUT=$(run_one 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit "$RC"; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;"; else for t in "$@"; do OUT=$(run_one "$t" 2>&1); RC=$?; printf "%s\\n" "$OUT"; [ "$RC" -eq 0 ] || exit 1; printf "%s\\n" "$OUT" | grep -qE "test result: ok\\. [1-9][0-9]* passed;" || exit 1; done; fi' _ {{affectedTests}}`;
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
    const mvnCmd = resolveWrapperCmd(dir, rootDir, 'mvnw', 'mvn');
    const pomNoComments = pomRaw.replace(/<!--[\s\S]*?-->/g, '');
    const isMultiModule = /<modules>[\s\S]*?<module>/i.test(pomNoComments);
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
    recordSubproject(
      state,
      relDir,
      buildTool,
      verify,
      ['**/*.java', '**/pom.xml', 'pom.xml', 'mvnw'],
      { ecosystem: 'maven', isWorkspaceAggregator: relDir === '.' && isMultiModule }
    );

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
    const gradleCmd = resolveWrapperCmd(dir, rootDir, 'gradlew', 'gradle');
    recordSubproject(
      state,
      relDir,
      'gradle',
      {
        configured: true,
        authorFastCmd: `${gradleCmd} test --tests {{testTarget}}`,
        authorTimeoutSec: 30,
        reviewerBuildCmd: `${gradleCmd} testClasses`,
        reviewerTestCmd: `${gradleCmd} test --tests {{affectedTests}}`,
        reviewerTimeoutSec: 90
      },
      ['**/*.java', '**/*.kt', '**/*.kts', '**/build.gradle', '**/build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradlew'],
      { ecosystem: 'gradle', isWorkspaceAggregator: relDir === '.' && isRootGradleWorkspace(rootDir) }
    );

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
    recordSubproject(
      state,
      relDir,
      'go',
      {
        configured: true,
        authorFastCmd: goTestWithExecutedCheck(30, './{{package}}/...'),
        authorTimeoutSec: 30,
        reviewerBuildCmd: 'go vet ./...',
        reviewerTestCmd: goTestWithExecutedCheck(90, '{{affectedPackages}}'),
        reviewerTimeoutSec: 90
      },
      ['**/*.go', 'go.mod', 'go.sum', 'go.work', 'go.work.sum'],
      { ecosystem: 'go' }
    );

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
    const pyTool = detectPythonTool(dir, rootDir);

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

    recordSubproject(
      state,
      relDir,
      pyTool,
      {
        configured: true,
        authorFastCmd: `${runner} {{testTarget}} -q`,
        authorTimeoutSec: 30,
        reviewerBuildCmd: `${pyBin} -m compileall -q -x '(^|/)(\\.git|\\.venv|venv|__pycache__|node_modules|build|dist)(/|$)' .`,
        reviewerTestCmd: `${runner} {{affectedTests}} -q`,
        reviewerTimeoutSec: 90
      },
      ['**/*.py', 'pyproject.toml', 'requirements*.txt', 'uv.lock', 'poetry.lock'],
      { ecosystem: 'python' }
    );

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
    const isRustWorkspace = /^[ \t]*\[workspace\][ \t]*(?:#.*)?$/m.test(cargoRaw);
    recordSubproject(
      state,
      relDir,
      'cargo',
      {
        configured: true,
        authorFastCmd: cargoTestWithPortableTimeout(30, 'single'),
        authorTimeoutSec: 30,
        reviewerBuildCmd: 'cargo check --tests',
        reviewerTestCmd: cargoTestWithPortableTimeout(90, 'multi'),
        reviewerTimeoutSec: 90
      },
      ['**/*.rs', '**/Cargo.toml', 'Cargo.toml', 'Cargo.lock'],
      { ecosystem: 'rust', isWorkspaceAggregator: relDir === '.' && isRustWorkspace }
    );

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
    const runtimeDeps = Object.keys(pkgJson?.dependencies || {});
    const deps = {
      ...(pkgJson?.dependencies || {}),
      ...(pkgJson?.devDependencies || {})
    };
    const depNames = Object.keys(deps);
    const hasTs = hasTsConfig || depNames.includes('typescript');

    if (depNames.includes('next')) state.frameworks.add('nextjs');
    if (depNames.includes('react')) state.frameworks.add('react');
    if (depNames.includes('vue')) state.frameworks.add('vue');
    if (depNames.includes('hono')) state.frameworks.add('hono');
    if (depNames.includes('drizzle-orm')) state.frameworks.add('drizzle');
    if (depNames.includes('vitest')) state.frameworks.add('vitest');
    if (depNames.includes('jest')) state.frameworks.add('jest');
    detectInfraFromText(depNames.join(' '), state.infra);

    const pm = detectJsPackageManager(dir, rootDir, pkgJson);

    const scripts = pkgJson?.scripts || {};
    const hasTypecheckScript = typeof scripts.typecheck === 'string' && scripts.typecheck.trim().length > 0;
    const hasBuildScript = typeof scripts.build === 'string' && scripts.build.trim().length > 0;
    const buildCmd = hasTypecheckScript
      ? `${pm} run typecheck`
      : hasTs
        ? 'npx tsc --noEmit'
        : hasBuildScript
          ? `${pm} run build`
          : jsSyntaxCheckCmd(relDir);

    const hasPkgTestScript =
      typeof scripts.test === 'string' &&
      scripts.test.trim().length > 0 &&
      !/no test specified/i.test(scripts.test);

    const isRootAggregator = relDir === '.' && isRootJsWorkspace(rootDir, pkgJson);
    const hasBusinessDeps =
      depNames.some((d) => JS_APP_OR_TEST_DEPS.has(d)) ||
      runtimeDeps.some((d) => !JS_TOOLING_ONLY_DEPS.has(d));
    const isPureToolingRoot =
      relDir === '.' &&
      !hasTsConfig &&
      !hasPkgTestScript &&
      !hasBuildScript &&
      !hasTypecheckScript &&
      !hasBusinessDeps &&
      !hasJsSourceDir(dir);

    const jsLang = hasTs ? 'typescript' : 'javascript';
    const deferLanguage = isPureToolingRoot || isRootAggregator;
    if (!deferLanguage) {
      state.languages.add(jsLang);
    }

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

    recordSubproject(
      state,
      relDir,
      pm,
      {
        configured,
        authorFastCmd: fastCmd,
        authorTimeoutSec: 30,
        reviewerBuildCmd: buildCmd,
        reviewerTestCmd: testCmd,
        reviewerTimeoutSec: 90
      },
      ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs', 'package.json', 'tsconfig*.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb'],
      {
        ecosystem: 'js',
        isWorkspaceAggregator: isRootAggregator,
        isPureToolingRoot,
        deferredLanguages: deferLanguage ? [jsLang] : []
      }
    );
  }

  // 6b. CMake (always detect even if co-located with another language manifest in the same directory)
  const cmakeRaw = readTextIfExists(path.join(dir, 'CMakeLists.txt'));
  if (cmakeRaw !== null) {
    detectCmakeLanguages(dir, cmakeRaw, state.languages);
    recordSubproject(
      state,
      relDir,
      'cmake',
      {
        configured: true,
        authorFastCmd: ctestRunWithExecutedCheck('-R {{testTarget}}'),
        authorTimeoutSec: 30,
        reviewerBuildCmd: 'cmake --build build',
        reviewerTestCmd: ctestRunWithExecutedCheck(),
        reviewerTimeoutSec: 90
      },
      ['**/*.c', '**/*.cc', '**/*.cpp', '**/*.cxx', '**/*.h', '**/*.hh', '**/*.hpp', 'CMakeLists.txt', '**/CMakeLists.txt', '**/*.cmake'],
      { ecosystem: 'cmake' }
    );
  }

  // 6c. Make (fallback only when directory had no higher-priority language/build manifest)
  const hasRealManifestInDir = state.subprojects
    .slice(beforeCount)
    .some((entry) => !entry._meta?.isPureToolingRoot);
  const makefileRaw = !hasRealManifestInDir ? readTextIfExists(path.join(dir, 'Makefile')) : null;
  if (makefileRaw !== null) {
    detectMakeLanguages(dir, makefileRaw, state.languages);
    const hasBuildTarget = /^[ \t]*build[ \t]*:(?!=)/m.test(makefileRaw);
    const hasTestTarget = /^[ \t]*test[ \t]*:(?!=)/m.test(makefileRaw);
    const hasCheckTarget = /^[ \t]*check[ \t]*:(?!=)/m.test(makefileRaw);
    const testTargetName = hasTestTarget ? 'test' : hasCheckTarget ? 'check' : '';
    const configured = Boolean(hasBuildTarget && testTargetName);

    recordSubproject(
      state,
      relDir,
      'make',
      {
        configured,
        authorFastCmd: testTargetName
          ? `make ${testTargetName} TARGET={{testTarget}}`
          : 'echo "[Swarm Forge] ERROR: verify.authorFastCmd has no Makefile test/check target configured in .agents/forge.json" >&2; exit 2',
        authorTimeoutSec: 30,
        reviewerBuildCmd: hasBuildTarget
          ? 'make build'
          : 'echo "[Swarm Forge] ERROR: verify.reviewerBuildCmd has no Makefile build target configured in .agents/forge.json" >&2; exit 2',
        reviewerTestCmd: testTargetName
          ? `make ${testTargetName}`
          : 'echo "[Swarm Forge] ERROR: verify.reviewerTestCmd has no Makefile test/check target configured in .agents/forge.json" >&2; exit 2',
        reviewerTimeoutSec: 90
      },
      ['**/*.c', '**/*.cc', '**/*.cpp', '**/*.cxx', '**/*.h', '**/*.hh', '**/*.hpp', 'Makefile', '**/Makefile', '*.mk', '**/*.mk'],
      { ecosystem: 'make' }
    );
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

function finalizeSubprojects(state) {
  // 1. Prune root workspace aggregators when at least one non-root subproject of the same ecosystem exists
  const afterAggregators = state.subprojects.filter((entry) => {
    if (entry.path === '.' && entry._meta?.isWorkspaceAggregator) {
      const hasSubInSameEcosystem = state.subprojects.some(
        (other) => other.path !== '.' && other._meta?.ecosystem === entry._meta.ecosystem
      );
      if (hasSubInSameEcosystem) return false;
    }
    return true;
  });

  // 2. Prune pure-tooling root package.json when other real subprojects exist
  const hasRealSubproject = afterAggregators.some((entry) => !entry._meta?.isPureToolingRoot);
  const kept = hasRealSubproject
    ? afterAggregators.filter((entry) => !entry._meta?.isPureToolingRoot)
    : afterAggregators;

  for (const entry of kept) {
    for (const lang of entry._meta?.deferredLanguages || []) {
      state.languages.add(lang);
    }
  }

  state.subprojects = kept.map(({ _meta, ...sub }) => sub);
  if (state.subprojects.length > 0) {
    state.primaryTool = state.subprojects[0].buildTool;
    state.verify = state.subprojects[0].verify;
  }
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
  subprojects: []
};

for (const dir of candidateRoots) {
  analyzeDirectory(dir, targetRoot, state);
}
finalizeSubprojects(state);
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
    strategy: 'tiered-codex',
    defaultReviewerModel: 'gemini-4-carbon-high',
    highRiskReviewerModel: 'claude-sonnet-5-5-high',
    quotaFallbackModel: 'gemini-4-neon-xhigh',
    preVerifyWithFlash: true,
    claudeMaxRounds: 1,
    codexModel: 'gpt-6.3-astra',
    codexReasoningEffort: 'medium',
    codexServiceTier: 'default',
    codexMaxRounds: 1,
    codexTimeoutSec: 300
  },
  reviewGuardrails: []
};

const agentsDir = path.join(targetRoot, '.agents');
const wikiDir = path.join(agentsDir, 'wiki');
const forgeJsonPath = path.join(agentsDir, 'forge.json');
fs.mkdirSync(wikiDir, { recursive: true });

let forgeJsonCreated = false;
let forgeJsonUpdated = false;
let forgeJsonReset = false;
let preservedUserConfig = false;
let effectiveProfile = forgeProfile;

if (!fs.existsSync(forgeJsonPath)) {
  fs.writeFileSync(forgeJsonPath, JSON.stringify(forgeProfile, null, 2) + '\n', 'utf8');
  forgeJsonCreated = true;
} else if (reset) {
  fs.writeFileSync(forgeJsonPath, JSON.stringify(forgeProfile, null, 2) + '\n', 'utf8');
  forgeJsonUpdated = true;
  forgeJsonReset = true;
} else if (force) {
  const existingRaw = readTextIfExists(forgeJsonPath);
  let existing = null;
  try {
    existing = existingRaw ? JSON.parse(existingRaw) : null;
  } catch (err) {
    console.error(`[init_forge_profile] Existing .agents/forge.json is invalid JSON (${err.message}); fix it or rerun with --reset.`);
    process.exit(1);
  }
  if (!isPlainObject(existing)) {
    console.error('[init_forge_profile] Existing .agents/forge.json must be a JSON object; fix it or rerun with --reset.');
    process.exit(1);
  }
  const mergedProfile = {
    ...forgeProfile,
    review: isPlainObject(existing.review)
      ? { ...forgeProfile.review, ...existing.review }
      : forgeProfile.review,
    reviewGuardrails: Array.isArray(existing.reviewGuardrails)
      ? existing.reviewGuardrails
      : forgeProfile.reviewGuardrails
  };
  preservedUserConfig = true;
  effectiveProfile = mergedProfile;
  fs.writeFileSync(forgeJsonPath, JSON.stringify(mergedProfile, null, 2) + '\n', 'utf8');
  forgeJsonUpdated = true;
} else {
  const existing = readJsonIfExists(forgeJsonPath);
  if (isPlainObject(existing) && isPlainObject(existing.review)) {
    effectiveProfile = {
      ...forgeProfile,
      review: { ...forgeProfile.review, ...existing.review }
    };
  }
}

// Always preserve existing semantic Wiki files via unified helper (never overwrite even with --force / --reset)
const stackSummary = [
  forgeProfile.languages.join(', ') || 'TBD',
  forgeProfile.frameworks.join(', '),
  forgeProfile.infra.join(', ')
]
  .filter(Boolean)
  .join(' / ');

const createdWikiFiles = ensureWikiSkeleton({
  wikiDir,
  stackSummary,
  buildTool: forgeProfile.buildTool
});

console.log(
  JSON.stringify({
    ok: true,
    forgeJsonCreated,
    forgeJsonUpdated,
    forgeJsonReset,
    preservedUserConfig,
    detected: {
      projectKind: forgeProfile.projectKind,
      languages: forgeProfile.languages,
      frameworks: forgeProfile.frameworks,
      infra: forgeProfile.infra,
      buildTool: forgeProfile.buildTool,
      verifyConfigured: forgeProfile.verify.configured,
      subprojectsCount: state.subprojects.length,
      reviewStrategy: effectiveProfile.review.strategy
    },
    wikiDir: path.relative(targetRoot, wikiDir),
    createdWikiFiles
  })
);
