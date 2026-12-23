#!/usr/bin/env node
/**
 * review_with_codex.mjs
 * Bridges Swarm Forge's strict-review gate to a locally authenticated OpenAI Codex CLI
 * running strictly in read-only sandbox mode (`codex exec -s read-only --ephemeral`).
 *
 * Exit codes:
 *   0 - Valid structured review verdict produced (PASS, CHANGES_REQUESTED, or ESCALATE)
 *   1 - Integrity, configuration, snapshot, truncation-gate, or report validation failure (do NOT fallback)
 *   2 - External Codex CLI unavailable (missing binary, timeout, non-zero CLI exit, or empty output; fallback allowed)
 *
 * Usage:
 *   node review_with_codex.mjs [repoRoot] [--spec=path] [--packet=path | --emit-packet=path]
 *     [--base=ref] [--snapshot=<sha256> | --print-snapshot] [--round=1|2]
 *     [--verify-summary="..."] [--model=id] [--effort=low|medium|high|xhigh]
 *     [--service-tier=default|priority|flex|inherit] [--timeout=300]
 *     [--max-diff-chars=100000] [--dry-run]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const opts = {
    repoRoot: '',
    spec: '',
    packet: '',
    emitPacket: '',
    base: '',
    snapshot: '',
    hasSpec: false,
    hasPacket: false,
    hasEmitPacket: false,
    hasBase: false,
    hasSnapshot: false,
    printSnapshot: false,
    round: '1',
    verifySummary: '',
    model: '',
    effort: '',
    serviceTier: '',
    timeout: '',
    maxDiffChars: '',
    dryRun: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node review_with_codex.mjs [repoRoot] [--spec=path] [--packet=path | --emit-packet=path] ' +
          '[--base=ref] [--snapshot=<sha256> | --print-snapshot] [--round=1|2] [--verify-summary="..."] ' +
          '[--model=id] [--effort=medium] [--service-tier=default|priority|flex|inherit] [--timeout=300] ' +
          '[--max-diff-chars=100000] [--dry-run]'
      );
      process.exit(0);
    }
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    if (arg === '--print-snapshot') {
      opts.printSnapshot = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const takeValue = (flag) => {
      if (eqIdx !== -1) return arg.slice(eqIdx + 1);
      if (i + 1 < argv.length) return argv[++i];
      console.error(`[review_with_codex] Missing value for ${flag}`);
      process.exit(1);
    };

    if (arg === '--spec' || arg.startsWith('--spec=')) {
      opts.hasSpec = true;
      opts.spec = takeValue('--spec');
    } else if (arg === '--packet' || arg.startsWith('--packet=')) {
      opts.hasPacket = true;
      opts.packet = takeValue('--packet');
    } else if (arg === '--emit-packet' || arg.startsWith('--emit-packet=')) {
      opts.hasEmitPacket = true;
      opts.emitPacket = takeValue('--emit-packet');
    } else if (arg === '--base' || arg.startsWith('--base=')) {
      opts.hasBase = true;
      opts.base = takeValue('--base');
    } else if (arg === '--snapshot' || arg.startsWith('--snapshot=')) {
      opts.hasSnapshot = true;
      opts.snapshot = takeValue('--snapshot');
    } else if (arg === '--round' || arg.startsWith('--round=')) opts.round = takeValue('--round');
    else if (arg === '--verify-summary' || arg.startsWith('--verify-summary=')) opts.verifySummary = takeValue('--verify-summary');
    else if (arg === '--model' || arg.startsWith('--model=')) opts.model = takeValue('--model');
    else if (arg === '--effort' || arg.startsWith('--effort=')) opts.effort = takeValue('--effort');
    else if (arg === '--service-tier' || arg.startsWith('--service-tier=')) opts.serviceTier = takeValue('--service-tier');
    else if (arg === '--timeout' || arg.startsWith('--timeout=')) opts.timeout = takeValue('--timeout');
    else if (arg === '--max-diff-chars' || arg.startsWith('--max-diff-chars=')) opts.maxDiffChars = takeValue('--max-diff-chars');
    else if (!arg.startsWith('-') && !opts.repoRoot) opts.repoRoot = arg;
    else {
      console.error(`[review_with_codex] Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  return opts;
}

function compareSemverDesc(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return String(b).localeCompare(String(a));
}

function resolveCodexBinary() {
  const candidates = [];
  if (process.env.PATH) {
    for (const dir of process.env.PATH.split(path.delimiter)) {
      if (dir) candidates.push(path.join(dir, 'codex'));
    }
  }

  const home = process.env.HOME || os.homedir();
  const nvmBase = path.join(home, '.nvm', 'versions', 'node');
  if (fs.existsSync(nvmBase)) {
    try {
      const versions = fs.readdirSync(nvmBase).sort(compareSemverDesc);
      for (const ver of versions) {
        candidates.push(path.join(nvmBase, ver, 'bin', 'codex'));
      }
    } catch {}
  }

  candidates.push(
    path.join(home, '.npm-global', 'bin', 'codex'),
    path.join(home, '.local', 'bin', 'codex'),
    path.join(home, '.bun', 'bin', 'codex'),
    '/usr/local/bin/codex',
    '/opt/homebrew/bin/codex'
  );

  for (const binPath of candidates) {
    try {
      if (fs.existsSync(binPath)) {
        fs.accessSync(binPath, fs.constants.X_OK);
        return binPath;
      }
    } catch {}
  }
  return '';
}

function isInsideRepo(repoRoot, targetPath) {
  const rel = path.relative(repoRoot, targetPath);
  return Boolean(rel) && rel !== '.' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function toRelPosix(repoRoot, absPath) {
  return path.relative(repoRoot, absPath).split(path.sep).join('/');
}

function hasSymlinkComponent(repoRoot, targetPath) {
  const rel = path.relative(repoRoot, targetPath);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return true;
  let cur = repoRoot;
  for (const seg of rel.split(path.sep)) {
    if (!seg || seg === '.') continue;
    cur = path.join(cur, seg);
    const lst = fs.lstatSync(cur);
    if (lst.isSymbolicLink()) return true;
  }
  return false;
}

function readRegularFileSafe(
  filePath,
  maxChars,
  { repoRoot = '', enforceInsideRepo = false, preserveLeadingWhitespace = false } = {}
) {
  const absPath = path.resolve(filePath);
  if (enforceInsideRepo) {
    if (!repoRoot || !isInsideRepo(repoRoot, absPath)) {
      return { exists: true, text: null, truncated: false, skippedReason: 'outside_repo', lineCount: 0 };
    }
  }

  let lst;
  try {
    lst = fs.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, text: null, truncated: false, skippedReason: '', lineCount: 0 };
    }
    return { exists: true, text: null, truncated: false, skippedReason: err?.code || 'lstat_error', lineCount: 0 };
  }

  if (lst.isSymbolicLink()) {
    return { exists: true, text: null, truncated: false, skippedReason: 'symlink', lineCount: 0 };
  }
  if (!lst.isFile()) {
    return { exists: true, text: null, truncated: false, skippedReason: 'non_regular', lineCount: 0 };
  }
  if (enforceInsideRepo) {
    try {
      if (hasSymlinkComponent(repoRoot, absPath)) {
        return { exists: true, text: null, truncated: false, skippedReason: 'symlink_parent', lineCount: 0 };
      }
    } catch (err) {
      return { exists: true, text: null, truncated: false, skippedReason: err?.code || 'lstat_error', lineCount: 0 };
    }
  }

  const noFollowFlag = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  let fd;
  try {
    fd = fs.openSync(absPath, fs.constants.O_RDONLY | noFollowFlag);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) {
      return { exists: true, text: null, truncated: false, skippedReason: 'non_regular', lineCount: 0 };
    }

    const maxBytes = Math.min(fst.size, maxChars * 4 + 4);
    const buf = Buffer.allocUnsafe(maxBytes);
    let offset = 0;
    while (offset < maxBytes) {
      const n = fs.readSync(fd, buf, offset, maxBytes - offset, offset);
      if (n === 0) break;
      offset += n;
    }

    const slice = buf.subarray(0, offset);
    if (slice.includes(0)) {
      return { exists: true, text: null, truncated: false, skippedReason: 'binary', lineCount: 0 };
    }

    const decoded = slice.toString('utf8');
    const wasTruncated = decoded.length > maxChars || fst.size > offset;
    const rawSlice = wasTruncated ? decoded.slice(0, maxChars) : decoded;
    const cleanBody = preserveLeadingWhitespace ? rawSlice.replace(/\s+$/, '') : rawSlice.trim();
    const lineCount = cleanBody.length === 0 ? 0 : cleanBody.split(/\r?\n/).length;
    const finalText = wasTruncated
      ? `${cleanBody}\n\n... [truncated at ${maxChars} chars]`
      : cleanBody;
    return { exists: true, text: finalText, truncated: wasTruncated, skippedReason: '', lineCount };
  } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      return { exists: true, text: null, truncated: false, skippedReason: 'symlink', lineCount: 0 };
    }
    if (err && err.code === 'ENOENT') {
      return { exists: false, text: null, truncated: false, skippedReason: '', lineCount: 0 };
    }
    return { exists: true, text: null, truncated: false, skippedReason: err?.code || 'read_error', lineCount: 0 };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertOptionalString(obj, key, prefix = '') {
  if (obj[key] !== undefined && typeof obj[key] !== 'string') {
    throw new Error(`Invalid .agents/forge.json: "${prefix}${key}" must be a string`);
  }
}

function assertOptionalStringArray(obj, key, prefix = '') {
  if (obj[key] === undefined) return;
  if (!Array.isArray(obj[key]) || obj[key].some((item) => typeof item !== 'string')) {
    throw new Error(`Invalid .agents/forge.json: "${prefix}${key}" must be an array of strings`);
  }
}

function assertOptionalPositiveNumber(obj, key, prefix = '') {
  if (obj[key] === undefined) return;
  if (typeof obj[key] !== 'number' || !Number.isFinite(obj[key]) || obj[key] <= 0) {
    throw new Error(`Invalid .agents/forge.json: "${prefix}${key}" must be a positive number`);
  }
}

function loadAndValidateForgeProfile(repoRoot) {
  const forgePath = path.join(repoRoot, '.agents', 'forge.json');
  const res = readRegularFileSafe(forgePath, 200000, { repoRoot, enforceInsideRepo: true });
  if (!res.exists) return null;
  if (res.skippedReason || res.truncated || res.text === null) {
    throw new Error(`Cannot read .agents/forge.json (${res.skippedReason || 'file too large'})`);
  }

  let parsed;
  try {
    parsed = JSON.parse(res.text);
  } catch (err) {
    throw new Error(`Invalid JSON in .agents/forge.json: ${err.message}`);
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid .agents/forge.json: top-level value must be a JSON object');
  }

  assertOptionalString(parsed, 'projectName');
  assertOptionalString(parsed, 'projectKind');
  assertOptionalStringArray(parsed, 'languages');
  assertOptionalStringArray(parsed, 'frameworks');
  assertOptionalStringArray(parsed, 'infra');
  assertOptionalStringArray(parsed, 'reviewGuardrails');

  if (parsed.review !== undefined) {
    if (!isPlainObject(parsed.review)) {
      throw new Error('Invalid .agents/forge.json: "review" must be an object');
    }
    assertOptionalString(parsed.review, 'codexModel', 'review.');
    assertOptionalString(parsed.review, 'codexReasoningEffort', 'review.');
    assertOptionalString(parsed.review, 'codexServiceTier', 'review.');
    assertOptionalPositiveNumber(parsed.review, 'codexTimeoutSec', 'review.');
    assertOptionalPositiveNumber(parsed.review, 'codexMaxDiffChars', 'review.');
  }

  return parsed;
}

function runGitStrict(repoRoot, args) {
  const res = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (res.error) {
    throw new Error(`git ${args.join(' ')} failed: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const errText = (res.stderr || res.stdout || '').trim();
    throw new Error(`git ${args.join(' ')} exited ${res.status}${errText ? `: ${errText}` : ''}`);
  }
  return res.stdout || '';
}

function runGitDiff(repoRoot, diffArgs) {
  return runGitStrict(repoRoot, [
    '-c', 'core.quotepath=false',
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    ...diffArgs
  ]);
}

function isInsideGitWorkTree(repoRoot) {
  const res = spawnSync('git', ['--no-optional-locks', 'rev-parse', '--is-inside-work-tree'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return res.status === 0 && (res.stdout || '').trim() === 'true';
}

function hasGitHead(repoRoot) {
  const res = spawnSync('git', ['--no-optional-locks', 'rev-parse', '--verify', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return res.status === 0;
}

function sha256Text(text) {
  return createHash('sha256').update(text || '', 'utf8').digest('hex');
}

function computeUntrackedFingerprint(repoRoot, excludeRelSet) {
  const raw = runGitStrict(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard']);
  const files = raw
    .split('\0')
    .filter((f) => f.length > 0 && !excludeRelSet.has(f))
    .sort();

  const h = createHash('sha256');
  const noFollowFlag = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

  for (const rel of files) {
    h.update(rel);
    h.update('\0');
    const abs = path.join(repoRoot, rel);
    try {
      if (!isInsideRepo(repoRoot, abs) || hasSymlinkComponent(repoRoot, abs)) {
        const lst = fs.lstatSync(abs);
        if (lst.isSymbolicLink()) {
          h.update(`symlink:${fs.readlinkSync(abs)}\0`);
        } else {
          h.update('symlink_parent\0');
        }
        continue;
      }
      const fd = fs.openSync(abs, fs.constants.O_RDONLY | noFollowFlag);
      try {
        const fst = fs.fstatSync(fd);
        h.update(`file:${(fst.mode & 0o7777).toString(8)}:${fst.size}:`);
        const chunk = Buffer.allocUnsafe(65536);
        let pos = 0;
        while (true) {
          const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
          if (n === 0) break;
          h.update(chunk.subarray(0, n));
          pos += n;
        }
        h.update('\0');
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      h.update(`err:${err?.code || 'unknown'}\0`);
    }
  }
  return h.digest('hex');
}

function computeGitSnapshot(repoRoot, baseRef = '', excludeRelSet = new Set()) {
  if (!isInsideGitWorkTree(repoRoot)) return null;

  const baseSha = baseRef
    ? runGitStrict(repoRoot, ['rev-parse', '--verify', `${baseRef}^{commit}`]).trim()
    : '';
  const headSha = hasGitHead(repoRoot)
    ? runGitStrict(repoRoot, ['rev-parse', '--verify', 'HEAD']).trim()
    : '';
  const stagedSha256 = sha256Text(runGitDiff(repoRoot, ['--cached']));
  const unstagedSha256 = sha256Text(runGitDiff(repoRoot, []));
  const untrackedSha256 = computeUntrackedFingerprint(repoRoot, excludeRelSet);

  return {
    base: baseSha,
    head: headSha,
    stagedSha256,
    unstagedSha256,
    untrackedSha256
  };
}

const LOCKFILE_BASENAMES = new Set([
  // JS / TS
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  // Rust
  'Cargo.lock',
  // Go
  'go.sum',
  'go.work.sum',
  // Python
  'uv.lock',
  'poetry.lock',
  'Pipfile.lock',
  'pdm.lock',
  // Java / Gradle / JVM
  'gradle.lockfile',
  'verification-metadata.xml',
  // Ruby / PHP / Dart / Swift / .NET
  'Gemfile.lock',
  'composer.lock',
  'pubspec.lock',
  'Package.resolved',
  'packages.lock.json'
]);

function isLockfilePath(relPath) {
  const clean = relPath.replace(/^"|"$/g, '').trim();
  return LOCKFILE_BASENAMES.has(path.basename(clean));
}

function isSkippedAssetPath(relPath) {
  const clean = relPath.replace(/^"|"$/g, '').trim();
  return /\.(min\.js|min\.css|map|png|jpe?g|gif|webp|ico|svgz|pdf|zip|tar|gz|tgz|7z|jar|war|ear|class|pyc|pyo|so|dylib|dll|exe|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i.test(clean);
}

function getDiffPriorityTier(relPath) {
  const clean = relPath.replace(/^"|"$/g, '').trim();
  if (isLockfilePath(clean) || isSkippedAssetPath(clean)) return 3; // Lockfiles & assets only after code/rules/docs
  if (!/\.md$/i.test(clean)) return 0; // Code, scripts, manifests, JSON/YAML/SH configs
  if (/(^|\/)rules\/[^/]+\.md$/i.test(clean) || /(^|\/)skills\/.*\/SKILL\.md$/i.test(clean)) {
    return 1; // Agent rules & executable skill specs
  }
  return 2; // READMEs, docs/**, and other markdown docs
}

function filterAndCapDiffBuckets(buckets, maxChars) {
  const parsedSections = [];
  const skippedFiles = [];
  const binaryDiffFiles = [];
  let nonSkippedCount = 0;
  let seq = 0;

  for (const bucket of buckets) {
    if (!bucket.rawDiff || !bucket.rawDiff.trim()) continue;
    const sections = bucket.rawDiff.split(/(?=^diff --git )/m).filter((s) => s.trim());
    for (const sec of sections) {
      const firstLineEnd = sec.indexOf('\n');
      const header = firstLineEnd === -1 ? sec : sec.slice(0, firstLineEnd);
      const m = header.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const filePath = m ? m[2] : header;
      const isNoise = m && (isSkippedAssetPath(m[1]) || isSkippedAssetPath(m[2]));
      const taggedPrefix = `# [${bucket.scope}] ${filePath}\n`;
      if (isNoise) {
        skippedFiles.push(`${bucket.scope}:${filePath}`);
      } else {
        nonSkippedCount++;
        if (/^Binary files .* differ$/m.test(sec) || /^GIT binary patch$/m.test(sec)) {
          binaryDiffFiles.push(`${bucket.scope}:${filePath}`);
        }
      }
      const content = isNoise
        ? `${taggedPrefix}${header}\n... [skipped generated / binary / minified asset diff]\n`
        : `${taggedPrefix}${sec}`;
      const isDeletedFile = /^deleted file mode /m.test(sec);
      const baseTier = isNoise ? 3 : getDiffPriorityTier(filePath);
      const tier = !isNoise && isDeletedFile && baseTier < 2.5 ? 2.5 : baseTier;
      parsedSections.push({ idx: seq++, tier, scope: bucket.scope, filePath, content });
    }
  }

  if (parsedSections.length === 0) {
    return { text: '', truncated: false, omittedFiles: [], skippedFiles, binaryDiffFiles, nonSkippedCount };
  }

  parsedSections.sort((a, b) => a.tier - b.tier || a.idx - b.idx);
  const joined = parsedSections.map((s) => s.content).join('');
  if (joined.length <= maxChars) {
    return { text: joined.trim(), truncated: false, omittedFiles: [], skippedFiles, binaryDiffFiles, nonSkippedCount };
  }

  let cursor = 0;
  const omittedFiles = [];
  for (const s of parsedSections) {
    const start = cursor;
    const end = cursor + s.content.length;
    if (end > maxChars) {
      omittedFiles.push(start < maxChars ? `${s.scope}:${s.filePath} (partial)` : `${s.scope}:${s.filePath}`);
    }
    cursor = end;
  }

  const notice = `\n\n... [git diff truncated at ${maxChars} chars; omitted/partial files: ${omittedFiles.join(', ')}; inspect extra files read-only only if essential]`;
  return {
    text: `${joined.slice(0, maxChars).trim()}${notice}`,
    truncated: true,
    omittedFiles,
    skippedFiles,
    binaryDiffFiles,
    nonSkippedCount
  };
}

function collectUntrackedSnippets(
  repoRoot,
  {
    maxFiles = 40,
    maxTotalChars = 40000,
    maxPerFileChars = 25000,
    excludeRelSet = new Set()
  } = {}
) {
  const raw = runGitStrict(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard']);
  const files = raw
    .split('\0')
    .filter((f) => f.length > 0 && !excludeRelSet.has(f))
    .sort((a, b) => getDiffPriorityTier(a) - getDiffPriorityTier(b) || a.localeCompare(b));

  if (files.length === 0) {
    return {
      count: 0,
      text: '',
      truncated: false,
      reasons: [],
      substantiveReasons: []
    };
  }

  const blocks = [];
  const reasons = [];
  const substantiveReasons = [];
  let usedChars = 0;
  let shownCount = 0;
  let truncated = false;

  for (let i = 0; i < files.length; i++) {
    const rel = files[i];
    if (isSkippedAssetPath(rel)) {
      const msg = `untracked static/binary asset ${rel} skipped`;
      reasons.push(msg);
      blocks.push(`### Skipped Untracked Asset: \`${rel}\``);
      continue;
    }

    const isLock = isLockfilePath(rel);
    if (shownCount >= maxFiles) {
      const rest = files.slice(i);
      const substantiveRest = rest.filter((f) => !isSkippedAssetPath(f) && !isLockfilePath(f));
      if (rest.length > 0) {
        const msg = `${rest.length} additional untracked files omitted`;
        reasons.push(msg);
        if (substantiveRest.length > 0) {
          truncated = true;
          substantiveReasons.push(`${substantiveRest.length} additional untracked source/config files omitted (${substantiveRest.slice(0, 5).join(', ')})`);
        }
        blocks.push(`... (${rest.length} more untracked files omitted)`);
      }
      break;
    }

    const remaining = maxTotalChars - usedChars;
    if (remaining <= 200) {
      const rest = files.slice(i);
      const substantiveRest = rest.filter((f) => !isSkippedAssetPath(f) && !isLockfilePath(f));
      const msg = `untracked files truncated at ${maxTotalChars} total chars (${rel} omitted)`;
      reasons.push(msg);
      if (substantiveRest.length > 0) {
        truncated = true;
        substantiveReasons.push(msg);
      }
      break;
    }

    const abs = path.join(repoRoot, rel);
    const perFileCap = Math.min(isLock ? 2000 : maxPerFileChars, remaining);
    const res = readRegularFileSafe(abs, perFileCap, {
      repoRoot,
      enforceInsideRepo: true,
      preserveLeadingWhitespace: true
    });
    if (res.skippedReason) {
      const msg = `untracked file ${rel} skipped (${res.skippedReason})`;
      reasons.push(msg);
      if (res.skippedReason !== 'binary' && !isLock) {
        truncated = true;
        substantiveReasons.push(msg);
      }
      blocks.push(`### Skipped Untracked File: \`${rel}\` (${res.skippedReason})`);
      continue;
    }
    if (!res.exists || res.text === null) {
      truncated = true;
      const msg = `untracked file ${rel} unreadable`;
      reasons.push(msg);
      substantiveReasons.push(msg);
      blocks.push(`### Unreadable Untracked File: \`${rel}\``);
      continue;
    }
    if (res.truncated) {
      const msg = `untracked file ${rel} truncated at ${perFileCap} chars`;
      reasons.push(msg);
      if (!isLock) {
        truncated = true;
        substantiveReasons.push(msg);
      }
    }

    const lineLabel = res.lineCount > 0
      ? `lines 1-${res.lineCount}${res.truncated ? ', truncated' : ''}`
      : 'empty or whitespace-only';
    blocks.push(`### New Untracked File: \`${rel}\` (${lineLabel})\n\`\`\`\n${res.text}\n\`\`\``);
    usedChars += res.text.length;
    shownCount++;
  }

  return {
    count: files.length,
    text: blocks.join('\n\n'),
    truncated,
    reasons,
    substantiveReasons
  };
}

function getFilteredGitStatus(repoRoot, excludeRelSet = new Set()) {
  const raw = runGitStrict(repoRoot, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z', '-uall']);
  if (!raw) return '';
  const tokens = raw.split('\0');
  const lines = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const firstPath = entry.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') {
      const origPath = i + 1 < tokens.length ? tokens[++i] : '';
      lines.push(`${xy} ${origPath} -> ${firstPath}`);
    } else {
      if (xy === '??' && excludeRelSet.has(firstPath)) continue;
      lines.push(`${xy} ${firstPath}`);
    }
  }
  return lines.join('\n');
}

function snapshotsEqual(a, b) {
  if (!a || !b) return false;
  for (const key of ['base', 'head', 'stagedSha256', 'unstagedSha256', 'untrackedSha256']) {
    if ((a[key] || '') !== (b[key] || '')) return false;
  }
  return true;
}

function renderCanonicalPacket({
  snapshot,
  omittedReasons,
  substantiveOmissions,
  gitStatus,
  diffStat,
  diffText,
  untrackedText
}) {
  const omitMeta = { omittedReasons, substantiveOmissions };
  const packetLines = [
    snapshot ? `<!-- FORGE_SNAPSHOT: ${JSON.stringify(snapshot)} -->` : '<!-- FORGE_SNAPSHOT: null -->',
    `<!-- FORGE_OMITTED: ${JSON.stringify(omitMeta)} -->`,
    '',
    '## 变更范围（Git Status & Diff Stat）',
    '```text',
    gitStatus || '(clean)',
    diffStat ? `\n${diffStat}` : '',
    '```',
    '',
    '## 代码 Diff（含作用域标注）',
    diffText ? `\`\`\`diff\n${diffText}\n\`\`\`` : '_无已追踪文件 Diff（仅检查下方新增未追踪文件）。_'
  ];
  if (untrackedText) {
    packetLines.push('', '## 新增未追踪源码文件', untrackedText);
  }
  return packetLines.join('\n');
}

function collectGitReviewData(
  repoRoot,
  { baseRef = '', hasBase = false, maxDiffChars = 100000, excludeRelSet = new Set() } = {}
) {
  if (!isInsideGitWorkTree(repoRoot)) {
    throw new Error(`Target is not a Git repository: ${repoRoot}`);
  }

  const headExists = hasGitHead(repoRoot);
  let resolvedBaseSha = '';
  if (hasBase) {
    if (!headExists) {
      throw new Error('--base cannot be compared with HEAD in a repository with no commits.');
    }
    resolvedBaseSha = runGitStrict(repoRoot, ['rev-parse', '--verify', `${baseRef}^{commit}`]).trim();
  }

  const snapBefore = computeGitSnapshot(repoRoot, resolvedBaseSha, excludeRelSet);
  const gitStatus = getFilteredGitStatus(repoRoot, excludeRelSet);

  const buckets = [];
  const statBlocks = [];

  if (hasBase && headExists) {
    const netStat = runGitDiff(repoRoot, [resolvedBaseSha, '--stat']).trim();
    if (netStat) statBlocks.push(`[net ${resolvedBaseSha}..working-tree]\n${netStat}`);
    buckets.push({ scope: 'net', rawDiff: runGitDiff(repoRoot, [resolvedBaseSha]) });
  } else if (headExists) {
    const netStat = runGitDiff(repoRoot, ['HEAD', '--stat']).trim();
    if (netStat) statBlocks.push(`[net HEAD..working-tree]\n${netStat}`);
    buckets.push({ scope: 'net', rawDiff: runGitDiff(repoRoot, ['HEAD']) });
  } else {
    const stagedStat = runGitDiff(repoRoot, ['--cached', '--stat']).trim();
    if (stagedStat) statBlocks.push(`[staged]\n${stagedStat}`);
    buckets.push({ scope: 'staged', rawDiff: runGitDiff(repoRoot, ['--cached']) });

    const unstagedStat = runGitDiff(repoRoot, ['--stat']).trim();
    if (unstagedStat) statBlocks.push(`[unstaged]\n${unstagedStat}`);
    buckets.push({ scope: 'unstaged', rawDiff: runGitDiff(repoRoot, []) });
  }

  const diffStat = statBlocks.join('\n\n');
  const diffRes = filterAndCapDiffBuckets(buckets, maxDiffChars);
  const diffText = diffRes.text;

  const omittedReasons = [];
  const substantiveOmissions = [];

  if (diffRes.skippedFiles.length > 0) {
    omittedReasons.push(`skipped static/binary asset diff (${diffRes.skippedFiles.join(', ')})`);
  }
  if (diffRes.binaryDiffFiles.length > 0) {
    omittedReasons.push(`binary/no-text diff (${diffRes.binaryDiffFiles.join(', ')})`);
  }
  if (diffRes.truncated) {
    const msg = `git diff truncated (${diffRes.omittedFiles.join(', ')})`;
    omittedReasons.push(msg);
    const nonLockOmitted = diffRes.omittedFiles.filter((item) => {
      const colonIdx = item.indexOf(':');
      const rawName = (colonIdx === -1 ? item : item.slice(colonIdx + 1)).replace(/\s+\(partial\)$/, '');
      return !isLockfilePath(rawName) && !isSkippedAssetPath(rawName);
    });
    if (nonLockOmitted.length > 0) {
      substantiveOmissions.push(`git diff truncated (${nonLockOmitted.join(', ')})`);
    }
  }

  const untrackedMaxFiles = Math.max(40, Math.floor(maxDiffChars / 2500));
  const untrackedMaxTotalChars = Math.max(40000, Math.floor(maxDiffChars * 0.8));
  const untrackedPerFileCap = Math.max(25000, Math.floor(maxDiffChars * 0.5));
  const untracked = collectUntrackedSnippets(repoRoot, {
    maxFiles: untrackedMaxFiles,
    maxTotalChars: untrackedMaxTotalChars,
    maxPerFileChars: untrackedPerFileCap,
    excludeRelSet
  });
  if (untracked.reasons.length > 0) {
    omittedReasons.push(...untracked.reasons);
  }
  if (untracked.substantiveReasons.length > 0) {
    substantiveOmissions.push(...untracked.substantiveReasons);
  }

  const snapAfter = computeGitSnapshot(repoRoot, resolvedBaseSha, excludeRelSet);
  if (!snapshotsEqual(snapBefore, snapAfter)) {
    throw new Error('Workspace changed while collecting Git diff (concurrent modification detected); rerun review.');
  }

  const snapshot = snapAfter;
  const snapshotDigest = sha256Text(JSON.stringify(snapshot));
  const emptyDiff = !diffText.trim() && untracked.count === 0;
  const canonicalPacket = renderCanonicalPacket({
    snapshot,
    omittedReasons,
    substantiveOmissions,
    gitStatus,
    diffStat,
    diffText,
    untrackedText: untracked.text
  });

  return {
    snapshot,
    snapshotDigest,
    gitStatus,
    diffStat,
    diffText,
    untracked,
    omittedReasons,
    substantiveOmissions,
    emptyDiff,
    canonicalPacket
  };
}

function resolveOptionalPath(repoRoot, p) {
  if (!p) return '';
  return path.isAbsolute(p) ? p : path.resolve(repoRoot, p);
}

function normalizePathWithRealParent(targetPath) {
  if (!targetPath) return '';
  const abs = path.resolve(targetPath);
  const dir = path.dirname(abs);
  const base = path.basename(abs);
  if (!base || dir === abs) {
    try {
      return fs.realpathSync(abs);
    } catch {
      return abs;
    }
  }
  const trailing = [base];
  let cur = dir;
  while (true) {
    try {
      const realCur = fs.realpathSync(cur);
      return path.join(realCur, ...trailing);
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) {
        return abs;
      }
      const parent = path.dirname(cur);
      if (parent === cur) {
        return abs;
      }
      trailing.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

const EMPTY_FINDING_RE =
  /^(?:无|暂无|没有|无问题|无阻塞项?|无严重问题|未发现(?:任何)?(?:阻塞|严重)?问题|none|n\/a|nil|0|0\s*(?:项|条|个)|—|-|略)(?:\s*[（(][^）)\n]{0,40}[）)])?\s*[。.;；!！]*$/i;

function countBlockingFindings(report) {
  const lineRe = /^\s*(?:(?:[-*+]|\d+[.)]|#{1,6})\s+)?[*`]*\[(Blocker|Major)\][*`]*(?:([:：])[*`]+)?(.*)$/i;
  let count = 0;
  for (const line of report.split(/\r?\n/)) {
    const m = line.match(lineRe);
    if (!m) continue;
    const hadColon = Boolean(m[2]);
    const rawTail = m[3] || '';
    if (!hadColon && rawTail.length > 0 && !/^[\s:：—-]/.test(rawTail)) continue;
    let body = rawTail.replace(/^[\s:：—-]+/, '').trim();
    while (body) {
      const unwrapped = body
        .replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1')
        .replace(/^`(.+?)`$/, '$1')
        .trim();
      if (unwrapped === body) break;
      body = unwrapped;
    }
    if (!body || EMPTY_FINDING_RE.test(body)) continue;
    count++;
  }
  return count;
}

function validateCodexReport(report, expectedRound, { blockAutoPass = false, blockReasons = [] } = {}) {
  const firstNonEmpty = report
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) || '';
  const modernHeaderRe =
    /^###\s+Review\s*[·|—-]\s*Round\s+(1|2)\/2\s*[·|—-]\s*(\d{1,3})\/100\s*[·|—-]\s*(PASS|CHANGES_REQUESTED|ESCALATE)$/;
  const legacyHeaderRe =
    /^###\s+\[Review\s+裁决\s*\|\s*Round\s+(1|2)\/2\]\s*得分[：:]\s*(\d{1,3})\/100\s*[—-]\s*(PASS|CHANGES_REQUESTED|ESCALATE)$/;
  const m = firstNonEmpty.match(modernHeaderRe) || firstNonEmpty.match(legacyHeaderRe);
  if (!m) {
    return 'Missing or malformed first-line verdict header (expected: ### Review · Round <1|2>/2 · <XX>/100 · <PASS | CHANGES_REQUESTED | ESCALATE>).';
  }

  const foundRound = m[1];
  const score = Number(m[2]);
  const verdict = m[3];

  if (foundRound !== expectedRound) {
    return `Verdict header round mismatch: expected Round ${expectedRound}/2, got Round ${foundRound}/2.`;
  }
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    return `Invalid review score: ${m[2]} (must be 0..100).`;
  }

  const blockingCount = countBlockingFindings(report);

  if (verdict === 'PASS') {
    if (score < 90 || blockingCount > 0) {
      return `Inconsistent PASS verdict: score=${score}, blockingFindings=${blockingCount} (PASS requires score >= 90 and 0 [Blocker]/[Major]).`;
    }
    if (blockAutoPass) {
      return `Refusing PASS verdict because substantive change context was omitted (${blockReasons.join('; ')}). Raise --max-diff-chars or split the review scope so all source changes are inspected before accepting PASS.`;
    }
  } else if (verdict === 'CHANGES_REQUESTED') {
    if (expectedRound !== '1') {
      return 'Inconsistent Round 2 verdict: Round 2 non-PASS results must be ESCALATE, not CHANGES_REQUESTED.';
    }
    if (score >= 90 && blockingCount === 0) {
      return `Inconsistent CHANGES_REQUESTED verdict: score=${score} with 0 [Blocker]/[Major].`;
    }
  } else if (verdict === 'ESCALATE') {
    if (expectedRound !== '2') {
      return 'Inconsistent Round 1 verdict: Round 1 non-PASS results should be CHANGES_REQUESTED, not ESCALATE.';
    }
    if (score >= 90 && blockingCount === 0) {
      return `Inconsistent ESCALATE verdict: score=${score} with 0 [Blocker]/[Major].`;
    }
  }

  return '';
}

function buildReviewPrompt({
  repoRoot,
  opts,
  forge,
  specText,
  packetText,
  pitfallsText,
  patternsText,
  gitStatus,
  diffStat,
  diffText,
  untracked,
  omittedReasons,
  substantiveOmissions
}) {
  const round = opts.round === '2' ? '2' : '1';
  const guardrails = Array.isArray(forge?.reviewGuardrails) && forge.reviewGuardrails.length > 0
    ? forge.reviewGuardrails.map((g) => `- ${g}`).join('\n')
    : '- (无额外自定义红线)';

  const profileSummary = forge
    ? [
        `- Project: \`${forge.projectName || path.basename(repoRoot)}\` (${forge.projectKind || 'general'})`,
        `- Languages: ${(forge.languages || []).join(', ') || 'unknown'}`,
        `- Frameworks: ${(forge.frameworks || []).join(', ') || 'none'}`,
        `- Infra: ${(forge.infra || []).join(', ') || 'none'}`
      ].join('\n')
    : `- Project Root: \`${repoRoot}\` (no .agents/forge.json found)`;

  const nonPassVerdict = round === '2' ? 'ESCALATE' : 'CHANGES_REQUESTED';
  const readPolicyRule = substantiveOmissions.length === 0
    ? `2. **单轮直出（零工具调用）**：下方已包含本次变更的完整可审源码上下文${omittedReasons.length > 0 ? `（另有非核心静态资源或辅助提示：${omittedReasons.join('；')}）` : ''}。请直接基于本消息完成审查，不要调用任何终端命令或文件读取工具。`
    : `2. **单轮直出（存在实质上下文截断，零工具调用）**：不要调用任何终端命令或文件读取工具。由于以下实质变更被截断或省略（${substantiveOmissions.join('；')}），若无法确认被省略部分不存在缺陷，不得给出 \`PASS\`，请明确指出未审范围并输出 \`${nonPassVerdict}\`。`;

  const sections = [
    `# Swarm Forge · 独立只读审查 (Round ${round}/2)`,
    ``,
    `请按以下五项门禁（满分 100 分）独立审查当前变更，给出基于证据的结构化裁决。`,
    ``,
    `## 执行约束`,
    `1. **只读且不重跑验证**：不得修改文件，不得重新运行任何构建或测试命令，直接采信下方验证证据。`,
    readPolicyRule,
    `3. **基于证据**：每条 \`[Blocker]\` 或 \`[Major]\` 必须给出真实 \`文件:行号\`、具体触发条件/调用链、可观察影响及最小修复方向；无法证实的风险单列待确认，不作确定缺陷扣分。`,
    `4. **输出格式**：使用简洁中文 Markdown，严格以裁决标题作为第一行（省略空的问题类别，不要输出 \`- [Blocker] 无\` 等占位行）：`,
    `\`\`\`markdown`,
    `### Review · Round ${round}/2 · <XX>/100 · <PASS | ${nonPassVerdict}>`,
    ``,
    `评分：复用 <x>/25 · 架构 <x>/25 · 契约 <x>/20 · 健壮性 <x>/15 · 验证 <x>/15`,
    `验证：<基于下方验证摘要的简要结论>`,
    `审查：Codex CLI`,
    ``,
    `- [Blocker] \`文件:行号\` — 触发条件、影响与修复方向`,
    `- [Major] \`文件:行号\` — 触发条件、影响与修复方向`,
    `- [Nit] \`文件:行号\` — 非阻塞建议`,
    `\`\`\``,
    `裁决规则：总分 >= 90 且零 \`[Blocker]\` / \`[Major]\` 且验证通过才可判 \`PASS\`；否则本次必须判 \`${nonPassVerdict}\`（Round 1 判 \`CHANGES_REQUESTED\`，Round 2 判 \`ESCALATE\`）。`,
    ``,
    `## 五项门禁（满分 100）`,
    `1. **复用与演进（25分）**：优先扩展既有能力，阻止平行重复实现；清理废弃入口并迁移调用方（必要兼容入口须委托唯一实现）。`,
    `2. **架构与可靠性（25分）**：深模块抽象与单向依赖；数据访问放大（N+1/索引/深分页）、事务边界（事务内禁外部网络 IO）与原子一致性；缓存/并发/超时/幂等及下方项目红线。`,
    `3. **需求与边界（20分）**：逐条核对验收条件，覆盖适用的空态、异常、超时、重试、并发与兼容边界。`,
    `4. **输入与健壮性（15分）**：边界解析校验、状态表达、错误传播、资源生命周期与失败恢复，遵循项目既有语言与框架约定。`,
    `5. **有界集成验证（15分）**：采信下方验证证据；若缺失、范围不全或失败则如实扣分并在裁决中指出。`,
    ``,
    `## 项目画像与强制约束`,
    profileSummary,
    `### \`.agents/forge.json -> reviewGuardrails\``,
    guardrails,
    ``,
    `## 验证证据（Pre-Verify）`,
    opts.verifySummary ? opts.verifySummary : '（未传入验证摘要；请在验证项说明尚未确认有界集成验证状态。）'
  ];

  if (specText) {
    sections.push('', '## 需求验收契约（Spec）', specText);
  }
  if (pitfallsText) {
    sections.push('', '## 历史错题本（.agents/wiki/PITFALLS.md）', pitfallsText);
  }
  if (patternsText) {
    sections.push('', '## 系统约定（.agents/wiki/SYSTEM_PATTERNS.md）', patternsText);
  }
  if (packetText) {
    sections.push('', '## 预检审查包（Pre-Review Packet）', packetText);
  } else {
    sections.push(
      '',
      '## 变更范围（Git Status & Diff Stat）',
      '```text',
      gitStatus || '(clean)',
      diffStat ? `\n${diffStat}` : '',
      '```',
      '',
      '## 代码 Diff（含作用域标注）',
      diffText ? `\`\`\`diff\n${diffText}\n\`\`\`` : '_无已追踪文件 Diff（仅检查下方新增未追踪文件）。_'
    );
    if (untracked.text) {
      sections.push('', '## 新增未追踪源码文件', untracked.text);
    }
  }

  return sections.join('\n');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.round !== '1' && opts.round !== '2') {
    console.error(`[review_with_codex] Invalid --round value "${opts.round}" (expected 1 or 2).`);
    process.exit(1);
  }
  const round = opts.round;
  const rawRepoRoot = path.resolve(opts.repoRoot || process.cwd());
  if (!fs.existsSync(rawRepoRoot) || !fs.statSync(rawRepoRoot).isDirectory()) {
    console.error(`[review_with_codex] Directory not found: ${rawRepoRoot}`);
    process.exit(1);
  }
  const repoRoot = fs.realpathSync(rawRepoRoot);

  if (opts.hasSpec && !opts.spec.trim()) {
    console.error('[review_with_codex] Explicit --spec flag cannot have an empty value.');
    process.exit(1);
  }
  if (opts.hasPacket && !opts.packet.trim()) {
    console.error('[review_with_codex] Explicit --packet flag cannot have an empty value.');
    process.exit(1);
  }
  if (opts.hasEmitPacket && !opts.emitPacket.trim()) {
    console.error('[review_with_codex] Explicit --emit-packet flag cannot have an empty value.');
    process.exit(1);
  }
  if (opts.hasBase && !opts.base.trim()) {
    console.error('[review_with_codex] Explicit --base flag cannot have an empty value.');
    process.exit(1);
  }
  if (opts.hasSnapshot && !opts.snapshot.trim()) {
    console.error('[review_with_codex] Explicit --snapshot flag cannot have an empty value.');
    process.exit(1);
  }
  if (opts.hasPacket && opts.hasEmitPacket) {
    console.error('[review_with_codex] --packet and --emit-packet cannot be used together.');
    process.exit(1);
  }
  if (opts.dryRun && opts.hasEmitPacket) {
    console.error('[review_with_codex] --dry-run cannot be combined with --emit-packet (dry-run must not write files).');
    process.exit(1);
  }
  if (opts.printSnapshot && (opts.hasPacket || opts.hasEmitPacket || opts.hasSnapshot || opts.dryRun)) {
    console.error('[review_with_codex] --print-snapshot cannot be combined with --packet, --emit-packet, --snapshot, or --dry-run.');
    process.exit(1);
  }

  if (opts.printSnapshot) {
    try {
      if (!isInsideGitWorkTree(repoRoot)) {
        console.error(`[review_with_codex] Target is not a Git repository: ${repoRoot}`);
        process.exit(1);
      }
      if (opts.hasBase && !hasGitHead(repoRoot)) {
        console.error('[review_with_codex] --base cannot be compared with HEAD in a repository with no commits.');
        process.exit(1);
      }
      const snapshot = computeGitSnapshot(repoRoot, opts.hasBase ? opts.base : '');
      const snapshotDigest = sha256Text(JSON.stringify(snapshot));
      console.log(
        JSON.stringify(
          {
            ok: true,
            base: snapshot.base,
            snapshot,
            snapshotDigest
          },
          null,
          2
        )
      );
      return;
    } catch (err) {
      console.error(`[review_with_codex] ${err.message}`);
      process.exit(1);
    }
  }

  let forge = null;
  try {
    forge = loadAndValidateForgeProfile(repoRoot);
  } catch (err) {
    console.error(`[review_with_codex] ${err.message}`);
    process.exit(1);
  }

  const reviewCfg = forge?.review || {};
  const model = opts.model || reviewCfg.codexModel || 'gpt-6.3-astra';
  const effort = opts.effort || reviewCfg.codexReasoningEffort || 'medium';
  const serviceTier = opts.serviceTier || reviewCfg.codexServiceTier || 'default';
  const timeoutSec = Math.max(15, Number(opts.timeout || reviewCfg.codexTimeoutSec || 300) || 300);
  const maxDiffChars = Math.max(5000, Number(opts.maxDiffChars || reviewCfg.codexMaxDiffChars || 100000) || 100000);

  const specPath = resolveOptionalPath(repoRoot, opts.spec);
  const packetPath = normalizePathWithRealParent(resolveOptionalPath(repoRoot, opts.packet));
  const emitPacketPath = normalizePathWithRealParent(resolveOptionalPath(repoRoot, opts.emitPacket));

  const omittedReasons = [];
  const substantiveOmissions = [];

  const specMaxChars = Math.max(30000, Math.floor(maxDiffChars * 0.3));
  const specRes = specPath ? readRegularFileSafe(specPath, specMaxChars) : null;
  if (opts.hasSpec) {
    if (!specRes || !specRes.exists || specRes.skippedReason || !specRes.text || !specRes.text.trim()) {
      console.error(`[review_with_codex] Cannot read explicit --spec file "${opts.spec}" (${specRes?.skippedReason || (specRes?.exists ? 'empty' : 'not found')}).`);
      process.exit(1);
    }
    if (specRes.truncated) {
      const msg = `spec truncated at ${specMaxChars} chars`;
      omittedReasons.push(msg);
      substantiveOmissions.push(msg);
    }
  }

  const inGitRepo = isInsideGitWorkTree(repoRoot);
  const expectedSnapshotDigest = opts.hasSnapshot ? opts.snapshot.trim().toLowerCase() : '';
  let packetRes = null;
  if (opts.hasPacket) {
    const packetReadCap = inGitRepo
      ? Math.min(Math.max(maxDiffChars * 2 + 200000, 500000), 10 * 1024 * 1024)
      : maxDiffChars;
    packetRes = readRegularFileSafe(packetPath, packetReadCap);
    if (!packetRes || !packetRes.exists || packetRes.skippedReason || !packetRes.text || !packetRes.text.trim()) {
      console.error(`[review_with_codex] Cannot read explicit --packet file "${opts.packet}" (${packetRes?.skippedReason || (packetRes?.exists ? 'empty' : 'not found')}).`);
      process.exit(1);
    }
  }

  const pitfallsRes = readRegularFileSafe(path.join(repoRoot, '.agents', 'wiki', 'PITFALLS.md'), 12000, {
    repoRoot,
    enforceInsideRepo: true
  });
  if (pitfallsRes.truncated) omittedReasons.push('PITFALLS.md truncated at 12000 chars');
  if (pitfallsRes.skippedReason) omittedReasons.push(`PITFALLS.md skipped (${pitfallsRes.skippedReason})`);

  const patternsRes = readRegularFileSafe(path.join(repoRoot, '.agents', 'wiki', 'SYSTEM_PATTERNS.md'), 12000, {
    repoRoot,
    enforceInsideRepo: true
  });
  if (patternsRes.truncated) omittedReasons.push('SYSTEM_PATTERNS.md truncated at 12000 chars');
  if (patternsRes.skippedReason) omittedReasons.push(`SYSTEM_PATTERNS.md skipped (${patternsRes.skippedReason})`);

  const specText = specRes?.text || null;
  const packetText = packetRes?.text || null;
  const pitfallsText = pitfallsRes.text;
  const patternsText = patternsRes.text;

  let gitStatus = '';
  let diffStat = '';
  let diffText = '';
  let untracked = {
    count: 0,
    substantiveCount: 0,
    skippedAssetsCount: 0,
    text: '',
    truncated: false,
    reasons: [],
    substantiveReasons: []
  };
  let emptyDiff = false;
  let activeSnapshotDigest = '';
  let activeBaseRef = opts.hasBase ? opts.base : '';
  const activeExcludeSet = new Set();

  if (opts.hasPacket) {
    try {
      if (inGitRepo) {
        if (isInsideRepo(repoRoot, packetPath)) {
          activeExcludeSet.add(toRelPosix(repoRoot, packetPath));
        }

        const snapMatch = packetRes.text.match(/<!--\s*FORGE_SNAPSHOT:\s*(\{[^\n]*\})\s*-->/);
        const omitMatch = packetRes.text.match(/<!--\s*FORGE_OMITTED:\s*(\{[^\n]*\})\s*-->/);
        if (!snapMatch || !omitMatch) {
          console.error('[review_with_codex] Explicit --packet inside a Git repo must include valid FORGE_SNAPSHOT and FORGE_OMITTED headers; generate it with --emit-packet.');
          process.exit(1);
        }

        let packetSnap;
        let packetOmit;
        try {
          packetSnap = JSON.parse(snapMatch[1]);
          packetOmit = JSON.parse(omitMatch[1]);
        } catch {
          console.error('[review_with_codex] Invalid FORGE_SNAPSHOT or FORGE_OMITTED JSON inside --packet.');
          process.exit(1);
        }
        if (
          !isPlainObject(packetSnap) ||
          !isPlainObject(packetOmit) ||
          !Array.isArray(packetOmit.omittedReasons) ||
          !Array.isArray(packetOmit.substantiveOmissions)
        ) {
          console.error('[review_with_codex] Malformed FORGE_SNAPSHOT or FORGE_OMITTED metadata inside --packet.');
          process.exit(1);
        }

        if (opts.hasBase) {
          const requestedBaseSha = runGitStrict(repoRoot, ['rev-parse', '--verify', `${opts.base}^{commit}`]).trim();
          if (requestedBaseSha !== (packetSnap.base || '')) {
            console.error(`[review_with_codex] --base (${requestedBaseSha}) does not match packet snapshot base (${packetSnap.base || 'none'}).`);
            process.exit(1);
          }
        }

        activeBaseRef = opts.hasBase ? opts.base : (packetSnap.base || '');
        const fresh = collectGitReviewData(repoRoot, {
          baseRef: activeBaseRef,
          hasBase: Boolean(activeBaseRef),
          maxDiffChars,
          excludeRelSet: activeExcludeSet
        });

        const mismatches = [];
        for (const key of ['base', 'head', 'stagedSha256', 'unstagedSha256', 'untrackedSha256']) {
          if ((packetSnap[key] || '') !== (fresh.snapshot?.[key] || '')) {
            mismatches.push(key);
          }
        }
        if (mismatches.length > 0) {
          console.error(`[review_with_codex] Stale --packet: Git state changed since packet generation (${mismatches.join(', ')}). Regenerate packet with --emit-packet.`);
          process.exit(1);
        }

        if (opts.hasSnapshot && fresh.snapshotDigest !== expectedSnapshotDigest) {
          console.error(`[review_with_codex] Snapshot mismatch: workspace changed since --print-snapshot (expected ${expectedSnapshotDigest}, got ${fresh.snapshotDigest}).`);
          process.exit(1);
        }

        if (packetRes.truncated || packetRes.text.trim() !== fresh.canonicalPacket.trim()) {
          console.error(
            `[review_with_codex] Tampered or mismatched --packet: packet body/omissions do not match current repository diff for --max-diff-chars=${maxDiffChars}. Regenerate packet with --emit-packet.`
          );
          process.exit(1);
        }

        gitStatus = fresh.gitStatus;
        diffStat = fresh.diffStat;
        diffText = fresh.diffText;
        untracked = fresh.untracked;
        emptyDiff = fresh.emptyDiff;
        activeSnapshotDigest = fresh.snapshotDigest;
        omittedReasons.push(...fresh.omittedReasons);
        substantiveOmissions.push(...fresh.substantiveOmissions);

        if (emptyDiff && !opts.dryRun) {
          console.error(
            '[review_with_codex] No diff or untracked changes found against base. ' +
              'If changes are already committed, pass --base=<baseline-sha>.'
          );
          process.exit(1);
        }
      } else {
        if (opts.hasSnapshot) {
          console.error(`[review_with_codex] --snapshot requires a Git repository: ${repoRoot}`);
          process.exit(1);
        }
        if (packetRes.truncated) {
          const msg = `packet truncated at ${maxDiffChars} chars`;
          omittedReasons.push(msg);
          substantiveOmissions.push(msg);
        }
        const omitMatch = packetRes.text.match(/<!--\s*FORGE_OMITTED:\s*(\{[^\n]*\})\s*-->/);
        if (omitMatch) {
          try {
            const parsedOmit = JSON.parse(omitMatch[1]);
            if (Array.isArray(parsedOmit.omittedReasons)) {
              omittedReasons.push(...parsedOmit.omittedReasons.filter((x) => typeof x === 'string'));
            }
            if (Array.isArray(parsedOmit.substantiveOmissions)) {
              substantiveOmissions.push(...parsedOmit.substantiveOmissions.filter((x) => typeof x === 'string'));
            }
          } catch {}
        }
      }
    } catch (err) {
      console.error(`[review_with_codex] ${err.message}`);
      process.exit(1);
    }
  } else {
    try {
      if (!inGitRepo) {
        console.error(`[review_with_codex] Target is not a Git repository and no --packet was provided: ${repoRoot}`);
        process.exit(1);
      }
      if (emitPacketPath && isInsideRepo(repoRoot, emitPacketPath)) {
        activeExcludeSet.add(toRelPosix(repoRoot, emitPacketPath));
      }

      const gitData = collectGitReviewData(repoRoot, {
        baseRef: opts.base,
        hasBase: opts.hasBase,
        maxDiffChars,
        excludeRelSet: activeExcludeSet
      });

      if (opts.hasSnapshot && gitData.snapshotDigest !== expectedSnapshotDigest) {
        console.error(`[review_with_codex] Snapshot mismatch: workspace changed since --print-snapshot (expected ${expectedSnapshotDigest}, got ${gitData.snapshotDigest}).`);
        process.exit(1);
      }

      gitStatus = gitData.gitStatus;
      diffStat = gitData.diffStat;
      diffText = gitData.diffText;
      untracked = gitData.untracked;
      emptyDiff = gitData.emptyDiff;
      activeSnapshotDigest = gitData.snapshotDigest;
      omittedReasons.push(...gitData.omittedReasons);
      substantiveOmissions.push(...gitData.substantiveOmissions);

      if (emptyDiff && !opts.dryRun) {
        console.error(
          '[review_with_codex] No diff or untracked changes found against base. ' +
            'If changes are already committed, pass --base=<baseline-sha>.'
        );
        process.exit(1);
      }

      if (opts.hasEmitPacket) {
        fs.mkdirSync(path.dirname(emitPacketPath), { recursive: true });
        fs.writeFileSync(emitPacketPath, `${gitData.canonicalPacket}\n`, 'utf8');
        console.log(
          JSON.stringify(
            {
              ok: true,
              packetPath: emitPacketPath,
              snapshot: gitData.snapshot,
              snapshotDigest: gitData.snapshotDigest,
              omittedReasons,
              substantiveOmissions,
              blockAutoPass: substantiveOmissions.length > 0
            },
            null,
            2
          )
        );
        return;
      }
    } catch (err) {
      console.error(`[review_with_codex] ${err.message}`);
      process.exit(1);
    }
  }

  const hasOmittedContext = omittedReasons.length > 0;
  const blockAutoPass = substantiveOmissions.length > 0;
  const prompt = buildReviewPrompt({
    repoRoot,
    opts: { ...opts, round },
    forge,
    specText,
    packetText,
    pitfallsText,
    patternsText,
    gitStatus,
    diffStat,
    diffText,
    untracked,
    omittedReasons,
    substantiveOmissions
  });

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          repoRoot,
          model: model || '(codex-default)',
          effort,
          serviceTier: serviceTier || '(codex-default)',
          timeoutSec,
          maxDiffChars,
          emptyDiff,
          snapshotDigest: activeSnapshotDigest || null,
          truncated: hasOmittedContext,
          blockAutoPass,
          omittedReasons,
          substantiveOmissions,
          promptChars: prompt.length,
          diffChars: diffText.length,
          untrackedFilesCount: untracked.count,
          promptPreview: prompt.slice(0, 700)
        },
        null,
        2
      )
    );
    return;
  }

  const codexBin = resolveCodexBinary();
  if (!codexBin) {
    console.error('[review_with_codex] Codex CLI (`codex`) not found on PATH or standard install directories.');
    process.exit(2);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-forge-codex-'));
  const outFile = path.join(tmpDir, 'review.md');

  const codexArgs = [
    'exec',
    '-s', 'read-only',
    '--ephemeral',
    '--skip-git-repo-check',
    '--color', 'never',
    '-C', repoRoot,
    '-o', outFile
  ];
  if (model) {
    codexArgs.push('-m', model);
  }
  if (effort) {
    codexArgs.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
  }
  if (serviceTier && serviceTier !== 'inherit') {
    codexArgs.push('-c', `service_tier=${JSON.stringify(serviceTier)}`);
  }
  codexArgs.push('-');

  const childEnv = { ...process.env };
  const codexDir = path.dirname(codexBin);
  childEnv.PATH = childEnv.PATH ? `${codexDir}${path.delimiter}${childEnv.PATH}` : codexDir;

  try {
    const res = spawnSync(codexBin, codexArgs, {
      cwd: repoRoot,
      input: prompt,
      encoding: 'utf8',
      timeout: timeoutSec * 1000,
      maxBuffer: 12 * 1024 * 1024,
      env: childEnv
    });

    if (res.error) {
      console.error(`[review_with_codex] Failed running codex: ${res.error.message}`);
      process.exitCode = 2;
      return;
    }

    const report = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').trim() : '';
    if (res.status !== 0) {
      const errTail = (res.stderr || res.stdout || '').trim().slice(-1500);
      console.error(`[review_with_codex] Codex exited with code ${res.status}:\n${errTail}`);
      process.exitCode = 2;
      return;
    }
    if (!report) {
      const errTail = (res.stderr || res.stdout || '').trim().slice(-1500);
      console.error(`[review_with_codex] Codex returned an empty review output.\n${errTail}`);
      process.exitCode = 2;
      return;
    }

    const validationErr = validateCodexReport(report, round, {
      blockAutoPass,
      blockReasons: substantiveOmissions
    });
    if (validationErr) {
      console.error(`[review_with_codex] Invalid review verdict from Codex: ${validationErr}\n--- RAW OUTPUT ---\n${report}`);
      process.exitCode = 1;
      return;
    }

    if (inGitRepo && activeSnapshotDigest) {
      const postSnap = computeGitSnapshot(repoRoot, activeBaseRef, activeExcludeSet);
      const postDigest = sha256Text(JSON.stringify(postSnap));
      if (postDigest !== activeSnapshotDigest) {
        console.error(
          `[review_with_codex] Workspace changed during Codex review (expected snapshot ${activeSnapshotDigest}, got ${postDigest}). Re-run review on clean snapshot.`
        );
        process.exitCode = 1;
        return;
      }
    }

    process.stdout.write(`${report}\n`);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

main();
