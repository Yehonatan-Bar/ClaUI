import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { planModelSwitch, type ModelSwitchState } from '../../src/extension/session/modelSwitchPlan';

const PARENT = '5e8f1656-4830-423c-83f5-3ffa17416ce8';
const OTHER = 'a0f056a4-8096-4550-84ec-fcc25adf7ef7';

function plan(overrides: Partial<ModelSwitchState>) {
  return planModelSwitch({
    providerBoundaryCrossed: false,
    asleep: false,
    pendingResumeSessionId: null,
    currentSessionId: null,
    origin: null,
    isRunning: false,
    ...overrides,
  });
}

const fresh = { resumeSessionId: null, fork: false, promptSent: false };
const resumed = { resumeSessionId: PARENT, fork: false, promptSent: false };
const forked = { resumeSessionId: PARENT, fork: true, promptSent: false };

test('restored tab, nothing sent yet: the conversation is resumed (the reported bug)', () => {
  // Window reload restores the tab, the user picks another model before typing.
  assert.deepEqual(plan({ origin: resumed, currentSessionId: PARENT, isRunning: true }), {
    kind: 'resume',
    sessionId: PARENT,
  });
});

test('restored tab whose id was not seeded yet: resumes the id it was started with', () => {
  assert.deepEqual(plan({ origin: resumed, isRunning: true }), { kind: 'resume', sessionId: PARENT });
});

test('new tab, nothing sent yet: starts fresh', () => {
  assert.deepEqual(plan({}), { kind: 'fresh' });
  assert.deepEqual(plan({ origin: fresh, isRunning: true }), { kind: 'fresh' });
});

test('new tab whose runtime reports an id at startup (bridge, Happy): still fresh', () => {
  assert.deepEqual(plan({ origin: fresh, currentSessionId: OTHER, isRunning: true }), { kind: 'fresh' });
});

test('mid-conversation: resumes, whether or not auto-naming ran', () => {
  assert.deepEqual(
    plan({ origin: { ...fresh, promptSent: true }, currentSessionId: OTHER, isRunning: true }),
    { kind: 'resume', sessionId: OTHER },
  );
});

test('conversation of a CLI that exited is resumed', () => {
  assert.deepEqual(plan({ origin: { ...fresh, promptSent: true }, currentSessionId: OTHER }), {
    kind: 'resume',
    sessionId: OTHER,
  });
});

test('unused fork: forks the same parent again', () => {
  assert.deepEqual(plan({ origin: forked, isRunning: true }), { kind: 'fork', sessionId: PARENT });
});

test('used fork: resumes its own id and never falls back to the parent', () => {
  const usedFork = { ...forked, promptSent: true };
  assert.deepEqual(plan({ origin: usedFork, currentSessionId: OTHER, isRunning: true }), {
    kind: 'resume',
    sessionId: OTHER,
  });
  assert.deepEqual(plan({ origin: usedFork, isRunning: true }), { kind: 'unavailable' });
});

test('first prompt sent but no id reported yet: no restart that would lose it', () => {
  assert.deepEqual(plan({ origin: { ...fresh, promptSent: true }, isRunning: true }), { kind: 'unavailable' });
});

test('session the user stopped is not started again', () => {
  assert.deepEqual(plan({ origin: resumed }), { kind: 'unavailable' });
});

test('sleeping tab with its chat on screen resumes now; an unloaded one waits for the wake-up', () => {
  const sleeping = { origin: { ...fresh, promptSent: true }, pendingResumeSessionId: PARENT, currentSessionId: PARENT };
  assert.deepEqual(plan(sleeping), { kind: 'resume', sessionId: PARENT });
  assert.deepEqual(plan({ ...sleeping, asleep: true }), { kind: 'on-wake' });
  assert.deepEqual(plan({ pendingResumeSessionId: PARENT, currentSessionId: PARENT, asleep: true }), {
    kind: 'on-wake',
  });
});

test('restored tab that is just waking (id seeded, CLI never started) resumes', () => {
  assert.deepEqual(plan({ currentSessionId: PARENT }), { kind: 'resume', sessionId: PARENT });
});

test('switching to another provider always starts fresh', () => {
  assert.deepEqual(
    plan({ providerBoundaryCrossed: true, origin: resumed, currentSessionId: PARENT, isRunning: true }),
    { kind: 'fresh' },
  );
});
