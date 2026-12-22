import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const HOOK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'session_start.sh');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runHook(payload, env = process.env) {
  const res = spawnSync('sh', [HOOK_SCRIPT], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env
  });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout.trim());
}

test('covers all 5 workspace states including polyglot subdirectory detection without root manifest', () => {
  const base = makeTempDir('swarm-forge-hook-states-');
  try {
    // 1. Empty dir -> {}
    const emptyWs = path.join(base, 'empty');
    fs.mkdirSync(emptyWs);
    assert.deepEqual(runHook({ workspacePaths: [emptyWs] }), {});

    // 2. Polyglot subdirectory manifest without root manifest -> uninitialized warning
    const polyWs = path.join(base, 'poly');
    fs.mkdirSync(path.join(polyWs, 'services', 'billing'), { recursive: true });
    fs.writeFileSync(path.join(polyWs, 'services', 'billing', 'go.mod'), 'module billing\n');
    let out = runHook({ workspacePaths: [polyWs] });
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Repo uninitialized/);

    // 3. Profile only (forge.json without wiki)
    const forgeOnlyWs = path.join(base, 'forge-only');
    fs.mkdirSync(path.join(forgeOnlyWs, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(forgeOnlyWs, '.agents', 'forge.json'), '{}');
    out = runHook({ workspacePaths: [forgeOnlyWs] });
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /without \.agents\/wiki\/INDEX\.md/);

    // 4. Legacy wiki only (INDEX.md without forge.json)
    const wikiOnlyWs = path.join(base, 'wiki-only');
    fs.mkdirSync(path.join(wikiOnlyWs, '.agents', 'wiki'), { recursive: true });
    fs.writeFileSync(path.join(wikiOnlyWs, '.agents', 'wiki', 'INDEX.md'), '# Index\n');
    out = runHook({ workspacePaths: [wikiOnlyWs] });
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Legacy wiki/);

    // 5. Initialized workspace (both forge.json and INDEX.md)
    const readyWs = path.join(base, 'ready');
    fs.mkdirSync(path.join(readyWs, '.agents', 'wiki'), { recursive: true });
    fs.writeFileSync(path.join(readyWs, '.agents', 'forge.json'), '{}');
    fs.writeFileSync(path.join(readyWs, '.agents', 'wiki', 'INDEX.md'), '# Index\n');
    out = runHook({ workspacePaths: [readyWs] });
    const msg = out.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, /Profile: \.agents\/forge\.json/);
    assert.equal(msg.includes('_generated'), false);

    // 6. Multiple workspaces reported together with workspace basename tags
    out = runHook({ workspacePaths: [readyWs, polyWs] });
    const multiMsg = out.injectSteps[0].systemMessage.systemMessage;
    assert.match(multiMsg, /\[Swarm Forge · ready\]/);
    assert.match(multiMsg, /\[Swarm Forge · poly\]/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('falls back cleanly to node when neither jq nor python3 is available on PATH', () => {
  const base = makeTempDir('swarm-forge-hook-node-');
  const minBin = path.join(base, 'bin');
  const ws = path.join(base, 'my-go-app');
  try {
    fs.mkdirSync(minBin, { recursive: true });
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'go.mod'), 'module example.com/app\n');

    for (const tool of ['sh', 'cat', 'basename']) {
      const resolved = execFileSync('which', [tool], { encoding: 'utf8' }).trim();
      fs.symlinkSync(resolved, path.join(minBin, tool));
    }
    fs.symlinkSync(process.execPath, path.join(minBin, 'node'));

    const res = spawnSync(path.join(minBin, 'sh'), [HOOK_SCRIPT], {
      input: JSON.stringify({ cwd: ws }),
      encoding: 'utf8',
      env: { PATH: minBin }
    });
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout.trim());
    assert.match(parsed.injectSteps[0].systemMessage.systemMessage, /Repo uninitialized/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
