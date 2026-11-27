#!/usr/bin/env node
/**
 * review_with_codex.mjs
 * Bridges Swarm Forge's strict-review rubric to a locally authenticated OpenAI Codex CLI
 * running strictly in read-only sandbox mode (`codex exec -s read-only --ephemeral`).
 *
 * Usage:
 *   node review_with_codex.mjs [repoRoot] [--spec=path] [--packet=path] [--base=ref]
 *     [--round=1|2] [--verify-summary="..."] [--model=id] [--effort=low|medium|high|xhigh]
 *     [--timeout=180] [--dry-run]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const opts = {
    repoRoot: '',
    spec: '',
    packet: '',
    base: '',
    round: '1',
    verifySummary: '',
    model: '',
    effort: '',
    timeout: '',
    dryRun: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node review_with_codex.mjs [repoRoot] [--spec=path] [--packet=path] [--base=ref] ' +
          '[--round=1|2] [--verify-summary="..."] [--model=id] [--effort=high] [--timeout=180] [--dry-run]'
      );
      process.exit(0);
    }
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const takeValue = (flag) => {
      if (eqIdx !== -1) return arg.slice(eqIdx + 1);
      if (i + 1 < argv.length) return argv[++i];
      console.error(`[review_with_codex] Missing value for ${flag}`);
      process.exit(1);
    };

    if (arg === '--spec' || arg.startsWith('--spec=')) opts.spec = takeValue('--spec');
    else if (arg === '--packet' || arg.startsWith('--packet=')) opts.packet = takeValue('--packet');
    else if (arg === '--base' || arg.startsWith('--base=')) opts.base = takeValue('--base');
    else if (arg === '--round' || arg.startsWith('--round=')) opts.round = takeValue('--round');
    else if (arg === '--verify-summary' || arg.startsWith('--verify-summary=')) opts.verifySummary = takeValue('--verify-summary');
    else if (arg === '--model' || arg.startsWith('--model=')) opts.model = takeValue('--model');
    else if (arg === '--effort' || arg.startsWith('--effort=')) opts.effort = takeValue('--effort');
    else if (arg === '--timeout' || arg.startsWith('--timeout=')) opts.timeout = takeValue('--timeout');
    else if (!arg.startsWith('-') && !opts.repoRoot) opts.repoRoot = arg;
    else {
      console.error(`[review_with_codex] Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  return opts;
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
      const versions = fs.readdirSync(nvmBase).sort().reverse();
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

function readCappedFile(filePath, maxChars) {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (raw.includes('\u0000')) return null;
    if (raw.length <= maxChars) return raw.trim();
    return `${raw.slice(0, maxChars).trim()}\n\n... [truncated at ${maxChars} chars]`;
  } catch {
    return null;
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function runGit(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 12 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch {
    return null;
  }
}

function isNoisePath(relPath) {
  const clean = relPath.replace(/^"|"$/g, '').trim();
  const base = path.basename(clean);
  if (
    base === 'package-lock.json' ||
    base === 'pnpm-lock.yaml' ||
    base === 'yarn.lock' ||
    base === 'bun.lockb' ||
    base === 'bun.lock' ||
    base === 'Cargo.lock'
  ) {
    return true;
  }
  if (/\.(min\.js|min\.css|map|png|jpe?g|gif|webp|ico|pdf|zip|jar|class|woff2?)$/i.test(clean)) {
    return true;
  }
  if (clean.startsWith('.agents/wiki/_generated/') || clean.includes('/.agents/wiki/_generated/')) {
    return true;
  }
  return false;
}

function filterAndCapDiff(rawDiff, maxChars) {
  if (!rawDiff || !rawDiff.trim()) return '';
  const sections = rawDiff.split(/(?=^diff --git )/m);
  const kept = [];
  for (const sec of sections) {
    const firstLineEnd = sec.indexOf('\n');
    const header = firstLineEnd === -1 ? sec : sec.slice(0, firstLineEnd);
    const m = header.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m && (isNoisePath(m[1]) || isNoisePath(m[2]))) {
      kept.push(`${header}\n... [skipped lockfile / generated / minified asset diff]\n`);
      continue;
    }
    kept.push(sec);
  }
  const joined = kept.join('');
  if (joined.length <= maxChars) return joined.trim();
  return `${joined.slice(0, maxChars).trim()}\n\n... [git diff truncated at ${maxChars} chars; inspect extra files read-only only if essential]`;
}

function collectUntrackedSnippets(repoRoot, maxFiles = 5, maxTotalChars = 12000) {
  const raw = runGit(repoRoot, ['ls-files', '--others', '--exclude-standard']);
  if (!raw) return { count: 0, text: '' };
  const files = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((f) => f && !isNoisePath(f));

  if (files.length === 0) return { count: 0, text: '' };

  const blocks = [];
  let usedChars = 0;
  for (const rel of files.slice(0, maxFiles)) {
    const abs = path.join(repoRoot, rel);
    const remaining = maxTotalChars - usedChars;
    if (remaining <= 200) break;
    const snippet = readCappedFile(abs, Math.min(3500, remaining));
    if (snippet === null) continue;
    blocks.push(`### New Untracked File: \`${rel}\`\n\`\`\`\n${snippet}\n\`\`\``);
    usedChars += snippet.length;
  }

  if (files.length > maxFiles) {
    blocks.push(`... (${files.length - maxFiles} more untracked files omitted)`);
  }
  return { count: files.length, text: blocks.join('\n\n') };
}

function resolveOptionalPath(repoRoot, p) {
  if (!p) return '';
  return path.isAbsolute(p) ? p : path.resolve(repoRoot, p);
}

function buildReviewPrompt({ repoRoot, opts, forge, specText, packetText, pitfallsText, patternsText, gitStatus, diffStat, diffText, untracked }) {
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

  const sections = [
    `# Swarm Forge — 跨家族只读严苛审查任务 (Round ${round}/2)`,
    ``,
    `你是独立只读的首席架构师。请严格按照以下 **Swarm Forge \`strict-review\` 五大一票否决门禁（满分 100 分）** 审查当前变更，给出客观、零放水的裁决。`,
    ``,
    `## 执行铁律（必须严格遵守）`,
    `1. **只读且不重跑构建/测试**：你在 \`read-only\` 沙箱运行。严禁修改任何文件；**严禁重新运行 Maven / Gradle / tsc / vitest / pytest / go test 等构建或测试命令**（直接采信下方已验证结果）。`,
    `2. **按需极简查代码**：绝大多数问题应直接从下方 Diff 与摘要判定；仅当怀疑存在隐藏调用方 Bug 或重复造轮子时，最多补充只读查看 2~3 个相关上下文文件。`,
    `3. **证据制铁律（Proven Findings Only）**：每条 \`[Blocker]\` 或 \`[Major]\` 必须给出真实 \`文件路径:行号\` 及具体失败路径/输入条件，严禁空泛猜测。`,
    `4. **输出格式铁律**：使用简洁中文 Markdown，严格按如下结构输出（第一行必须是裁决标题）：`,
    `\`\`\`markdown`,
    `### [Review 裁决 | Round ${round}/2] 得分：<XX>/100 — <PASS | CHANGES_REQUESTED | ESCALATE>`,
    ``,
    `- **[Blocker]** \`文件路径:行号\` — 问题描述与具体改造指令`,
    `- **[Major]** \`文件路径:行号\` — 边界漏态 / 事务并发隐患 / 类型健壮性问题 / 回归风险及修复建议`,
    `- **[Nit]** \`文件路径:行号\` — 可选小优化（不阻塞放行）`,
    `\`\`\``,
    `评分 >= 90 且零 \`[Blocker]\` / \`[Major]\` 才可判 \`PASS\`；否则判 \`CHANGES_REQUESTED\`（若已明确写明这是 Round 2 且仍不达标则判 \`ESCALATE\`）。`,
    ``,
    `## 五大评分维度（满分 100）`,
    `1. **复用度、扩展设计与零双轨腐化（25分）**：严查重复造轮子（本可扩展既有 Service/Util/DTO/组件变体却新建平行实现），以及重构留下新旧两套并存 API。`,
    `2. **架构分层、数据访问与并发可靠性红线（25分）**：深模块 vs 浅透传、单向依赖、不泄漏底层协议；N+1 查询、外键漏索引、深分页 \`OFFSET\`、**DB 事务（\`@Transactional\` / \`db.transaction\`）内严禁外部 HTTP/RPC 网络 IO**、\`@Transactional\` 自调用失效、缓存无 TTL/防击穿、写操作无幂等、外部调用无超时、以及下方 \`reviewGuardrails\` 红线。`,
    `3. **需求契约完整度与边界态闭环（20分）**：后端核查正常/空值\`NotFound\`/并发幂等/下游超时与统一错误码；前端核查 Loading/Empty/Error/Normal 四态；库/CLI 核查边界输入与资源释放。`,
    `4. **类型安全、边界校验与代码健壮性纪律（15分）**：边界统一校验；Java 禁裸 \`Map<String,Object>\` 透传领域对象、禁直接暴露 DO、禁空 \`catch\` 吞异常、检查 NPE；TS 禁 \`any\`/裸 \`as\`；Go 禁忽略 \`error\`；Python 边界类型与异步阻塞检查。`,
    `5. **有界集成验证（15分）**：采信下方 Pre-Verify 结果（若未提供或显示失败则如实扣分并在裁决中指出）。`,
    ``,
    `## 项目画像与定制红线`,
    profileSummary,
    `### \`.agents/forge.json -> reviewGuardrails\``,
    guardrails,
    ``,
    `## 已执行的构建与测试验证摘要（Pre-Verify）`,
    opts.verifySummary ? opts.verifySummary : '（未传入验证摘要；请在报告第 5 项说明尚未确认有界集成验证状态。）'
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
      '## 代码 Diff',
      diffText ? `\`\`\`diff\n${diffText}\n\`\`\`` : '_无已追踪文件 Diff（仅检查下方新增未追踪文件，或确认仓库确实无改动）。_'
    );
    if (untracked.text) {
      sections.push('', '## 新增未追踪源码文件', untracked.text);
    }
  }

  return sections.join('\n');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(opts.repoRoot || process.cwd());
  if (!fs.existsSync(repoRoot) || !fs.statSync(repoRoot).isDirectory()) {
    console.error(`[review_with_codex] Directory not found: ${repoRoot}`);
    process.exit(1);
  }

  const codexBin = resolveCodexBinary();
  if (!codexBin) {
    console.error('[review_with_codex] Codex CLI (`codex`) not found on PATH or standard install directories.');
    process.exit(2);
  }

  const forge = readJsonSafe(path.join(repoRoot, '.agents', 'forge.json'));
  const reviewCfg = forge?.review || {};

  const model = opts.model || reviewCfg.codexModel || 'gpt-6.2-sol';
  const effort = opts.effort || reviewCfg.codexReasoningEffort || 'high';
  const timeoutSec = Math.max(15, Number(opts.timeout || reviewCfg.codexTimeoutSec || 180) || 180);

  const specPath = resolveOptionalPath(repoRoot, opts.spec);
  const packetPath = resolveOptionalPath(repoRoot, opts.packet);

  const specText = specPath ? readCappedFile(specPath, 6000) : null;
  const packetText = packetPath ? readCappedFile(packetPath, 45000) : null;
  const pitfallsText = readCappedFile(path.join(repoRoot, '.agents', 'wiki', 'PITFALLS.md'), 4000);
  const patternsText = readCappedFile(path.join(repoRoot, '.agents', 'wiki', 'SYSTEM_PATTERNS.md'), 4000);

  let gitStatus = '';
  let diffStat = '';
  let diffText = '';
  let untracked = { count: 0, text: '' };

  if (!packetText) {
    const insideGit = runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']);
    if (!insideGit || insideGit.trim() !== 'true') {
      console.error(`[review_with_codex] Target is not a Git repository and no --packet was provided: ${repoRoot}`);
      process.exit(1);
    }

    gitStatus = (runGit(repoRoot, ['status', '--short']) || '').trim();
    const hasHead = runGit(repoRoot, ['rev-parse', '--verify', 'HEAD']) !== null;
    const diffBaseArgs = opts.base ? [opts.base] : hasHead ? ['HEAD'] : [];

    if (diffBaseArgs.length > 0) {
      diffStat = (runGit(repoRoot, ['diff', ...diffBaseArgs, '--stat']) || '').trim();
      diffText = filterAndCapDiff(runGit(repoRoot, ['diff', ...diffBaseArgs]) || '', 45000);
    } else {
      const staged = runGit(repoRoot, ['diff', '--cached']) || '';
      const unstaged = runGit(repoRoot, ['diff']) || '';
      diffStat = [
        (runGit(repoRoot, ['diff', '--cached', '--stat']) || '').trim(),
        (runGit(repoRoot, ['diff', '--stat']) || '').trim()
      ]
        .filter(Boolean)
        .join('\n');
      diffText = filterAndCapDiff(`${staged}\n${unstaged}`, 45000);
    }
    untracked = collectUntrackedSnippets(repoRoot);
  }

  const prompt = buildReviewPrompt({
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
    untracked
  });

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          codexBin,
          repoRoot,
          model: model || '(codex-default)',
          effort,
          timeoutSec,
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
      process.exit(1);
    }

    const report = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').trim() : '';
    if (res.status !== 0) {
      const errTail = (res.stderr || res.stdout || '').trim().slice(-1500);
      console.error(`[review_with_codex] Codex exited with code ${res.status}:\n${errTail}`);
      process.exit(res.status || 1);
    }
    if (!report) {
      const errTail = (res.stderr || res.stdout || '').trim().slice(-1500);
      console.error(`[review_with_codex] Codex returned an empty review output.\n${errTail}`);
      process.exit(1);
    }

    process.stdout.write(`${report}\n`);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

main();
