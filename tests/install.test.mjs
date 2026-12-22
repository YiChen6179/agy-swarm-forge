import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALL_SCRIPT = path.join(REPO_ROOT, 'install.sh');
const FIND_GOLD_SCRIPT = path.join(REPO_ROOT, 'skills', 'arch-best-practices', 'scripts', 'find_gold_repos.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('install.sh supports copy mode, symlink mode, and argument validation', () => {
  const base = makeTempDir('swarm-forge-install-');
  const copyTarget = path.join(base, 'copied-plugin');
  const linkTarget = path.join(base, 'linked-plugin');
  try {
    const helpRes = spawnSync('bash', [INSTALL_SCRIPT, '--help'], { encoding: 'utf8' });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.match(helpRes.stdout, /Usage:/);

    const badRes = spawnSync('bash', [INSTALL_SCRIPT, '--unknown-flag'], { encoding: 'utf8' });
    assert.notEqual(badRes.status, 0);
    assert.match(badRes.stderr, /Unknown argument/);

    const copyRes = spawnSync('bash', [INSTALL_SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, SWARM_FORGE_TARGET_DIR: copyTarget }
    });
    assert.equal(copyRes.status, 0, copyRes.stderr);
    assert.equal(fs.existsSync(path.join(copyTarget, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(copyTarget, 'README.zh-CN.md')), true);
    assert.equal(fs.existsSync(path.join(copyTarget, 'LICENSE')), true);
    assert.equal(fs.lstatSync(copyTarget).isSymbolicLink(), false);

    const linkRes = spawnSync('bash', [INSTALL_SCRIPT, '--link'], {
      encoding: 'utf8',
      env: { ...process.env, SWARM_FORGE_TARGET_DIR: linkTarget }
    });
    assert.equal(linkRes.status, 0, linkRes.stderr);
    assert.equal(fs.lstatSync(linkTarget).isSymbolicLink(), true);
    assert.equal(fs.realpathSync(linkTarget), fs.realpathSync(REPO_ROOT));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('install.sh refuses to self-destruct when executed from inside the target directory', () => {
  const base = makeTempDir('swarm-forge-self-install-');
  const clonedDir = path.join(base, 'swarm-forge');
  try {
    // Copy plugin files + sentinel .git marker into clonedDir to simulate cloning directly into TARGET_DIR
    const initCopy = spawnSync('bash', [INSTALL_SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, SWARM_FORGE_TARGET_DIR: clonedDir }
    });
    assert.equal(initCopy.status, 0, initCopy.stderr);
    fs.copyFileSync(INSTALL_SCRIPT, path.join(clonedDir, 'install.sh'));
    fs.chmodSync(path.join(clonedDir, 'install.sh'), 0o755);
    fs.mkdirSync(path.join(clonedDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(clonedDir, '.git', 'SENTINEL'), 'keep-me');

    // In-place copy mode must succeed idempotently without deleting .git or files
    const selfCopy = spawnSync('bash', [path.join(clonedDir, 'install.sh')], {
      cwd: clonedDir,
      encoding: 'utf8',
      env: { ...process.env, SWARM_FORGE_TARGET_DIR: `${clonedDir}/` }
    });
    assert.equal(selfCopy.status, 0, selfCopy.stderr);
    assert.equal(fs.readFileSync(path.join(clonedDir, '.git', 'SENTINEL'), 'utf8'), 'keep-me');

    // In-place --link mode must refuse with non-zero exit without deleting the directory
    const selfLink = spawnSync('bash', [path.join(clonedDir, 'install.sh'), '--link'], {
      cwd: clonedDir,
      encoding: 'utf8',
      env: { ...process.env, SWARM_FORGE_TARGET_DIR: clonedDir }
    });
    assert.notEqual(selfLink.status, 0);
    assert.match(selfLink.stderr, /Refusing to replace/);
    assert.equal(fs.readFileSync(path.join(clonedDir, '.git', 'SENTINEL'), 'utf8'), 'keep-me');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('find_gold_repos.mjs supports --help and rejects malformed CLI flags offline', () => {
  const helpRes = spawnSync(process.execPath, [FIND_GOLD_SCRIPT, '--help'], { encoding: 'utf8' });
  assert.equal(helpRes.status, 0, helpRes.stderr);
  assert.match(helpRes.stdout, /--lang/);

  const badFlag = spawnSync(process.execPath, [FIND_GOLD_SCRIPT, '--bogus', 'redis'], { encoding: 'utf8' });
  assert.notEqual(badFlag.status, 0);
  assert.match(badFlag.stderr, /Unknown argument/);

  const missingLang = spawnSync(process.execPath, [FIND_GOLD_SCRIPT, '--lang'], { encoding: 'utf8' });
  assert.notEqual(missingLang.status, 0);
  assert.match(missingLang.stderr, /Missing value for --lang/);

  const badLimit = spawnSync(process.execPath, [FIND_GOLD_SCRIPT, 'redis', '--limit', 'abc'], { encoding: 'utf8' });
  assert.notEqual(badLimit.status, 0);
  assert.match(badLimit.stderr, /Invalid --limit/);
});
