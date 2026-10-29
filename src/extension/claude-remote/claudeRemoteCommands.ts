/**
 * VS Code side of "Remote Control (Phone & Web)": the one-time consent dialog,
 * opening / copying a tab's session link, and the palette commands that act on
 * the active chat tab. The per-tab state machine is TabRemoteControl.
 */
import * as vscode from 'vscode';
import { validateRemoteSessionUrl } from './claudeRemoteLogic';

/** globalState key: the user accepted the Remote Control explanation once. */
const CONSENT_STATE_KEY = 'claui.claudeRemote.consentAccepted';

/** What a tab must offer for the palette commands (structural, avoids importing SessionTab). */
export interface ClaudeRemoteTab {
  enableRemoteControl(): void;
  disableRemoteControl(): void;
  isRemoteControlActive(): boolean;
  copyRemoteControlLink(): Promise<void>;
  openRemoteControlLink(): Promise<void>;
}

export interface ClaudeRemoteTabHost {
  getActiveTab(): unknown;
}

/**
 * One-time explanation before the first share (mirrors the CLI's own
 * "Enable Remote Control?" confirmation). Resolves true when accepted now or earlier.
 */
export async function confirmRemoteControlConsent(context: vscode.ExtensionContext): Promise<boolean> {
  if (context.globalState.get<boolean>(CONSENT_STATE_KEY, false)) {
    return true;
  }
  const enableLabel = 'Enable Remote Control';
  const choice = await vscode.window.showInformationMessage(
    'Continue this chat from your phone or browser?',
    {
      modal: true,
      detail:
        'Remote Control shares this chat with claude.ai/code and the Claude app (Code tab), signed in to your claude.ai account. ' +
        'While it is on, the conversation syncs through Anthropic\'s servers; code and files stay on this computer, and VS Code must stay open. ' +
        'Requires a claude.ai login (Pro, Max, Team or Enterprise), not an API key.',
    },
    enableLabel,
  );
  if (choice !== enableLabel) {
    return false;
  }
  await context.globalState.update(CONSENT_STATE_KEY, true);
  return true;
}

/** Open a validated claude.ai/code link in the browser. */
export async function openRemoteSessionLink(link: string | null): Promise<void> {
  const valid = link ? validateRemoteSessionUrl(link) : null;
  if (!valid) {
    void vscode.window.showInformationMessage('Remote Control is not on for this chat.');
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(valid));
}

/** Copy a validated claude.ai/code link to the clipboard. */
export async function copyRemoteSessionLink(link: string | null): Promise<void> {
  const valid = link ? validateRemoteSessionUrl(link) : null;
  if (!valid) {
    void vscode.window.showInformationMessage('Remote Control is not on for this chat.');
    return;
  }
  await vscode.env.clipboard.writeText(valid);
  void vscode.window.showInformationMessage('Remote Control link copied.');
}

function isClaudeRemoteTab(tab: unknown): tab is ClaudeRemoteTab {
  return !!tab && typeof (tab as Partial<ClaudeRemoteTab>).enableRemoteControl === 'function';
}

/** Palette commands acting on the active chat tab. */
export function registerClaudeRemoteCommands(context: vscode.ExtensionContext, host: ClaudeRemoteTabHost): void {
  const withActiveTab = (action: (tab: ClaudeRemoteTab) => unknown) => () => {
    const tab = host.getActiveTab();
    if (!isClaudeRemoteTab(tab)) {
      void vscode.window.showInformationMessage('Focus a Claude chat tab first. Remote Control works in Claude tabs only.');
      return undefined;
    }
    return action(tab);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'claudeMirror.claudeRemote.toggle',
      withActiveTab((tab) => (tab.isRemoteControlActive() ? tab.disableRemoteControl() : tab.enableRemoteControl())),
    ),
    vscode.commands.registerCommand('claudeMirror.claudeRemote.copyLink', withActiveTab((tab) => tab.copyRemoteControlLink())),
    vscode.commands.registerCommand('claudeMirror.claudeRemote.openLink', withActiveTab((tab) => tab.openRemoteControlLink())),
  );
}
