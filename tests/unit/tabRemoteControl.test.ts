import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  MAX_RECOVERIES,
  RECOVERY_DELAY_MS,
  TabRemoteControl,
  type RemoteControlRequest,
  type TabRemoteControlPorts,
} from '../../src/extension/claude-remote/tabRemoteControl';
import type { ClaudeRemoteStateMessage } from '../../src/extension/types/webview-messages';

const URL_A = 'https://claude.ai/code/session_A';
const URL_B = 'https://claude.ai/code/session_B';

function reply(url: string, bridgeSessionId: string) {
  return { session_url: url, connect_url: 'https://claude.ai/code?environment=', environment_id: '', bridge_epoch: 1, bridge_session_id: bridgeSessionId };
}

interface SentRequest {
  generation: number;
  request: RemoteControlRequest;
  resolve: (value: Record<string, unknown> | undefined) => void;
  reject: (err: Error) => void;
}

/** Fake tab: a CLI process with generations, manual timers, recorded requests and states. */
function createHarness(options: { consent?: boolean; unsupported?: string | null; ensureFails?: Error } = {}) {
  const sent: SentRequest[] = [];
  const states: ClaudeRemoteStateMessage[] = [];
  const timers: Array<{ at: number; callback: () => void; cancelled: boolean }> = [];
  let clock = 0;
  let generation = 0;
  let consentAsked = 0;
  let ensureCalls = 0;
  const tab = {
    unsupported: options.unsupported ?? null as string | null,
    conversationId: 'conv-1' as string | null,
    accountKey: 'default',
    title: 'Fix login bug' as string | undefined,
    running: false,
    resumeOnEnsure: 'conv-1' as string | null,
  };

  // eslint-disable-next-line prefer-const
  let remote: TabRemoteControl;

  const spawn = (resumeSessionId: string | null, fork = false) => {
    generation++;
    tab.running = true;
    remote.handleProcessStarted({ generation, resumeSessionId, fork });
    return generation;
  };
  const end = (reason: 'stopped' | 'exited') => {
    tab.running = false;
    remote.handleProcessEnded({ generation, sessionId: tab.conversationId, reason });
  };

  const ports: TabRemoteControlPorts = {
    unsupportedReason: () => tab.unsupported,
    ensureProcessRunning: async () => {
      ensureCalls++;
      if (options.ensureFails) throw options.ensureFails;
      spawn(tab.resumeOnEnsure);
    },
    conversationId: () => tab.conversationId,
    accountKey: () => tab.accountKey,
    sessionTitle: () => tab.title,
    sendRemoteControl: (gen, request) =>
      new Promise((resolve, reject) => {
        sent.push({ generation: gen, request, resolve, reject });
      }),
    confirmFirstUse: async () => {
      consentAsked++;
      return options.consent ?? true;
    },
    setTimer: (ms, callback) => {
      const timer = { at: clock + ms, callback, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    now: () => clock,
    publish: (state) => states.push(state),
    log: () => {},
  };
  remote = new TabRemoteControl(ports);

  const advance = (ms: number) => {
    clock += ms;
    for (const timer of timers) {
      if (!timer.cancelled && timer.at <= clock) {
        timer.cancelled = true;
        timer.callback();
      }
    }
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const last = () => remote.getSnapshot();

  return {
    remote, tab, sent, states, spawn, end, advance, flush, last,
    get consentAsked() { return consentAsked; },
    get ensureCalls() { return ensureCalls; },
  };
}

/** Enable on a running process and complete the connect with session A. */
async function connectA(h: ReturnType<typeof createHarness>) {
  if (!h.tab.running) h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.sent[h.sent.length - 1].resolve(reply(URL_A, 'cse_A'));
  await h.flush();
}

test('starts off and supported', () => {
  const h = createHarness();
  assert.deepEqual(h.last(), { type: 'claudeRemoteState', supported: true, status: 'off', sessionUrl: null, error: null });
});

test('enable asks for consent, sends one request and shows the link when connected', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  assert.equal(h.consentAsked, 1);
  assert.equal(h.last().status, 'connecting');
  await h.flush();
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].request, { enabled: true, keep_session_on_exit: true, name: 'Fix login bug' });
  h.sent[0].resolve(reply(URL_A, 'cse_A'));
  await h.flush();
  assert.equal(h.last().status, 'connected');
  assert.equal(h.last().sessionUrl, URL_A);
  assert.equal(h.remote.getSessionUrl(), URL_A);
  assert.equal(h.remote.isActive(), true);
});

test('declined consent changes nothing', async () => {
  const h = createHarness({ consent: false });
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent.length, 0);
  assert.equal(h.last().status, 'off');
});

test('unsupported tabs report the reason and send nothing', async () => {
  const h = createHarness({ unsupported: 'Claude Code models only' });
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent.length, 0);
  assert.equal(h.last().supported, false);
  assert.equal(h.last().status, 'error');
  assert.equal(h.last().error, 'Claude Code models only');
});

test('a respawn that resumes the same conversation reattaches to the same remote session', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('stopped'); // e.g. model switch: stop + resume
  assert.equal(h.last().status, 'offline');
  h.spawn('conv-1');
  assert.equal(h.last().status, 'reconnecting');
  await h.flush();
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].request.reattach_session_id, 'cse_A');
  h.sent[1].resolve(reply(URL_A, 'cse_A'));
  await h.flush();
  assert.equal(h.last().status, 'connected');
  assert.equal(h.last().sessionUrl, URL_A);
});

test('a fresh conversation, a fork or an account switch gets a new remote session', async () => {
  for (const variant of ['fresh', 'fork', 'account'] as const) {
    const h = createHarness();
    await connectA(h);
    h.end('stopped');
    if (variant === 'account') h.tab.accountKey = 'C:/profiles/work';
    h.spawn(variant === 'fresh' ? null : 'conv-1', variant === 'fork');
    await h.flush();
    assert.equal(h.sent[1].request.reattach_session_id, undefined, variant);
    assert.equal(h.last().status, 'connecting', variant);
  }
});

test('the binding is dropped even when /clear happens while sharing is off', async () => {
  const h = createHarness();
  await connectA(h);
  h.remote.disable();
  await h.flush();
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'off');
  h.end('stopped');
  h.spawn(null); // /clear: fresh conversation
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent[2].request.reattach_session_id, undefined);
});

test('turning off sends enabled:false and waits for the CLI before showing off', async () => {
  const h = createHarness();
  await connectA(h);
  h.remote.disable();
  assert.equal(h.last().status, 'disconnecting');
  assert.equal(h.last().sessionUrl, null);
  await h.flush();
  assert.deepEqual(h.sent[1].request, { enabled: false });
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'off');
  assert.equal(h.remote.isActive(), false);
});

test('turning back on after off reattaches the same remote session without asking again', async () => {
  const h = createHarness();
  await connectA(h);
  h.remote.disable();
  await h.flush();
  h.sent[1].resolve(undefined);
  await h.flush();
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent[2].request.reattach_session_id, 'cse_A');
  assert.equal(h.consentAsked, 2, 'the port decides whether to show the dialog again');
});

test('turning off while connecting disables right after the connect lands (no race)', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.remote.disable();
  assert.equal(h.last().status, 'disconnecting');
  h.sent[0].resolve(reply(URL_A, 'cse_A'));
  await h.flush();
  assert.equal(h.sent.length, 2);
  assert.deepEqual(h.sent[1].request, { enabled: false });
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'off');
});

test('double enable sends a single request', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent.length, 1);
});

test('enable without a running process starts it and connects once', async () => {
  const h = createHarness();
  await h.remote.enable();
  await h.flush();
  assert.equal(h.ensureCalls, 1);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].generation, 1);
});

test('enable reports why the process could not start', async () => {
  const h = createHarness({ ensureFails: new Error('Send a message in this chat first') });
  await h.remote.enable();
  await h.flush();
  assert.equal(h.last().status, 'error');
  assert.equal(h.last().error, 'Send a message in this chat first');
  assert.equal(h.remote.isActive(), false);
});

test('an enable error is shown and Retry sends a new request', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.sent[0].reject(new Error('Remote Control requires a claude.ai subscription.'));
  await h.flush();
  assert.equal(h.last().status, 'error');
  assert.equal(h.last().error, 'Remote Control requires a claude.ai subscription.');
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent.length, 2);
});

test('a failed reattach does not silently create a new session; Retry starts a fresh one', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('stopped');
  h.spawn('conv-1');
  await h.flush();
  h.sent[1].reject(new Error('Previous session is unavailable'));
  await h.flush();
  assert.equal(h.last().status, 'error');
  assert.match(h.last().error ?? '', /Previous session is unavailable/);
  assert.equal(h.sent.length, 2);
  await h.remote.enable();
  await h.flush();
  assert.equal(h.sent[2].request.reattach_session_id, undefined);
});

test('a result for a replaced process is ignored; the new process reconnects', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.end('exited'); // cancel kills the process...
  h.spawn('conv-1'); // ...and ClaUi resumes it
  await h.flush();
  h.sent[0].reject(new Error('The Claude process ended.'));
  await h.flush();
  assert.notEqual(h.last().status, 'error');
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].generation, 2);
  h.sent[1].resolve(reply(URL_A, 'cse_A'));
  await h.flush();
  assert.equal(h.last().status, 'connected');
});

test('an unexpected exit restarts the chat after a delay', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('exited');
  assert.equal(h.last().status, 'offline');
  h.advance(RECOVERY_DELAY_MS - 1);
  assert.equal(h.ensureCalls, 0);
  h.advance(1);
  assert.equal(h.ensureCalls, 1);
  await h.flush();
  assert.equal(h.sent[1].request.reattach_session_id, 'cse_A');
});

test('no restart when ClaUi respawns the process itself first (cancel)', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('exited');
  h.spawn('conv-1');
  h.advance(RECOVERY_DELAY_MS);
  assert.equal(h.ensureCalls, 0);
});

test('a deliberate stop pauses without restarting', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('stopped');
  h.advance(RECOVERY_DELAY_MS * 2);
  assert.equal(h.ensureCalls, 0);
  assert.equal(h.last().status, 'offline');
  assert.equal(h.last().sessionUrl, URL_A, 'the link stays visible while paused');
});

test('automatic restarts are bounded', async () => {
  const h = createHarness();
  await connectA(h);
  for (let i = 0; i < MAX_RECOVERIES; i++) {
    h.end('exited');
    h.advance(RECOVERY_DELAY_MS);
    await h.flush();
  }
  assert.equal(h.ensureCalls, MAX_RECOVERIES);
  h.end('exited');
  h.advance(RECOVERY_DELAY_MS);
  assert.equal(h.ensureCalls, MAX_RECOVERIES);
  assert.equal(h.last().status, 'offline');
  assert.match(h.last().error ?? '', /keeps stopping/);
});

test('bridge_state: disconnected -> reconnecting -> connected; failed stops sharing', async () => {
  const h = createHarness();
  await connectA(h);
  h.remote.handleBridgeState('disconnected');
  assert.equal(h.last().status, 'reconnecting');
  h.remote.handleBridgeState('connected');
  assert.equal(h.last().status, 'connected');
  h.remote.handleBridgeState('failed', 'Another connection took over this session');
  assert.equal(h.last().status, 'error');
  assert.match(h.last().error ?? '', /took over/);
  assert.equal(h.remote.isActive(), false);
  // No automatic re-enable on the next respawn.
  h.end('stopped');
  h.spawn('conv-1');
  await h.flush();
  assert.equal(h.sent.length, 1);
});

test('switching the tab to an unsupported provider turns sharing off', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('stopped');
  h.tab.unsupported = 'bridge model';
  h.spawn('conv-1');
  await h.flush();
  assert.equal(h.last().status, 'off');
  assert.equal(h.remote.isActive(), false);
  assert.equal(h.sent.length, 1);
});

test('a reply without a valid link is turned back off and reported', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.sent[0].resolve({ session_url: 'https://evil.com/code/x', bridge_session_id: 'cse_X' });
  await h.flush();
  assert.equal(h.last().status, 'disconnecting');
  assert.deepEqual(h.sent[1].request, { enabled: false });
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'error');
  assert.match(h.last().error ?? '', /no valid session link/);
});

test('a new remote session replaces the link after a fresh conversation', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('stopped');
  h.spawn(null);
  await h.flush();
  h.sent[1].resolve(reply(URL_B, 'cse_B'));
  await h.flush();
  assert.equal(h.last().sessionUrl, URL_B);
});

test('dispose stops recovery', async () => {
  const h = createHarness();
  await connectA(h);
  h.end('exited');
  h.remote.dispose();
  h.advance(RECOVERY_DELAY_MS);
  assert.equal(h.ensureCalls, 0);
});

function timeoutError(): Error {
  return Object.assign(new Error('No reply from the Claude CLI after 60s.'), { code: 'CONTROL_REQUEST_TIMEOUT' });
}

test('an enable timeout is treated as maybe-on: it is switched off and reported', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.sent[0].reject(timeoutError());
  await h.flush();
  assert.equal(h.last().status, 'disconnecting');
  assert.deepEqual(h.sent[1].request, { enabled: false });
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'error');
  assert.match(h.last().error ?? '', /did not answer/);
});

test('turning off during an enable that times out still confirms the turn-off with the CLI', async () => {
  const h = createHarness();
  h.spawn('conv-1');
  await h.remote.enable();
  await h.flush();
  h.remote.disable();
  h.sent[0].reject(timeoutError());
  await h.flush();
  assert.equal(h.sent.length, 2);
  assert.deepEqual(h.sent[1].request, { enabled: false });
  assert.equal(h.last().status, 'disconnecting');
  h.sent[1].resolve(undefined);
  await h.flush();
  assert.equal(h.last().status, 'off');
});

test('every respawn publishes, so a provider switch shows or hides the button', async () => {
  const h = createHarness();
  h.tab.unsupported = 'bridge model';
  h.spawn('conv-1');
  assert.equal(h.states[h.states.length - 1].supported, false);
  h.end('stopped');
  h.tab.unsupported = null;
  h.spawn('conv-1');
  assert.equal(h.states[h.states.length - 1].supported, true);
});
