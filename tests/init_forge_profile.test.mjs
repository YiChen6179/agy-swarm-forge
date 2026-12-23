import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const INIT_SCRIPT = path.join(REPO_ROOT, 'skills', 'repo-wiki', 'scripts', 'init_forge_profile.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runInit(targetDir, extraArgs = []) {
  return spawnSync(process.execPath, [INIT_SCRIPT, targetDir, ...extraArgs], {
    encoding: 'utf8'
  });
}

test('detects polyglot monorepo subprojects and scaffolds language-agnostic wiki without TS legacy fields', () => {
  const dir = makeTempDir('swarm-forge-init-poly-');
  try {
    fs.mkdirSync(path.join(dir, 'backend'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'backend', 'pom.xml'),
      '<project><dependencies><dependency><artifactId>spring-boot-starter</artifactId></dependency></dependencies></project>'
    );

    fs.mkdirSync(path.join(dir, 'services', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'services', 'auth', 'go.mod'), 'module example.com/auth\nrequire github.com/gin-gonic/gin v1.10.0\n');

    fs.mkdirSync(path.join(dir, 'packages', 'worker'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages', 'worker', 'pyproject.toml'), '[project]\ndependencies = ["fastapi", "psycopg"]\n');

    fs.mkdirSync(path.join(dir, 'apps', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'apps', 'engine', 'Cargo.toml'), '[package]\nname = "engine"\n[dependencies]\ntokio = "1"\n');

    const res = runInit(dir);
    assert.equal(res.status, 0, res.stderr);
    const summary = JSON.parse(res.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.forgeJsonCreated, true);
    assert.equal(summary.detected.subprojectsCount, 4);
    assert.equal('tsAstGraph' in summary.detected, false);

    const forge = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'forge.json'), 'utf8'));
    assert.equal('optionalScanners' in forge, false);
    assert.deepEqual(forge.languages.sort(), ['go', 'java', 'python', 'rust']);
    assert.equal(forge.review.strategy, 'tiered-codex');
    assert.equal(forge.review.defaultReviewerModel, 'gemini-4-carbon-high');
    assert.equal(forge.review.quotaFallbackModel, 'gemini-4-neon-xhigh');
    assert.equal(forge.review.codexModel, 'gpt-6.3-astra');
    assert.equal(forge.review.codexReasoningEffort, 'medium');

    const goSub = forge.verify.subprojects.find((s) => s.buildTool === 'go');
    assert.ok(goSub, 'go subproject detected');
    assert.match(goSub.verify.authorFastCmd, /\^--- PASS:/);
    assert.match(goSub.verify.reviewerTestCmd, /\^--- PASS:/);

    const pySub = forge.verify.subprojects.find((s) => s.path === 'packages/worker');
    assert.ok(pySub, 'python subproject detected');
    assert.match(pySub.verify.reviewerBuildCmd, /compileall -q -x .*\\\.venv/);

    const rustSub = forge.verify.subprojects.find((s) => s.buildTool === 'cargo');
    assert.ok(rustSub, 'rust subproject detected');
    assert.match(rustSub.verify.authorFastCmd, /command -v timeout/);
    assert.match(rustSub.verify.reviewerTestCmd, /command -v gtimeout/);

    const indexMd = fs.readFileSync(path.join(dir, '.agents', 'wiki', 'INDEX.md'), 'utf8');
    assert.equal(indexMd.includes('_generated'), false);
    assert.equal(fs.existsSync(path.join(dir, '.agents', 'wiki', 'domains')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--force safely preserves custom review config and reviewGuardrails while --reset overwrites defaults', () => {
  const dir = makeTempDir('swarm-forge-init-merge-');
  try {
    fs.writeFileSync(path.join(dir, 'go.mod'), 'module example.com/svc\n');
    let res = runInit(dir);
    assert.equal(res.status, 0, res.stderr);

    const forgePath = path.join(dir, '.agents', 'forge.json');
    const patternsPath = path.join(dir, '.agents', 'wiki', 'SYSTEM_PATTERNS.md');
    const forge = JSON.parse(fs.readFileSync(forgePath, 'utf8'));
    forge.review.strategy = 'codex-cli';
    forge.review.codexReasoningEffort = 'high';
    forge.reviewGuardrails = ['NO_UNBOUNDED_GOROUTINES'];
    forge.optionalScanners = { tsAstGraph: true };
    fs.writeFileSync(forgePath, JSON.stringify(forge, null, 2));
    fs.writeFileSync(patternsPath, '# Custom Patterns\nKeep me intact.\n');

    // Add redis signal in docker-compose and rerun with --force
    fs.writeFileSync(path.join(dir, 'compose.yml'), 'services:\n  cache:\n    image: redis:7\n');
    res = runInit(dir, ['--force']);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.forgeJsonUpdated, true);
    assert.equal(out.preservedUserConfig, true);
    assert.equal(out.detected.reviewStrategy, 'codex-cli');

    // Conflicting --force --reset must fail cleanly
    const conflict = runInit(dir, ['--force', '--reset']);
    assert.notEqual(conflict.status, 0);
    assert.match(conflict.stderr, /Cannot combine --force and --reset/);

    const merged = JSON.parse(fs.readFileSync(forgePath, 'utf8'));
    assert.deepEqual(merged.infra, ['redis']);
    assert.equal(merged.review.strategy, 'codex-cli');
    assert.equal(merged.review.codexReasoningEffort, 'high');
    assert.deepEqual(merged.reviewGuardrails, ['NO_UNBOUNDED_GOROUTINES']);
    assert.equal('optionalScanners' in merged, false);
    assert.match(fs.readFileSync(patternsPath, 'utf8'), /Keep me intact/);

    // Invalid JSON must fail safely under --force instead of silently wiping user config
    fs.writeFileSync(forgePath, '{ broken json');
    res = runInit(dir, ['--force']);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /--reset/);

    // --reset recovers forge.json cleanly while still preserving wiki
    res = runInit(dir, ['--reset']);
    assert.equal(res.status, 0, res.stderr);
    const resetOut = JSON.parse(res.stdout);
    assert.equal(resetOut.forgeJsonReset, true);
    const resetForge = JSON.parse(fs.readFileSync(forgePath, 'utf8'));
    assert.equal(resetForge.review.strategy, 'tiered-codex');
    assert.equal(resetForge.review.codexReasoningEffort, 'medium');
    assert.deepEqual(resetForge.reviewGuardrails, []);
    assert.match(fs.readFileSync(patternsPath, 'utf8'), /Keep me intact/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generated Go and Rust verify commands reject zero/skipped tests and work without GNU timeout', () => {
  const dir = makeTempDir('swarm-forge-verify-cmds-');
  const binDir = path.join(dir, 'mock-bin');
  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'go.mod'), 'module example.com/test\n');
    fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "demo"\n');

    const initRes = runInit(dir);
    assert.equal(initRes.status, 0, initRes.stderr);
    const forge = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'forge.json'), 'utf8'));
    const goCmd = forge.verify.subprojects.find((s) => s.buildTool === 'go').verify.authorFastCmd
      .replace('./{{package}}/...', './pkg/...');
    const rustCmd = forge.verify.subprojects.find((s) => s.buildTool === 'cargo').verify.authorFastCmd
      .replace('{{testTarget}}', 'my_test');

    // Mock go binary driven by MOCK_GO_MODE
    const mockGo = path.join(binDir, 'go');
    fs.writeFileSync(
      mockGo,
      '#!/bin/sh\ncase "$MOCK_GO_MODE" in\n  empty) echo "?   example.com/pkg [no test files]" ;;\n  skip) echo "=== RUN   TestSkip"; echo "--- SKIP: TestSkip (0.00s)"; echo "PASS"; echo "ok  example.com/pkg 0.002s" ;;\n  pass) echo "=== RUN   TestOk"; echo "--- PASS: TestOk (0.00s)"; echo "PASS"; echo "ok  example.com/pkg 0.002s" ;;\nesac\nexit 0\n',
      { mode: 0o755 }
    );

    const mockCargo = path.join(binDir, 'cargo');
    fs.writeFileSync(
      mockCargo,
      '#!/bin/sh\nif [ "$MOCK_CARGO_MODE" = "zero" ]; then\n  echo "test result: ok. 0 passed; 0 failed; 0 ignored"\nelse\n  echo "test result: ok. 2 passed; 0 failed; 0 ignored"\nfi\nexit 0\n',
      { mode: 0o755 }
    );

    const goEnv = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };
    assert.notEqual(spawnSync('sh', ['-c', goCmd], { env: { ...goEnv, MOCK_GO_MODE: 'empty' }, encoding: 'utf8' }).status, 0);
    assert.notEqual(spawnSync('sh', ['-c', goCmd], { env: { ...goEnv, MOCK_GO_MODE: 'skip' }, encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('sh', ['-c', goCmd], { env: { ...goEnv, MOCK_GO_MODE: 'pass' }, encoding: 'utf8' }).status, 0);

    // Run Rust verify command with minimal PATH containing only sh, grep, printf and mock cargo (no GNU timeout)
    const minimalBin = path.join(dir, 'min-bin');
    fs.mkdirSync(minimalBin, { recursive: true });
    for (const tool of ['sh', 'grep']) {
      const resolved = execFileSync('which', [tool], { encoding: 'utf8' }).trim();
      fs.symlinkSync(resolved, path.join(minimalBin, tool));
    }
    fs.symlinkSync(mockCargo, path.join(minimalBin, 'cargo'));

    const rustNoTimeoutEnv = { PATH: minimalBin };
    assert.equal(
      spawnSync(path.join(minimalBin, 'sh'), ['-c', rustCmd], { env: { ...rustNoTimeoutEnv, MOCK_CARGO_MODE: 'pass' }, encoding: 'utf8' }).status,
      0
    );
    assert.notEqual(
      spawnSync(path.join(minimalBin, 'sh'), ['-c', rustCmd], { env: { ...rustNoTimeoutEnv, MOCK_CARGO_MODE: 'zero' }, encoding: 'utf8' }).status,
      0
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('inherits root workspace lockfiles/wrappers, deduplicates root aggregators, and checks JS subproject changedFiles accurately', () => {
  const dir = makeTempDir('swarm-forge-init-ws-');
  try {
    // Root pnpm workspace + uv.lock + gradlew + root settings.gradle
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/*'] }));
    fs.writeFileSync(path.join(dir, 'uv.lock'), 'version = 1\n');
    fs.writeFileSync(path.join(dir, 'gradlew'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'settings.gradle.kts'), 'include(":services:orders")\n');
    fs.writeFileSync(path.join(dir, 'build.gradle.kts'), 'plugins { java }\n');

    fs.mkdirSync(path.join(dir, 'apps', 'web'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'apps', 'web', 'package.json'), JSON.stringify({ name: 'web', scripts: { test: 'node --test' } }));
    fs.writeFileSync(path.join(dir, 'apps', 'web', 'ok.mjs'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(dir, 'apps', 'web', 'broken.mjs'), 'export const x = (\n');

    fs.mkdirSync(path.join(dir, 'packages', 'py-worker'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages', 'py-worker', 'pyproject.toml'), '[project]\nname = "worker"\n');

    fs.mkdirSync(path.join(dir, 'services', 'orders'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'services', 'orders', 'build.gradle.kts'), 'plugins { java }\n');

    const res = runInit(dir);
    assert.equal(res.status, 0, res.stderr);
    const forge = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'forge.json'), 'utf8'));

    // Root JS & Gradle aggregators must not duplicate subprojects
    const rootSubs = forge.verify.subprojects.filter((s) => s.path === '.');
    assert.equal(rootSubs.length, 0, `root aggregators should be pruned: ${JSON.stringify(rootSubs)}`);

    const webSub = forge.verify.subprojects.find((s) => s.path === 'apps/web');
    assert.ok(webSub);
    assert.equal(webSub.buildTool, 'pnpm');
    assert.match(webSub.verify.reviewerTestCmd, /pnpm test/);

    const pySub = forge.verify.subprojects.find((s) => s.path === 'packages/py-worker');
    assert.ok(pySub);
    assert.equal(pySub.buildTool, 'uv');
    assert.match(pySub.verify.reviewerTestCmd, /uv run pytest/);

    const gradleSub = forge.verify.subprojects.find((s) => s.path === 'services/orders');
    assert.ok(gradleSub);
    assert.match(gradleSub.verify.reviewerBuildCmd, /\.\.\/\.\.\/gradlew testClasses/);

    // Verify pure JS subproject reviewerBuildCmd accepts repo-root-relative path and catches syntax error & missing file
    const okCmd = webSub.verify.reviewerBuildCmd.replace('{{changedFiles}}', 'apps/web/ok.mjs');
    assert.equal(spawnSync('sh', ['-c', okCmd], { cwd: dir, encoding: 'utf8' }).status, 0);

    const badCmd = webSub.verify.reviewerBuildCmd.replace('{{changedFiles}}', 'apps/web/broken.mjs');
    assert.notEqual(spawnSync('sh', ['-c', badCmd], { cwd: dir, encoding: 'utf8' }).status, 0);

    const missingCmd = webSub.verify.reviewerBuildCmd.replace('{{changedFiles}}', 'apps/web/nonexistent.mjs');
    assert.notEqual(spawnSync('sh', ['-c', missingCmd], { cwd: dir, encoding: 'utf8' }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ignores pure-tooling root package.json alongside real non-JS repo and accurately profiles C/C++ CMake and Makefile', () => {
  const goToolDir = makeTempDir('swarm-forge-go-tooling-');
  const cmakeDir = makeTempDir('swarm-forge-cmake-');
  const makeUnconfDir = makeTempDir('swarm-forge-make-unconf-');
  const makeConfDir = makeTempDir('swarm-forge-make-conf-');
  try {
    // 1. Go repo with root husky/prettier package.json must stay configured: true
    fs.writeFileSync(path.join(goToolDir, 'go.mod'), 'module example.com/api\n');
    fs.writeFileSync(
      path.join(goToolDir, 'package.json'),
      JSON.stringify({ name: 'tooling', private: true, devDependencies: { husky: '^9.0.0', prettier: '^3.0.0' } })
    );
    let res = runInit(goToolDir);
    assert.equal(res.status, 0, res.stderr);
    let forge = JSON.parse(fs.readFileSync(path.join(goToolDir, '.agents', 'forge.json'), 'utf8'));
    assert.equal(forge.verify.configured, true);
    assert.equal(forge.buildTool, 'go');
    assert.deepEqual(forge.languages, ['go']);

    // 2. C/C++ CMake project fills languages and supports ctest zero-test rejection
    fs.mkdirSync(path.join(cmakeDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(cmakeDir, 'CMakeLists.txt'), 'project(engine CXX C)\n');
    fs.writeFileSync(path.join(cmakeDir, 'src', 'main.cpp'), 'int main() { return 0; }\n');
    res = runInit(cmakeDir);
    assert.equal(res.status, 0, res.stderr);
    forge = JSON.parse(fs.readFileSync(path.join(cmakeDir, '.agents', 'forge.json'), 'utf8'));
    assert.deepEqual(forge.languages.sort(), ['c', 'cpp']);
    assert.equal(forge.verify.configured, true);

    const patternsMd = fs.readFileSync(path.join(cmakeDir, '.agents', 'wiki', 'SYSTEM_PATTERNS.md'), 'utf8');
    assert.equal(patternsMd.includes('TBD'), false);

    // 3. Makefile without build/test targets must be configured: false (no forged commands)
    fs.writeFileSync(path.join(makeUnconfDir, 'Makefile'), 'CC=gcc\nall:\n\t$(CC) main.c\n');
    fs.writeFileSync(path.join(makeUnconfDir, 'main.c'), 'int main(void) { return 0; }\n');
    res = runInit(makeUnconfDir);
    assert.equal(res.status, 0, res.stderr);
    forge = JSON.parse(fs.readFileSync(path.join(makeUnconfDir, '.agents', 'forge.json'), 'utf8'));
    assert.deepEqual(forge.languages, ['c']);
    assert.equal(forge.verify.configured, false);
    assert.match(forge.verify.reviewerTestCmd, /exit 2/);

    // 4. Makefile with build: and check: targets is configured: true
    fs.writeFileSync(path.join(makeConfDir, 'Makefile'), 'CXX=g++\nbuild:\n\t$(CXX) main.cpp\ncheck:\n\t./a.out\n');
    res = runInit(makeConfDir);
    assert.equal(res.status, 0, res.stderr);
    forge = JSON.parse(fs.readFileSync(path.join(makeConfDir, '.agents', 'forge.json'), 'utf8'));
    assert.deepEqual(forge.languages, ['cpp']);
    assert.equal(forge.verify.configured, true);
    assert.equal(forge.verify.reviewerBuildCmd, 'make build');
    assert.equal(forge.verify.reviewerTestCmd, 'make check');
  } finally {
    fs.rmSync(goToolDir, { recursive: true, force: true });
    fs.rmSync(cmakeDir, { recursive: true, force: true });
    fs.rmSync(makeUnconfDir, { recursive: true, force: true });
    fs.rmSync(makeConfDir, { recursive: true, force: true });
  }
});

test('generated Maven and CTest verify commands reject zero or all-skipped test runs', () => {
  const dir = makeTempDir('swarm-forge-mvn-ctest-');
  const binDir = path.join(dir, 'mock-bin');
  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion></project>');
    fs.writeFileSync(path.join(dir, 'CMakeLists.txt'), 'project(demo CXX)\n');

    const initRes = runInit(dir);
    assert.equal(initRes.status, 0, initRes.stderr);
    const forge = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'forge.json'), 'utf8'));
    const mvnCmd = forge.verify.subprojects.find((s) => s.buildTool === 'maven').verify.reviewerTestCmd
      .replace('{{affectedTests}}', 'OrderTest');
    const ctestCmd = forge.verify.subprojects.find((s) => s.buildTool === 'cmake').verify.reviewerTestCmd;

    fs.writeFileSync(
      path.join(binDir, 'mvn'),
      '#!/bin/sh\ncase "$MOCK_MVN_MODE" in\n  zero) echo "Tests run: 0, Failures: 0, Errors: 0, Skipped: 0" ;;\n  skip) echo "Tests run: 2, Failures: 0, Errors: 0, Skipped: 2" ;;\n  pass) echo "Tests run: 3, Failures: 0, Errors: 0, Skipped: 1" ;;\nesac\nexit 0\n',
      { mode: 0o755 }
    );
    fs.writeFileSync(
      path.join(binDir, 'ctest'),
      '#!/bin/sh\nif [ "$MOCK_CTEST_MODE" = "zero" ]; then\n  echo "No tests were found!!!"\nelse\n  echo "1/1 Test #1: core_test ........................   Passed    0.01 sec"\nfi\nexit 0\n',
      { mode: 0o755 }
    );

    const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };
    assert.notEqual(spawnSync('sh', ['-c', mvnCmd], { env: { ...env, MOCK_MVN_MODE: 'zero' }, encoding: 'utf8' }).status, 0);
    assert.notEqual(spawnSync('sh', ['-c', mvnCmd], { env: { ...env, MOCK_MVN_MODE: 'skip' }, encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('sh', ['-c', mvnCmd], { env: { ...env, MOCK_MVN_MODE: 'pass' }, encoding: 'utf8' }).status, 0);

    assert.notEqual(spawnSync('sh', ['-c', ctestCmd], { env: { ...env, MOCK_CTEST_MODE: 'zero' }, encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('sh', ['-c', ctestCmd], { env: { ...env, MOCK_CTEST_MODE: 'pass' }, encoding: 'utf8' }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
