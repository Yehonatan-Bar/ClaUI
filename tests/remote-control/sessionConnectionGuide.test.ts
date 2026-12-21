import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  buildSessionConnectionInfo,
  pickInstanceSelector,
  pickTabSelector,
  type SessionConnectionFacts,
} from '../../src/remote-control-shared/sessionConnectionGuide';
import {
  sessionConnectionInfoMessage,
  setSessionConnectionInfoBuilder,
} from '../../src/extension/remote-control/sessionConnectionInfoProvider';

/** A realistic tab: Hebrew name, Windows paths with spaces. */
function facts(overrides: Partial<SessionConnectionFacts> = {}): SessionConnectionFacts {
  return {
    mode: 'auto',
    serving: false,
    instanceId: 'a2953a14137e8613',
    workspaceName: 'Bakara-Agents',
    workspaceFolders: ['c:\\projects\\Bakara-Agents'],
    tabId: 'tab-22',
    tabNumber: 22,
    tabName: 'שיפור מחשבון אגרה',
    tabNameIsAmbiguous: false,
    provider: 'claude',
    model: 'claude-mythos-5-2',
    sessionId: '081b66cb-84c5-4723-8a96-ee52c409ea96',
    nodeCommand: 'C:\\Program Files\\nodejs\\node.exe',
    mcpLauncher: 'C:\\Users\\me\\.claui\\remote-control\\bin\\claui-mcp.js',
    cliLauncher: 'C:\\Users\\me\\.claui\\remote-control\\bin\\claui.js',
    connectDoc: 'C:\\Users\\me\\.claui\\remote-control\\CONNECT.md',
    ...overrides,
  };
}

test('session guide: selectors prefer the workspace folder and the tab name', () => {
  assert.equal(pickInstanceSelector(facts()), 'c:\\projects\\Bakara-Agents');
  assert.equal(pickInstanceSelector(facts({ workspaceFolders: [] })), 'a2953a14137e8613');
  assert.equal(pickTabSelector(facts()), 'שיפור מחשבון אגרה');
  assert.equal(pickTabSelector(facts({ tabNameIsAmbiguous: true })), 'tab-22');
  assert.equal(pickTabSelector(facts({ tabName: '   ' })), 'tab-22');
});

test('session guide: contains the target, valid tool-call JSON and quoted CLI paths', () => {
  const info = buildSessionConnectionInfo(facts());
  assert.equal(info.instanceSelector, 'c:\\projects\\Bakara-Agents');
  assert.equal(info.tabSelector, 'שיפור מחשבון אגרה');
  const guide = info.guide;
  assert.match(guide, /081b66cb-84c5-4723-8a96-ee52c409ea96/);
  assert.match(guide, /tab-22, number 22/);
  assert.match(guide, /claude \/ claude-mythos-5-2/);
  // Tool arguments are real JSON (backslashes escaped, Hebrew kept readable).
  const selectLine = guide.split('\n').find((line) => line.startsWith('- select_instance '));
  assert.ok(selectLine);
  assert.deepEqual(JSON.parse(selectLine.slice('- select_instance '.length)), { instance: 'c:\\projects\\Bakara-Agents' });
  const sendLine = guide.split('\n').find((line) => line.startsWith('- send_message '));
  assert.ok(sendLine);
  assert.equal(JSON.parse(sendLine.slice('- send_message '.length)).tabId, 'שיפור מחשבון אגרה');
  // Paths with spaces are quoted for the shell.
  assert.ok(guide.includes('"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\me\\.claui\\remote-control\\bin\\claui.js" register'));
  assert.ok(guide.includes('--tab 22'));
  // The MCP config line is valid JSON with the launcher.
  const mcpLine = guide.split('\n').find((line) => line.startsWith('- Any MCP client: '));
  assert.ok(mcpLine);
  const mcpConfig = JSON.parse(mcpLine.slice('- Any MCP client: '.length));
  assert.deepEqual(mcpConfig.mcpServers.claui.args, ['C:\\Users\\me\\.claui\\remote-control\\bin\\claui-mcp.js']);
  assert.equal(mcpConfig.mcpServers.claui.env, undefined);
  // Resume fallback and no off-warning in auto mode.
  assert.match(guide, /resume_session \{"sessionId":"081b66cb/);
  assert.doesNotMatch(guide, /Remote Control is OFF/);
  // The guide never carries the access token.
  assert.doesNotMatch(guide, /token/i);
});

test('session guide: mode off warns, no session skips resume, Electron fallback adds env', () => {
  const offGuide = buildSessionConnectionInfo(facts({ mode: 'off' })).guide;
  assert.match(offGuide, /Remote Control is OFF/);

  const freshGuide = buildSessionConnectionInfo(facts({ sessionId: null })).guide;
  assert.match(freshGuide, /Session id: \(not started yet\)/);
  assert.doesNotMatch(freshGuide, /resume_session/);

  const electron = buildSessionConnectionInfo(facts({
    nodeCommand: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
    nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
  })).guide;
  assert.match(electron, /set ELECTRON_RUN_AS_NODE=1/);
  const mcpLine = electron.split('\n').find((line) => line.startsWith('- Any MCP client: '));
  assert.ok(mcpLine);
  assert.deepEqual(JSON.parse(mcpLine.slice('- Any MCP client: '.length)).mcpServers.claui.env, { ELECTRON_RUN_AS_NODE: '1' });
});

test('session guide: ambiguous tab name is addressed by id', () => {
  const info = buildSessionConnectionInfo(facts({ tabNameIsAmbiguous: true }));
  assert.equal(info.tabSelector, 'tab-22');
  assert.match(info.guide, /another tab has the same name/);
  assert.match(info.guide, /get_tab \{"tabId":"tab-22"\}/);
});

test('session connection provider: no builder, unknown tab, failing builder, success', () => {
  setSessionConnectionInfoBuilder(null);
  const missing = sessionConnectionInfoMessage('tab-1');
  assert.equal(missing.info, null);
  assert.match(missing.error ?? '', /not available/);

  setSessionConnectionInfoBuilder(() => null);
  assert.match(sessionConnectionInfoMessage('tab-9').error ?? '', /not known/);

  setSessionConnectionInfoBuilder(() => {
    throw new Error('boom');
  });
  assert.match(sessionConnectionInfoMessage('tab-1').error ?? '', /boom/);

  setSessionConnectionInfoBuilder((tabId) => buildSessionConnectionInfo(facts({ tabId })));
  const ok = sessionConnectionInfoMessage('tab-5');
  assert.equal(ok.type, 'sessionConnectionInfo');
  assert.equal(ok.info?.tabId, 'tab-5');
  assert.equal(ok.error, undefined);
  setSessionConnectionInfoBuilder(null);
});
