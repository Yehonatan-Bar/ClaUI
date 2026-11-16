import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { resolveTabSpawnModel, restorableTabModel } from '../../src/extension/session/tabSpawnModel';

const isBridge = (value: string) => value.startsWith('bridge:');

test('resolveTabSpawnModel: an explicit model always wins', () => {
  assert.equal(
    resolveTabSpawnModel({
      explicitModel: 'claude-opus-5-5',
      selectedModel: 'claude-sonnet-5-5',
      currentModel: 'claude-fable-5-2',
      isResume: true,
    }),
    'claude-opus-5-5',
  );
});

test('resolveTabSpawnModel: deep-wake resume uses the tab pick, not the running/global model', () => {
  // The reported bug: tab picked Sonnet, global default later became Fable.
  // The resume passes no model and must stay on the tab's Sonnet.
  assert.equal(
    resolveTabSpawnModel({
      selectedModel: 'claude-sonnet-5-5',
      currentModel: 'claude-fable-5-2',
      isResume: true,
    }),
    'claude-sonnet-5-5',
  );
});

test('resolveTabSpawnModel: an empty explicit model does not override the tab pick', () => {
  assert.equal(
    resolveTabSpawnModel({
      explicitModel: '',
      selectedModel: 'claude-sonnet-5-5',
      currentModel: '',
      isResume: false,
    }),
    'claude-sonnet-5-5',
  );
});

test('resolveTabSpawnModel: Default tab resume keeps the model the session was running', () => {
  assert.equal(
    resolveTabSpawnModel({ selectedModel: '', currentModel: 'claude-opus-4-8', isResume: true }),
    'claude-opus-4-8',
  );
});

test('resolveTabSpawnModel: Default tab fresh start ignores the previous session model', () => {
  assert.equal(
    resolveTabSpawnModel({ selectedModel: '', currentModel: 'claude-opus-4-8', isResume: false }),
    undefined,
  );
});

test('resolveTabSpawnModel: nothing known falls back to the configured default (undefined)', () => {
  assert.equal(resolveTabSpawnModel({ selectedModel: '', currentModel: '', isResume: true }), undefined);
});

test('restorableTabModel: restores an explicit Claude model id', () => {
  assert.equal(restorableTabModel('claude-sonnet-5-5', isBridge), 'claude-sonnet-5-5');
});

test('restorableTabModel: keeps the seed for Default, missing and bridge values', () => {
  assert.equal(restorableTabModel('', isBridge), undefined);
  assert.equal(restorableTabModel(undefined, isBridge), undefined);
  assert.equal(restorableTabModel('bridge:grok/grok-5', isBridge), undefined);
});
