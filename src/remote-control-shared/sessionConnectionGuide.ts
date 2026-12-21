/**
 * Session connection card: everything another agent needs to reach ONE ClaUi
 * chat tab through Remote Control (MCP / CLI), as structured data plus a
 * ready-to-paste text guide. Shown by the "!" button above the prompt
 * enhancer in the chat input (see REMOTE_CONTROL_MCP.md, "Session connection card").
 *
 * Pure module: no `vscode` import, so it is unit-tested directly.
 */

import type { RemoteControlMode } from './protocol';

/** Facts about one tab and its window, gathered by RemoteControlService. */
export interface SessionConnectionFacts {
  mode: RemoteControlMode;
  serving: boolean;
  instanceId: string;
  workspaceName: string;
  workspaceFolders: string[];
  tabId: string;
  tabNumber: number;
  tabName: string;
  /** True when another open tab in this window has the same name (then address the tab by id). */
  tabNameIsAmbiguous: boolean;
  provider: string;
  model: string | null;
  sessionId: string | null;
  /** Node executable used to run the launchers (absolute path, or VS Code's Electron binary). */
  nodeCommand: string;
  /** Extra environment for nodeCommand (ELECTRON_RUN_AS_NODE when Node is not installed). */
  nodeEnv?: Record<string, string>;
  /** Stable stdio MCP launcher (~/.claui/remote-control/bin/claui-mcp.js). */
  mcpLauncher: string;
  /** Stable CLI launcher (~/.claui/remote-control/bin/claui.js). */
  cliLauncher: string;
  /** This machine's connection guide (~/.claui/remote-control/CONNECT.md). */
  connectDoc: string;
}

/** What the webview receives: the facts plus the rendered guide text. */
export interface SessionConnectionInfo extends SessionConnectionFacts {
  /** Value to pass to select_instance / --instance (workspace folder when there is one). */
  instanceSelector: string;
  /** Value to pass as tabId (the name, or the id when the name is ambiguous). */
  tabSelector: string;
  /** The full copyable guide. */
  guide: string;
}

/** Double-quote a shell argument (Windows cmd / PowerShell / POSIX shells all accept this form). */
function shellQuote(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

/** Compact JSON for one tool call's arguments (keeps non-ASCII names readable). */
function toolArgs(args: Record<string, unknown>): string {
  return JSON.stringify(args);
}

/**
 * The window selector: the workspace folder is stable across VS Code restarts
 * (the instance id is not), so prefer it; a window without a folder falls back to the id.
 */
export function pickInstanceSelector(facts: Pick<SessionConnectionFacts, 'workspaceFolders' | 'instanceId'>): string {
  return facts.workspaceFolders[0] || facts.instanceId;
}

/**
 * The tab selector: the name survives VS Code reloads (tab numbers are reassigned),
 * unless another tab shares it, or the name is empty.
 */
export function pickTabSelector(facts: Pick<SessionConnectionFacts, 'tabName' | 'tabNameIsAmbiguous' | 'tabId'>): string {
  const name = facts.tabName.trim();
  return name && !facts.tabNameIsAmbiguous ? name : facts.tabId;
}

/** Build the structured card plus the ready-to-paste guide for another agent. */
export function buildSessionConnectionInfo(facts: SessionConnectionFacts): SessionConnectionInfo {
  const instanceSelector = pickInstanceSelector(facts);
  const tabSelector = pickTabSelector(facts);
  const cli = `${shellQuote(facts.nodeCommand)} ${shellQuote(facts.cliLauncher)}`;
  const envNote = facts.nodeEnv && Object.keys(facts.nodeEnv).length > 0
    ? Object.entries(facts.nodeEnv).map(([key, value]) => `${key}=${value}`).join(' ')
    : '';
  const mcpEntry: Record<string, unknown> = {
    command: facts.nodeCommand,
    args: [facts.mcpLauncher],
    ...(facts.nodeEnv && Object.keys(facts.nodeEnv).length > 0 ? { env: facts.nodeEnv } : {}),
  };
  const workspaceLabel = facts.workspaceFolders[0]
    ? `${facts.workspaceName} (${facts.workspaceFolders[0]})`
    : facts.workspaceName;
  const tabAddressNote = facts.tabNameIsAmbiguous
    ? 'another tab has the same name, so address this one by its id'
    : 'the id and number can change after a VS Code reload, so address the tab by name';

  const lines: string[] = [];
  lines.push(`ClaUi session connection: "${facts.tabName}"`);
  lines.push('');
  if (facts.mode === 'off') {
    lines.push('WARNING: Remote Control is OFF in this VS Code window (claudeMirror.remoteControl.mode = off).');
    lines.push('Set it to "auto" before connecting; until then every call to this window fails.');
    lines.push('');
  }
  lines.push('Target');
  lines.push(`- VS Code window: ${workspaceLabel}`);
  lines.push(`- Tab: "${facts.tabName}" (${facts.tabId}, number ${facts.tabNumber}; ${tabAddressNote})`);
  lines.push(`- Provider / model: ${facts.provider} / ${facts.model || 'default'}`);
  lines.push(`- Session id: ${facts.sessionId ?? '(not started yet)'}`);
  lines.push(`- Window instance id (valid until VS Code restarts): ${facts.instanceId}`);
  lines.push('');
  lines.push('1. Connect to the ClaUi MCP server (stdio, local only)');
  lines.push(`- Claude Code: ${cli} register   (once; then start a NEW session, the tools are mcp__claui__*)`);
  lines.push(`- Codex CLI: ${cli} mcp-config --client codex   (add the printed block to ~/.codex/config.toml)`);
  lines.push(`- Any MCP client: ${JSON.stringify({ mcpServers: { claui: mcpEntry } })}`);
  lines.push('');
  lines.push('2. Select the window, then check the tab');
  lines.push(`- select_instance ${toolArgs({ instance: instanceSelector })}`);
  lines.push(`- get_tab ${toolArgs({ tabId: tabSelector })}   -> look at busy and pendingApproval`);
  lines.push('');
  lines.push('3. Read');
  lines.push(`- get_messages ${toolArgs({ tabId: tabSelector, limit: 20 })}   (offset pages backwards)`);
  lines.push(`- get_last_response ${toolArgs({ tabId: tabSelector })}`);
  lines.push('');
  lines.push('4. Send');
  lines.push(`- send_message ${toolArgs({ tabId: tabSelector, text: '...', wait: true, timeoutSec: 1800, ifBusy: 'wait' })}`);
  lines.push(`- Long turns: send with "wait": false, then call wait_for_idle ${toolArgs({ tabId: tabSelector, timeoutSec: 300 })} in a loop.`);
  lines.push('- Result status: completed | timeout (still running: keep calling wait_for_idle) | awaiting_approval');
  lines.push('  (blocked on a plan, question or permission: list_pending_approvals, then ask the user before');
  lines.push('  respond_to_approval / answer_question) | session_ended | error.');
  lines.push('');
  lines.push('5. Without MCP (command line)');
  if (envNote) {
    lines.push(`(set ${envNote} in the environment first: Node.js is not installed, so VS Code's own runtime is used)`);
  }
  lines.push(`${cli} tabs --instance ${shellQuote(instanceSelector)}   (confirm the tab number first)`);
  lines.push(`${cli} messages --instance ${shellQuote(instanceSelector)} --tab ${facts.tabNumber} --limit 10`);
  lines.push(`${cli} send "..." --instance ${shellQuote(instanceSelector)} --tab ${facts.tabNumber} --timeout 1800`);
  lines.push(`${cli} wait --instance ${shellQuote(instanceSelector)} --tab ${facts.tabNumber} --timeout 1800`);
  lines.push('Exit codes: 0 ok, 1 error, 2 awaiting approval, 3 timeout, 4 no VS Code window.');
  lines.push('');
  lines.push('6. If the tab is gone');
  if (facts.sessionId) {
    lines.push(`- list_tabs to find it; if it was closed, reopen the conversation: resume_session ${toolArgs({ sessionId: facts.sessionId })}`);
  } else {
    lines.push('- list_tabs to find it (this tab has no session yet, so it cannot be resumed by id).');
  }
  lines.push('');
  lines.push('Rules');
  lines.push('- Each message appears in the tab as a normal user message and runs with the tab\'s permissions.');
  lines.push('- Say who is sending at the start of each message, so the user can tell it apart from their own.');
  lines.push('- Do not call set_model, set_permission_mode, set_effort or set_fast_mode: they change global defaults.');
  lines.push('- Do not close, clear or send to other tabs.');
  lines.push(`- Full guide for this machine: ${facts.connectDoc}`);

  return { ...facts, instanceSelector, tabSelector, guide: lines.join('\n') };
}
