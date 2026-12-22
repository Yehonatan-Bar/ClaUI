import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';

/**
 * Runs the real scripts/git-push.ps1 (the Git button's script) with Windows
 * PowerShell, exactly as MessageHandler.handleGitPush does, against a sandbox:
 * a local bare repo as "origin" and a working clone, both in a temp folder.
 */
const GIT_PUSH_SCRIPT = path.resolve(__dirname, '../../scripts/git-push.ps1');
const IS_WINDOWS = process.platform === 'win32';

/** Environment isolated from the user's git config, hooks and Codex vars. */
function buildSandboxEnv(sandboxRoot: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  const emptyGlobalConfig = path.join(sandboxRoot, 'empty.gitconfig');
  fs.writeFileSync(emptyGlobalConfig, '');
  return {
    ...env,
    GIT_CONFIG_GLOBAL: emptyGlobalConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Git Push Test',
    GIT_AUTHOR_EMAIL: 'git-push-test@example.invalid',
    GIT_COMMITTER_NAME: 'Git Push Test',
    GIT_COMMITTER_EMAIL: 'git-push-test@example.invalid',
    GIT_TERMINAL_PROMPT: '0',
  };
}

interface Sandbox {
  root: string;
  remoteDir: string;
  workDir: string;
  env: NodeJS.ProcessEnv;
  git: (cwd: string, ...gitArgs: string[]) => string;
  runScript: (message?: string) => SpawnSyncReturns<string>;
  cleanup: () => void;
}

/** origin (bare) + a clone on `main` with one pushed commit. */
function createSandbox(): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claui-git-push-script-'));
  const remoteDir = path.join(root, 'remote.git');
  const workDir = path.join(root, 'work');
  const env = buildSandboxEnv(root);

  const git = (cwd: string, ...gitArgs: string[]): string => {
    const result = spawnSync('git', gitArgs, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${gitArgs.join(' ')} failed: ${result.stderr}`);
    return result.stdout.trim();
  };

  git(root, 'init', '--bare', '-b', 'main', remoteDir);
  git(root, 'init', '-b', 'main', workDir);
  git(workDir, 'remote', 'add', 'origin', remoteDir);
  fs.writeFileSync(path.join(workDir, 'README.md'), 'first\n');
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '-m', 'initial');
  git(workDir, 'push', '-u', 'origin', 'main');

  const runScript = (message?: string): SpawnSyncReturns<string> => {
    const scriptArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', GIT_PUSH_SCRIPT];
    if (message !== undefined) scriptArgs.push('-Message', message);
    return spawnSync('powershell', scriptArgs, { cwd: workDir, env, encoding: 'utf8', timeout: 60000 });
  };

  const cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return { root, remoteDir, workDir, env, git, runScript, cleanup };
}

/** Windows PowerShell's ErrorRecord decoration must never reach the toast. */
function assertNoPowerShellNoise(output: string): void {
  assert.doesNotMatch(output, /NativeCommandError|CategoryInfo|FullyQualifiedErrorId|char:\d+/);
}

test('git-push.ps1: commits local changes and pushes them', { skip: !IS_WINDOWS && 'Windows PowerShell only' }, (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  fs.writeFileSync(path.join(sandbox.workDir, 'feature.txt'), 'new work\n');

  const result = sandbox.runScript('session name as message');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /All changes committed and pushed/);
  assert.match(result.stdout, /To .*remote\.git/, 'git output shows where the push went');
  assertNoPowerShellNoise(result.stdout);
  assert.equal(sandbox.git(sandbox.remoteDir, 'log', '-1', '--format=%s', 'main'), 'session name as message');
  assert.equal(sandbox.git(sandbox.remoteDir, 'rev-parse', 'main'), sandbox.git(sandbox.workDir, 'rev-parse', 'HEAD'));
});

test('git-push.ps1: with a clean tree still pushes commits and release tags made elsewhere (vsce publish)', { skip: !IS_WINDOWS && 'Windows PowerShell only' }, (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  // What `vsce publish patch` leaves behind: a version commit + an annotated tag, clean tree.
  fs.writeFileSync(path.join(sandbox.workDir, 'package.json'), '{ "version": "0.1.257" }\n');
  sandbox.git(sandbox.workDir, 'add', '-A');
  sandbox.git(sandbox.workDir, 'commit', '-m', '0.1.257');
  sandbox.git(sandbox.workDir, 'tag', '-a', 'v0.1.257', '-m', '0.1.257');

  const result = sandbox.runScript('unused message');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Nothing to commit/);
  assert.match(result.stdout, /Pushed commits that were not on the remote yet/);
  assertNoPowerShellNoise(result.stdout);
  assert.equal(sandbox.git(sandbox.remoteDir, 'log', '-1', '--format=%s', 'main'), '0.1.257');
  assert.equal(sandbox.git(sandbox.remoteDir, 'rev-parse', 'v0.1.257^{commit}'), sandbox.git(sandbox.workDir, 'rev-parse', 'HEAD'));
});

test('git-push.ps1: reports when there is nothing to commit or push', { skip: !IS_WINDOWS && 'Windows PowerShell only' }, (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);

  const result = sandbox.runScript('unused message');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Nothing to push - the remote already has everything/);
  assertNoPowerShellNoise(result.stdout);
});

test('git-push.ps1: publishes a branch that was never pushed and tracks it', { skip: !IS_WINDOWS && 'Windows PowerShell only' }, (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  sandbox.git(sandbox.workDir, 'switch', '-c', 'feature/new-tab');
  fs.writeFileSync(path.join(sandbox.workDir, 'tab.txt'), 'tab\n');

  const result = sandbox.runScript('new tab feature');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Pushing new branch 'feature\/new-tab' to origin/);
  assert.equal(sandbox.git(sandbox.remoteDir, 'log', '-1', '--format=%s', 'feature/new-tab'), 'new tab feature');
  assert.equal(sandbox.git(sandbox.workDir, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'), 'origin/feature/new-tab');
});

test('git-push.ps1: a rejected push fails with the real reason and no PowerShell noise', { skip: !IS_WINDOWS && 'Windows PowerShell only' }, (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  // The remote refuses every push, like GitHub's "permission denied".
  fs.writeFileSync(
    path.join(sandbox.remoteDir, 'hooks', 'pre-receive'),
    '#!/bin/sh\necho "blocked by test hook" >&2\nexit 1\n',
  );
  fs.writeFileSync(path.join(sandbox.workDir, 'feature.txt'), 'new work\n');

  const result = sandbox.runScript('will be rejected');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /git-push failed: git push failed \(exit 1\)/);
  assert.match(result.stderr, /blocked by test hook/);
  assert.match(result.stderr, /\[remote rejected\]/);
  assertNoPowerShellNoise(result.stderr);
  // The commit was made locally; only the push was refused.
  assert.equal(sandbox.git(sandbox.workDir, 'log', '-1', '--format=%s'), 'will be rejected');
});
