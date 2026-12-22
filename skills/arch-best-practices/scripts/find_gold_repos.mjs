#!/usr/bin/env node
/**
 * find_gold_repos.mjs
 * Queries GitHub API for high-signal, actively maintained production repositories
 * while filtering out awesome-lists, tutorials, demos, starters, and stale repos.
 * Usage: node find_gold_repos.mjs "<keywords>" [--lang <Lang> | --lang=<Lang>] [--limit <1-15> | --limit=<1-15>]
 */

const USAGE = 'Usage: node find_gold_repos.mjs "<domain or pattern keywords>" [--lang <Language> | --lang=<Language>] [--limit <1-15> | --limit=<1-15>]';

const args = process.argv.slice(2);
const queryParts = [];
let lang = '';
let limit = 6;
let endOfOptions = false;

function parseLimit(raw) {
  const num = Number(raw);
  if (!raw || !Number.isFinite(num) || !Number.isInteger(num) || num < 1) {
    console.error(`[find_gold_repos] Invalid --limit value: ${raw}`);
    process.exit(1);
  }
  return Math.max(1, Math.min(15, num));
}

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (endOfOptions) {
    queryParts.push(arg);
    continue;
  }
  if (arg === '--') {
    endOfOptions = true;
  } else if (arg === '--help' || arg === '-h') {
    console.log(USAGE);
    process.exit(0);
  } else if (arg.startsWith('--lang=')) {
    lang = arg.slice('--lang='.length).trim();
    if (!lang) {
      console.error('[find_gold_repos] Missing value for --lang');
      process.exit(1);
    }
  } else if (arg === '--lang') {
    const next = args[i + 1];
    if (!next || next.startsWith('-')) {
      console.error('[find_gold_repos] Missing value for --lang');
      process.exit(1);
    }
    lang = next.trim();
    i++;
  } else if (arg.startsWith('--limit=')) {
    limit = parseLimit(arg.slice('--limit='.length).trim());
  } else if (arg === '--limit') {
    const next = args[i + 1];
    if (!next || next.startsWith('-')) {
      console.error('[find_gold_repos] Missing value for --limit');
      process.exit(1);
    }
    limit = parseLimit(next.trim());
    i++;
  } else if (arg.startsWith('-')) {
    console.error(`[find_gold_repos] Unknown argument: ${arg}`);
    console.error(USAGE);
    process.exit(1);
  } else {
    queryParts.push(arg);
  }
}

const rawQuery = queryParts.join(' ').trim();
if (!rawQuery) {
  console.error(USAGE);
  process.exit(1);
}

function resolveGitHubToken() {
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_ACCESS_TOKEN']) {
    if (process.env[key]) return process.env[key].trim();
  }
  return '';
}

const token = resolveGitHubToken();
const headers = {
  'Accept': 'application/vnd.github+json',
  'User-Agent': 'agy-swarm-forge-gold-miner/2.0'
};
if (token) headers['Authorization'] = `Bearer ${token}`;

// Cutoff: active push within last 14 months
const cutoffDate = new Date(Date.now() - 425 * 24 * 3600 * 1000).toISOString().slice(0, 10);

const SLOP_NAME_RE = /(^awesome-|-awesome$|-tutorial|-demo$|-starter$|-boilerplate$|leetcode|interview-questions|cheatsheet|roadmap|hello-world|todo-app|clone$)/i;
const SLOP_DESC_RE = /\b(awesome list|curated list|tutorial series|youtube tutorial|udemy|bootcamp|homework|my first|practice repo)\b/i;

const KNOWN_GOLD_ORGS = new Set([
  // Java / JVM
  'spring-projects', 'apache', 'netflix', 'square', 'netty', 'google',
  // Go / Cloud-Native
  'golang', 'kubernetes', 'hashicorp', 'prometheus', 'etcd-io', 'grpc',
  // Python
  'tiangolo', 'pydantic', 'sqlalchemy', 'astral-sh', 'psf', 'django',
  // Rust / Systems
  'tokio-rs', 'serde-rs', 'hyperium', 'rust-lang', 'tikv',
  // C / C++
  'llvm', 'abseil', 'fmtlib', 'nlohmann', 'facebook', 'protocolbuffers', 'libuv',
  // TypeScript / Web
  'vercel', 'cloudflare', 'honojs', 'drizzle-team', 'TanStack', 'vitest-dev', 'supabase', 'fastify'
]);

async function ghGet(url) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
  }
  return res.json();
}

async function main() {
  const langClause = lang ? ` language:${lang}` : '';
  const q = `${rawQuery}${langClause} stars:>=150 pushed:>=${cutoffDate} archived:false`;
  const searchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=25`;

  const data = await ghGet(searchUrl);
  const candidates = [];

  for (const repo of data.items || []) {
    if (repo.fork || repo.archived || repo.disabled) continue;
    if (SLOP_NAME_RE.test(repo.name)) continue;
    if (SLOP_DESC_RE.test(repo.description || '')) continue;
    if ((repo.size || 0) < 80) continue; // Tiny empty shells

    const owner = repo.owner?.login || '';
    const daysSincePush = Math.max(1, (Date.now() - new Date(repo.pushed_at).getTime()) / 86400000);
    const recencyBoost = daysSincePush <= 30 ? 1.25 : daysSincePush <= 120 ? 1.1 : 1.0;
    const orgBoost = KNOWN_GOLD_ORGS.has(owner) ? 1.4 : 1.0;
    const issueSignal = repo.has_issues && repo.open_issues_count > 0 ? 1.05 : 0.95;

    const qualityScore = Math.round(Math.log10((repo.stargazers_count || 10) + 1) * 25 * recencyBoost * orgBoost * issueSignal);

    candidates.push({
      fullName: repo.full_name,
      url: repo.html_url,
      stars: repo.stargazers_count,
      language: repo.language || null,
      pushedAt: repo.pushed_at?.slice(0, 10),
      defaultBranch: repo.default_branch,
      topics: (repo.topics || []).slice(0, 6),
      description: repo.description || '',
      qualityScore
    });
  }

  candidates.sort((a, b) => b.qualityScore - a.qualityScore || b.stars - a.stars);
  const top = candidates.slice(0, limit);

  // If authenticated, also try fetching up to 5 concrete matching source file paths across top repos
  let codeHits = [];
  if (token && top.length > 0) {
    try {
      const repoScope = top.slice(0, 3).map(r => `repo:${r.fullName}`).join(' ');
      const codeQ = `${rawQuery} ${repoScope}${langClause}`;
      const codeUrl = `https://api.github.com/search/code?q=${encodeURIComponent(codeQ)}&per_page=6`;
      const codeData = await ghGet(codeUrl);
      codeHits = (codeData.items || []).map(item => ({
        repo: item.repository?.full_name,
        path: item.path,
        htmlUrl: item.html_url
      }));
    } catch {
      // Code search is optional enhancement; ignore rate-limit or query syntax errors
    }
  }

  console.log(JSON.stringify({
    query: rawQuery,
    language: lang || 'any',
    authenticated: Boolean(token),
    totalFiltered: top.length,
    repositories: top,
    directSourceFiles: codeHits
  }, null, 2));
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: String(err.message || err) }));
  process.exit(1);
});
