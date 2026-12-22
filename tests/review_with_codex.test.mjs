import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const REVIEW_SCRIPT = path.join(REPO_ROOT, 'skills', 'strict-review', 'scripts', 'review_with_codex.mjs');

function makeGitRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com'
      }
    }).trim();
  git('init', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v0") }\n');
  git('add', 'app.go');
  git('commit', '-m', 'init');
  return { dir, git };
}

function makeMockCodexDir(reportText) {
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-forge-mock-codex-'));
  const reportFile = path.join(binDir, 'canned-report.md');
  fs.writeFileSync(reportFile, reportText, 'utf8');
  const codexBin = path.join(binDir, 'codex');
  fs.writeFileSync(
    codexBin,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const outIdx = args.indexOf('-o');
if (outIdx === -1 || !args[outIdx + 1]) process.exit(2);
fs.readFileSync(0, 'utf8');
fs.copyFileSync(${JSON.stringify(reportFile)}, args[outIdx + 1]);
`,
    { mode: 0o755 }
  );
  return { binDir, reportFile };
}

function runReview(repoDir, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, [REVIEW_SCRIPT, repoDir, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv }
  });
}

test('rejects invalid --round and enforces --snapshot TOCTOU integrity', () => {
  const { dir } = makeGitRepo('swarm-forge-rev-snap-');
  try {
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v1") }\n');

    const badRound = runReview(dir, ['--round=3', '--dry-run']);
    assert.notEqual(badRound.status, 0);
    assert.match(badRound.stderr, /Invalid --round/);

    const snapRes = runReview(dir, ['--print-snapshot']);
    assert.equal(snapRes.status, 0, snapRes.stderr);
    const snap = JSON.parse(snapRes.stdout).snapshotDigest;

    const okRes = runReview(dir, [`--snapshot=${snap}`, '--dry-run']);
    assert.equal(okRes.status, 0, okRes.stderr);

    // Mutate file after snapshot -> must fail
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v2") }\n');
    const staleRes = runReview(dir, [`--snapshot=${snap}`, '--dry-run']);
    assert.notEqual(staleRes.status, 0);
    assert.match(staleRes.stderr, /Snapshot mismatch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('computes deduplicated net diff across committed, staged, and unstaged edits without repeating files', () => {
  const { dir, git } = makeGitRepo('swarm-forge-rev-net-');
  const packetPath = path.join(dir, '.agents', 'tmp-packet.md');
  try {
    const baseSha = git('rev-parse', 'HEAD');

    // Committed v1, staged v2, unstaged v3 on the same file + staged new file edited in working tree
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v1") }\n');
    git('add', 'app.go');
    git('commit', '-m', 'v1');

    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v2") }\n');
    fs.writeFileSync(path.join(dir, 'added.go'), 'package main\n\nfunc helper() string { return "stage" }\n');
    git('add', 'app.go', 'added.go');

    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v3") }\n');
    fs.writeFileSync(path.join(dir, 'added.go'), 'package main\n\nfunc helper() string { return "final" }\n');

    const emitRes = runReview(dir, [`--base=${baseSha}`, `--emit-packet=${packetPath}`]);
    assert.equal(emitRes.status, 0, emitRes.stderr);
    const packetBody = fs.readFileSync(packetPath, 'utf8');

    const appHeaderMatches = packetBody.match(/^diff --git a\/app\.go b\/app\.go$/gm) || [];
    assert.equal(appHeaderMatches.length, 1, 'app.go should appear exactly once in net diff');
    assert.match(packetBody, /println\("v3"\)/);
    assert.equal(packetBody.includes('println("v1")'), false);
    assert.equal(packetBody.includes('println("v2")'), false);
    assert.match(packetBody, /return "final"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deprioritizes multi-language lockfiles and does not block PASS for skipped static assets or >5 untracked files', () => {
  const { dir, git } = makeGitRepo('swarm-forge-rev-assets-');
  const mock = makeMockCodexDir('### Review · Round 1/2 · 94/100 · PASS\n\n- [Blocker] 无\n- [Major] None\n- [Nit] `app.go:3` — 保持简洁\n');
  try {
    // Track go.sum and uv.lock, then inflate them alongside real code + binary PNG asset + 8 untracked source files
    fs.writeFileSync(path.join(dir, 'go.sum'), 'example.com/a v1.0.0 h1:aaa\n');
    fs.writeFileSync(path.join(dir, 'uv.lock'), 'version = 1\n');
    git('add', 'go.sum', 'uv.lock');
    git('commit', '-m', 'add lockfiles');

    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("updated") }\n');
    fs.writeFileSync(path.join(dir, 'go.sum'), 'example.com/a v1.0.0 h1:aaa\n' + 'example.com/dep v1.2.3 h1:xxxx\n'.repeat(300));
    fs.writeFileSync(path.join(dir, 'uv.lock'), 'version = 1\n' + '[[package]]\nname = "pkg"\n'.repeat(300));
    fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    for (let i = 1; i <= 8; i++) {
      fs.writeFileSync(path.join(dir, `extra_${i}.go`), `package main\nfunc f${i}() int { return ${i} }\n`);
    }

    const dryRes = runReview(dir, ['--max-diff-chars=6000', '--dry-run']);
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dry = JSON.parse(dryRes.stdout);
    // app.go fits before lockfiles and static assets/lockfile truncation do not block PASS
    assert.equal(dry.blockAutoPass, false, `unexpected substantiveOmissions: ${JSON.stringify(dry.substantiveOmissions)}`);
    assert.equal(dry.untrackedFilesCount, 9);

    // Running against mock codex with `- [Blocker] 无` and `- [Major] None` must PASS cleanly
    const runRes = runReview(dir, ['--max-diff-chars=6000', '--round=1'], {
      PATH: `${mock.binDir}:${process.env.PATH}`
    });
    assert.equal(runRes.status, 0, runRes.stderr);
    assert.match(runRes.stdout, /94\/100 · PASS/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mock.binDir, { recursive: true, force: true });
  }
});

test('ranks modified source files ahead of large deleted files under tight diff budgets', () => {
  const { dir, git } = makeGitRepo('swarm-forge-rev-del-');
  const packetPath = path.join(dir, '.agents', 'del-packet.md');
  try {
    fs.writeFileSync(path.join(dir, 'aaa_legacy.go'), 'package main\n' + 'var legacyLine = "old"\n'.repeat(400));
    git('add', 'aaa_legacy.go');
    git('commit', '-m', 'add large legacy file');

    fs.rmSync(path.join(dir, 'aaa_legacy.go'));
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("keep-me-visible") }\n');

    const emitRes = runReview(dir, ['--max-diff-chars=5000', `--emit-packet=${packetPath}`]);
    assert.equal(emitRes.status, 0, emitRes.stderr);
    const packetBody = fs.readFileSync(packetPath, 'utf8');
    assert.match(packetBody, /keep-me-visible/, 'modified app.go must appear before truncated deleted aaa_legacy.go');
    assert.match(packetBody, /omitted\/partial files:.*aaa_legacy\.go/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('blocks PASS on real [Blocker], Round 2 CHANGES_REQUESTED, or substantive source truncation', () => {
  const { dir } = makeGitRepo('swarm-forge-rev-gates-');
  const mock = makeMockCodexDir('');
  try {
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("small") }\n');

    // 1. Real [Blocker] with PASS must be rejected
    fs.writeFileSync(
      mock.reportFile,
      '### [Review 裁决 | Round 1/2] 得分：95/100 — PASS\n\n- **[Blocker]** `app.go:3` — 存在空指针风险\n'
    );
    let res = runReview(dir, ['--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Inconsistent PASS verdict/);

    // 2. Round 2 CHANGES_REQUESTED must be rejected (must be ESCALATE)
    fs.writeFileSync(
      mock.reportFile,
      '### [Review 裁决 | Round 2/2] 得分：75/100 — CHANGES_REQUESTED\n\n- **[Major]** `app.go:3` — 未修复边界\n'
    );
    res = runReview(dir, ['--round=2'], { PATH: `${mock.binDir}:${process.env.PATH}` });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /must be ESCALATE/);

    // 3. Substantive source diff truncation must refuse PASS with exit 1 (integrity failure) and keep zero-tool prompt rule
    fs.writeFileSync(
      path.join(dir, 'app.go'),
      'package main\n' + Array.from({ length: 400 }, (_, i) => `func line${i}() int { return ${i} }`).join('\n') + '\n'
    );
    const dryRes = runReview(dir, ['--max-diff-chars=5000', '--dry-run']);
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dry = JSON.parse(dryRes.stdout);
    assert.equal(dry.blockAutoPass, true);
    assert.match(dry.promptPreview, /不要调用任何终端命令或文件读取工具/);

    fs.writeFileSync(mock.reportFile, '### Review · Round 1/2 · 96/100 · PASS\n');
    res = runReview(dir, ['--max-diff-chars=5000', '--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Refusing PASS verdict/);

    // 4. External Codex CLI outage / empty output must exit 2 (fallback-eligible), distinct from integrity exit 1
    fs.writeFileSync(mock.reportFile, '');
    res = runReview(dir, ['--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /empty review output/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mock.binDir, { recursive: true, force: true });
  }
});

test('isolates git diff from diff.mnemonicPrefix, diff.noprefix, and color.diff=always', () => {
  const { dir, git } = makeGitRepo('swarm-forge-rev-gitconfig-');
  const mock = makeMockCodexDir('### Review · Round 1/2 · 95/100 · PASS\n\n- [Nit] `z_app.go:3` — 保持简洁\n');
  const packetPath = path.join(dir, '.agents', 'gitconfig-packet.md');
  try {
    fs.writeFileSync(path.join(dir, 'aaa_logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    fs.writeFileSync(path.join(dir, 'go.sum'), 'example.com/a v1.0.0 h1:aaa\n');
    fs.writeFileSync(path.join(dir, 'z_app.go'), 'package main\n\nfunc tail() { println("v0") }\n');
    git('add', 'aaa_logo.png', 'go.sum', 'z_app.go');
    git('commit', '-m', 'add asset, lockfile, and trailing source file');

    git('config', 'diff.mnemonicPrefix', 'true');
    git('config', 'diff.noprefix', 'true');
    git('config', 'color.diff', 'always');

    fs.writeFileSync(path.join(dir, 'aaa_logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x02, 0x03]));
    fs.writeFileSync(path.join(dir, 'go.sum'), 'example.com/a v1.0.0 h1:aaa\n' + 'example.com/dep v1.2.3 h1:xxxx\n'.repeat(350));
    fs.writeFileSync(path.join(dir, 'z_app.go'), 'package main\n\nfunc tail() { println("gitconfig-safe") }\n');

    const emitRes = runReview(dir, ['--max-diff-chars=6000', `--emit-packet=${packetPath}`]);
    assert.equal(emitRes.status, 0, emitRes.stderr);
    const emitInfo = JSON.parse(emitRes.stdout);
    assert.equal(emitInfo.blockAutoPass, false, `unexpected substantiveOmissions: ${JSON.stringify(emitInfo.substantiveOmissions)}`);
    assert.ok(emitInfo.omittedReasons.some((r) => r.includes('aaa_logo.png')), `expected aaa_logo.png skipped: ${JSON.stringify(emitInfo.omittedReasons)}`);
    assert.ok(emitInfo.omittedReasons.some((r) => r.includes('go.sum')), `expected go.sum truncated: ${JSON.stringify(emitInfo.omittedReasons)}`);

    const packetBody = fs.readFileSync(packetPath, 'utf8');
    assert.equal(packetBody.includes('\x1b['), false, 'packet diff must not contain ANSI color escape codes');
    assert.match(packetBody, /^diff --git a\/z_app\.go b\/z_app\.go$/m);
    assert.match(packetBody, /gitconfig-safe/);
    assert.match(packetBody, /skipped generated \/ binary \/ minified asset diff/);

    const runRes = runReview(dir, ['--max-diff-chars=6000', '--round=1'], {
      PATH: `${mock.binDir}:${process.env.PATH}`
    });
    assert.equal(runRes.status, 0, runRes.stderr);
    assert.match(runRes.stdout, /95\/100 · PASS/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mock.binDir, { recursive: true, force: true });
  }
});

test('recognizes backtick and heading-prefixed [Major]/[Blocker] findings accurately without false positives', () => {
  const { dir } = makeGitRepo('swarm-forge-rev-findings-');
  const mock = makeMockCodexDir('');
  try {
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("v1") }\n');

    const findingVariants = [
      '- `[Major]` `app.go:3` — 缺陷',
      '#### [Major] app.go:3 — 缺陷',
      '- **`[Blocker]`** `app.go:3` — 严重缺陷',
      '#### **`[Major]`** `app.go:3` — 标题加粗反引号缺陷'
    ];

    for (const line of findingVariants) {
      fs.writeFileSync(mock.reportFile, `### Review · Round 1/2 · 92/100 · CHANGES_REQUESTED\n\n${line}\n`);
      const changeRes = runReview(dir, ['--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
      assert.equal(changeRes.status, 0, `expected exit 0 for CHANGES_REQUESTED with "${line}": ${changeRes.stderr}`);

      fs.writeFileSync(mock.reportFile, `### Review · Round 1/2 · 92/100 · PASS\n\n${line}\n`);
      const passRes = runReview(dir, ['--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
      assert.equal(passRes.status, 1, `expected exit 1 for PASS with "${line}"`);
      assert.match(passRes.stderr, /Inconsistent PASS verdict/);
    }

    // Empty placeholders with backticks / headings / bold must still be ignored
    fs.writeFileSync(
      mock.reportFile,
      '### Review · Round 1/2 · 95/100 · PASS\n\n- `[Blocker]` 无\n#### [Major] None\n- **`[Major]`** **`无`**\n'
    );
    const cleanPass = runReview(dir, ['--round=1'], { PATH: `${mock.binDir}:${process.env.PATH}` });
    assert.equal(cleanPass.status, 0, cleanPass.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mock.binDir, { recursive: true, force: true });
  }
});

test('scales spec and untracked file budgets elastically with --max-diff-chars', () => {
  const { dir } = makeGitRepo('swarm-forge-rev-elastic-');
  const mock = makeMockCodexDir('### Review · Round 1/2 · 95/100 · PASS\n');
  const specPath = path.join(dir, '.agents', 'specs', 'feature.md');
  try {
    fs.mkdirSync(path.dirname(specPath), { recursive: true });
    // Default budgets: spec >= 30k, untracked per-file >= 50k (at default 100k max-diff-chars)
    // Spec > 8k chars and untracked source > 15k chars must PASS under default settings
    fs.writeFileSync(specPath, `# Spec\n${'Acceptance criterion line.\n'.repeat(400)}`, 'utf8'); // ~10.8k chars
    fs.writeFileSync(
      path.join(dir, 'new_feature.go'),
      'package main\n' + Array.from({ length: 450 }, (_, i) => `func newFeature${i}() int { return ${i} }`).join('\n') + '\n',
      'utf8'
    ); // ~18k chars

    const defaultDry = runReview(dir, [`--spec=${specPath}`, '--dry-run']);
    assert.equal(defaultDry.status, 0, defaultDry.stderr);
    const defaultInfo = JSON.parse(defaultDry.stdout);
    assert.equal(defaultInfo.blockAutoPass, false, `unexpected omissions: ${JSON.stringify(defaultInfo.substantiveOmissions)}`);

    const defaultPass = runReview(dir, [`--spec=${specPath}`, '--round=1'], {
      PATH: `${mock.binDir}:${process.env.PATH}`
    });
    assert.equal(defaultPass.status, 0, defaultPass.stderr);

    // Push both spec (> 30k) and untracked source (> 50k) past default budgets -> blocks PASS at default 100k
    fs.writeFileSync(specPath, `# Large Spec\n${'Detailed acceptance requirement line.\n'.repeat(1000)}`, 'utf8'); // ~38k chars
    fs.writeFileSync(
      path.join(dir, 'new_feature.go'),
      'package main\n' + Array.from({ length: 1400 }, (_, i) => `func largeFeatureFunc${i}() int { return ${i} }`).join('\n') + '\n',
      'utf8'
    ); // ~66k chars

    const blockedRes = runReview(dir, [`--spec=${specPath}`, '--round=1'], {
      PATH: `${mock.binDir}:${process.env.PATH}`
    });
    assert.equal(blockedRes.status, 1);
    assert.match(blockedRes.stderr, /Refusing PASS verdict/);
    assert.match(blockedRes.stderr, /spec truncated/);
    assert.match(blockedRes.stderr, /new_feature\.go truncated/);

    // Raising --max-diff-chars scales both budgets (spec=60k, per-file=100k, total=160k) and unlocks PASS
    const unlockedDry = runReview(dir, [`--spec=${specPath}`, '--max-diff-chars=200000', '--dry-run']);
    assert.equal(unlockedDry.status, 0, unlockedDry.stderr);
    const unlockedInfo = JSON.parse(unlockedDry.stdout);
    assert.equal(unlockedInfo.blockAutoPass, false, `unexpected omissions: ${JSON.stringify(unlockedInfo.substantiveOmissions)}`);

    const unlockedPass = runReview(dir, [`--spec=${specPath}`, '--max-diff-chars=200000', '--round=1'], {
      PATH: `${mock.binDir}:${process.env.PATH}`
    });
    assert.equal(unlockedPass.status, 0, unlockedPass.stderr);
    assert.match(unlockedPass.stdout, /95\/100 · PASS/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mock.binDir, { recursive: true, force: true });
  }
});

test('handles --emit-packet/--packet consumption, symlinked repoRoot alias, tamper/empty rejection, and post-review drift', () => {
  const { dir } = makeGitRepo('swarm-forge-rev-packet-');
  const aliasParent = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-forge-rev-alias-'));
  const repoAlias = path.join(aliasParent, 'repo-link');
  fs.symlinkSync(dir, repoAlias);

  const passMock = makeMockCodexDir('### Review · Round 1/2 · 94/100 · PASS\n');
  const mutatingBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-forge-mut-codex-'));
  const mutatingCodex = path.join(mutatingBinDir, 'codex');
  fs.writeFileSync(
    mutatingCodex,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const outIdx = args.indexOf('-o');
if (outIdx === -1 || !args[outIdx + 1]) process.exit(2);
fs.readFileSync(0, 'utf8');
fs.appendFileSync(path.join(process.cwd(), 'app.go'), '// mutated during review\\n');
fs.writeFileSync(args[outIdx + 1], '### Review · Round 1/2 · 95/100 · PASS\\n', 'utf8');
`,
    { mode: 0o755 }
  );

  const packetInRepo = path.join(dir, '.agents', 'review-packet.md');
  const emptyPacketPath = path.join(aliasParent, 'empty-packet.md');
  try {
    // 1. Empty diff --packet inside a clean Git repo must be rejected with exit 1 (but allowed in --dry-run)
    const cleanSnapRes = runReview(dir, ['--print-snapshot']);
    assert.equal(cleanSnapRes.status, 0, cleanSnapRes.stderr);
    const cleanSnap = JSON.parse(cleanSnapRes.stdout).snapshot;
    const emptyCanonicalPacket = [
      `<!-- FORGE_SNAPSHOT: ${JSON.stringify(cleanSnap)} -->`,
      '<!-- FORGE_OMITTED: {"omittedReasons":[],"substantiveOmissions":[]} -->',
      '',
      '## 变更范围（Git Status & Diff Stat）',
      '```text',
      '(clean)',
      '',
      '```',
      '',
      '## 代码 Diff（含作用域标注）',
      '_无已追踪文件 Diff（仅检查下方新增未追踪文件）。_'
    ].join('\n');
    fs.writeFileSync(emptyPacketPath, `${emptyCanonicalPacket}\n`, 'utf8');

    const emptyDry = runReview(dir, [`--packet=${emptyPacketPath}`, '--dry-run']);
    assert.equal(emptyDry.status, 0, emptyDry.stderr);
    assert.equal(JSON.parse(emptyDry.stdout).emptyDiff, true);

    const emptyRun = runReview(dir, [`--packet=${emptyPacketPath}`, '--round=1'], {
      PATH: `${passMock.binDir}:${process.env.PATH}`
    });
    assert.equal(emptyRun.status, 1);
    assert.match(emptyRun.stderr, /No diff or untracked changes found/);

    // 2. Normal --emit-packet + --packet consumption across symlinked repoRoot alias and real packet path (both directions)
    fs.writeFileSync(path.join(dir, 'app.go'), 'package main\n\nfunc main() { println("packet-ok") }\n');
    const emitRes = runReview(repoAlias, [`--emit-packet=${packetInRepo}`]);
    assert.equal(emitRes.status, 0, emitRes.stderr);

    const consumeRes = runReview(repoAlias, [`--packet=${packetInRepo}`, '--round=1'], {
      PATH: `${passMock.binDir}:${process.env.PATH}`
    });
    assert.equal(consumeRes.status, 0, consumeRes.stderr);
    assert.match(consumeRes.stdout, /94\/100 · PASS/);

    const packetViaAlias = path.join(repoAlias, '.agents', 'review-packet.md');
    const reverseConsumeRes = runReview(dir, [`--packet=${packetViaAlias}`, '--round=1'], {
      PATH: `${passMock.binDir}:${process.env.PATH}`
    });
    assert.equal(reverseConsumeRes.status, 0, reverseConsumeRes.stderr);
    assert.match(reverseConsumeRes.stdout, /94\/100 · PASS/);

    // Symlinked packet file itself must still be rejected (realpathSync only normalizes parent dirs)
    const symlinkPacketPath = path.join(aliasParent, 'symlink-packet.md');
    fs.symlinkSync(packetInRepo, symlinkPacketPath);
    const symlinkPacketRes = runReview(dir, [`--packet=${symlinkPacketPath}`, '--dry-run']);
    assert.equal(symlinkPacketRes.status, 1);
    assert.match(symlinkPacketRes.stderr, /symlink/);

    // 3. Tampered --packet must be rejected with exit 1
    const origBody = fs.readFileSync(packetInRepo, 'utf8');
    fs.writeFileSync(packetInRepo, origBody.replace('packet-ok', 'tampered-body'), 'utf8');
    const tamperedRes = runReview(dir, [`--packet=${packetInRepo}`, '--round=1'], {
      PATH: `${passMock.binDir}:${process.env.PATH}`
    });
    assert.equal(tamperedRes.status, 1);
    assert.match(tamperedRes.stderr, /Tampered or mismatched --packet/);

    // Restore untampered packet for post-review drift test
    fs.writeFileSync(packetInRepo, origBody, 'utf8');

    // 4. Workspace mutation during mock codex execution must trigger post-review snapshot drift (exit 1)
    const driftRes = runReview(dir, [`--packet=${packetInRepo}`, '--round=1'], {
      PATH: `${mutatingBinDir}:${process.env.PATH}`
    });
    assert.equal(driftRes.status, 1);
    assert.match(driftRes.stderr, /Workspace changed during Codex review/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(aliasParent, { recursive: true, force: true });
    fs.rmSync(passMock.binDir, { recursive: true, force: true });
    fs.rmSync(mutatingBinDir, { recursive: true, force: true });
  }
});
