import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';
import { repairGitConfigEnv } from '../../src/extension/process/gitConfigEnv';

/**
 * The exact shape that reached the extension host when VS Code was launched
 * from the Codex desktop app: 10 entries promised, the two empty
 * `credential.<url>.helper` resets (indexes 0 and 5) dropped on the way.
 */
function codexShapedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: '10', PATH: 'C:\\Windows' };
  for (const host of ['chatgpt.com', 'chatgpt-staging.com']) {
    const base = host === 'chatgpt.com' ? 0 : 5;
    const prefix = `https://${host}/backend-api/codex/sites/git/`;
    env[`GIT_CONFIG_KEY_${base}`] = `credential.${prefix}.helper`;
    env[`GIT_CONFIG_KEY_${base + 1}`] = `credential.${prefix}.helper`;
    env[`GIT_CONFIG_VALUE_${base + 1}`] = "!exec 'C:\\codex.exe' git-credential";
    env[`GIT_CONFIG_KEY_${base + 2}`] = `credential.${prefix}.useHttpPath`;
    env[`GIT_CONFIG_VALUE_${base + 2}`] = 'true';
    env[`GIT_CONFIG_KEY_${base + 3}`] = `http.${prefix}.proactiveAuth`;
    env[`GIT_CONFIG_VALUE_${base + 3}`] = 'auto';
    env[`GIT_CONFIG_KEY_${base + 4}`] = `http.${prefix}.followRedirects`;
    env[`GIT_CONFIG_VALUE_${base + 4}`] = 'false';
  }
  return env;
}

test('git env: restores the empty values dropped from a Codex-launched VS Code', () => {
  const env = codexShapedEnv();
  const untouchedBefore = { ...env };

  assert.deepEqual(repairGitConfigEnv(env), ['GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_5']);
  assert.equal(env.GIT_CONFIG_VALUE_0, '');
  assert.equal(env.GIT_CONFIG_VALUE_5, '');
  // Everything that was already there is unchanged.
  for (const [name, value] of Object.entries(untouchedBefore)) {
    assert.equal(env[name], value, name);
  }
});

test('git env: a second repair changes nothing', () => {
  const env = codexShapedEnv();
  repairGitConfigEnv(env);
  const afterFirstRepair = { ...env };
  assert.deepEqual(repairGitConfigEnv(env), []);
  assert.deepEqual(env, afterFirstRepair);
});

test('git env: no GIT_CONFIG_COUNT, or a bogus one, means no change', () => {
  for (const count of [undefined, '', 'abc', '-1', '2x', '1.5']) {
    const env: NodeJS.ProcessEnv = { GIT_CONFIG_KEY_0: 'core.editor' };
    if (count !== undefined) env.GIT_CONFIG_COUNT = count;
    const before = { ...env };
    assert.deepEqual(repairGitConfigEnv(env), [], `count=${String(count)}`);
    assert.deepEqual(env, before, `count=${String(count)}`);
  }
});

test('git env: a complete set is left alone, including real empty values', () => {
  const env: NodeJS.ProcessEnv = {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'core.autocrlf',
    GIT_CONFIG_VALUE_1: 'true',
  };
  const before = { ...env };
  assert.deepEqual(repairGitConfigEnv(env), []);
  assert.deepEqual(env, before);
});

test('git env: no value is invented for a missing key', () => {
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'core.autocrlf' };
  assert.deepEqual(repairGitConfigEnv(env), ['GIT_CONFIG_VALUE_1']);
  assert.equal(env.GIT_CONFIG_VALUE_0, undefined);
  assert.equal(env.GIT_CONFIG_VALUE_1, '');
});

/**
 * End to end, on the real process environment: the repair only helps if an
 * empty value written to process.env actually reaches git, including through
 * the shells ClaUi uses (cmd for `shell: true` CLI spawns, Windows PowerShell
 * for the git push script).
 */
test('git env: repaired process.env makes real git work again', (t) => {
  if (spawnSync('git', ['--version']).error) {
    t.skip('git is not on PATH');
    return;
  }

  // Take full control of GIT_CONFIG_* for this test and restore it afterwards
  // (the shell running the tests may itself carry a Codex-injected set).
  const savedGitConfigVars: Record<string, string | undefined> = {};
  for (const name of Object.keys(process.env)) {
    if (name.toUpperCase().startsWith('GIT_CONFIG_')) {
      savedGitConfigVars[name] = process.env[name];
      delete process.env[name];
    }
  }
  t.after(() => {
    for (const name of Object.keys(process.env)) {
      if (name.toUpperCase().startsWith('GIT_CONFIG_')) delete process.env[name];
    }
    Object.assign(process.env, savedGitConfigVars);
  });

  // Same shape as the Codex set: an empty reset entry (dropped) + a real one.
  process.env.GIT_CONFIG_COUNT = '2';
  process.env.GIT_CONFIG_KEY_0 = 'claui.envtest.reset';
  process.env.GIT_CONFIG_KEY_1 = 'claui.envtest.value';
  process.env.GIT_CONFIG_VALUE_1 = 'reached-git';

  const readValue = (viaShell: 'none' | 'cmd' | 'powershell') => {
    const spawnOptions = { cwd: os.tmpdir(), encoding: 'utf8' as const };
    if (viaShell === 'powershell') {
      return spawnSync('powershell', ['-NoProfile', '-Command', 'git config --get claui.envtest.value; exit $LASTEXITCODE'], spawnOptions);
    }
    return spawnSync('git', ['config', '--get', 'claui.envtest.value'], { ...spawnOptions, shell: viaShell === 'cmd' });
  };

  const broken = readValue('none');
  assert.equal(broken.status, 128, 'git must reject the broken set');
  assert.match(broken.stderr, /missing config value GIT_CONFIG_VALUE_0/);

  assert.deepEqual(repairGitConfigEnv(process.env), ['GIT_CONFIG_VALUE_0']);

  const shells: Array<'none' | 'cmd' | 'powershell'> = process.platform === 'win32' ? ['none', 'cmd', 'powershell'] : ['none'];
  for (const viaShell of shells) {
    const repaired = readValue(viaShell);
    assert.equal(repaired.status, 0, `via ${viaShell}: ${repaired.stderr}`);
    assert.equal(repaired.stdout.trim(), 'reached-git', `via ${viaShell}`);
  }
});
