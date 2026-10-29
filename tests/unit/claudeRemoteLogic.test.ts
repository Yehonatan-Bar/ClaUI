import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  parseRemoteControlResponse,
  pruneOldTimestamps,
  remoteSessionTitle,
  validateRemoteSessionUrl,
} from '../../src/extension/claude-remote/claudeRemoteLogic';

const SESSION_URL = 'https://claude.ai/code/session_017akgbEK2EVxTwzQSYZRk2F';

test('validateRemoteSessionUrl accepts claude.ai/code links', () => {
  assert.equal(validateRemoteSessionUrl(SESSION_URL), SESSION_URL);
  assert.equal(validateRemoteSessionUrl(`  ${SESSION_URL}  `), SESSION_URL);
  assert.equal(validateRemoteSessionUrl('https://claude.ai/code'), 'https://claude.ai/code');
});

test('validateRemoteSessionUrl rejects other hosts, schemes, credentials, ports, paths and non-strings', () => {
  assert.equal(validateRemoteSessionUrl('http://claude.ai/code/x'), null);
  assert.equal(validateRemoteSessionUrl('https://evil.com/code/x'), null);
  assert.equal(validateRemoteSessionUrl('https://claude.ai.evil.com/code/x'), null);
  assert.equal(validateRemoteSessionUrl('https://user:pw@claude.ai/code/x'), null);
  assert.equal(validateRemoteSessionUrl('https://claude.ai:8443/code/x'), null);
  assert.equal(validateRemoteSessionUrl('https://claude.ai/codexyz'), null);
  assert.equal(validateRemoteSessionUrl('https://claude.ai/settings'), null);
  assert.equal(validateRemoteSessionUrl('javascript:alert(1)'), null);
  assert.equal(validateRemoteSessionUrl(undefined), null);
  assert.equal(validateRemoteSessionUrl(42), null);
});

test('parseRemoteControlResponse reads the CLI success payload (as observed from CLI 2.1.285)', () => {
  const payload = {
    session_url: SESSION_URL,
    connect_url: 'https://claude.ai/code?environment=',
    environment_id: '',
    bridge_epoch: 1,
    bridge_session_id: 'cse_017akgbEK2EVxTwzQSYZRk2F',
  };
  assert.deepEqual(parseRemoteControlResponse(payload), {
    sessionUrl: SESSION_URL,
    bridgeSessionId: 'cse_017akgbEK2EVxTwzQSYZRk2F',
  });
});

test('parseRemoteControlResponse rejects missing ids and foreign links', () => {
  assert.equal(parseRemoteControlResponse(undefined), null);
  assert.equal(parseRemoteControlResponse({ session_url: SESSION_URL }), null);
  assert.equal(parseRemoteControlResponse({ session_url: 'https://evil.com/code/x', bridge_session_id: 'cse_1' }), null);
  assert.equal(parseRemoteControlResponse({ session_url: SESSION_URL, bridge_session_id: '   ' }), null);
});

test('remoteSessionTitle uses real tab names and skips default ones', () => {
  assert.equal(remoteSessionTitle('Fix login bug'), 'Fix login bug');
  assert.equal(remoteSessionTitle('  תיקון   באג  '), 'תיקון באג');
  assert.equal(remoteSessionTitle('ClaUi 3'), undefined);
  assert.equal(remoteSessionTitle(''), undefined);
  assert.equal(remoteSessionTitle(undefined), undefined);
  assert.equal(remoteSessionTitle('x'.repeat(200))?.length, 80);
});

test('pruneOldTimestamps keeps only the window', () => {
  assert.deepEqual(pruneOldTimestamps([100, 500, 900], 1000, 600), [500, 900]);
});
