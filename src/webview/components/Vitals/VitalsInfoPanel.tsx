import React from 'react';
import { useAppStore } from '../../state/store';
import { postToExtension } from '../../hooks/useClaudeStream';
import { resetAdventureWidgetPosition } from './AdventureWidget';
import { resetUsageWidgetPosition } from '../Usage/UsageWidget';
import { ParticleAcceleratorSettingsPanel } from '../ParticleAccelerator/ParticleAcceleratorSettingsPanel';

const LANGUAGE_OPTIONS = [
  'Hebrew', 'Arabic', 'Russian', 'Spanish', 'French',
  'German', 'Portuguese', 'Chinese', 'Japanese', 'Korean',
];

const MODEL_OPTIONS = [
  { value: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5 (fast, cheap)' },
  { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (newest, lowest price per token)' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6 (newest Sonnet, low cost)' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (fast, near-Opus, low cost)' },
  { value: 'claude-sonnet-5', label: 'Sonnet 5 (agentic, low cost)' },
  { value: 'claude-sonnet-4-6', label: 'Sonnet 4.6 (balanced)' },
  { value: 'claude-opus-4-6', label: 'Opus (most capable)' },
];

interface VitalsInfoPanelProps {
  onClose: () => void;
}

export const VitalsInfoPanel: React.FC<VitalsInfoPanelProps> = ({ onClose }) => {
  const vitalsEnabled = useAppStore((s) => s.vitalsEnabled);
  const setVitalsEnabled = useAppStore((s) => s.setVitalsEnabled);
  const summaryModeEnabled = useAppStore((s) => s.summaryModeEnabled);
  const setSummaryModeEnabled = useAppStore((s) => s.setSummaryModeEnabled);
  const vpmEnabled = useAppStore((s) => s.vpmEnabled);
  const setVpmEnabled = useAppStore((s) => s.setVpmEnabled);
  const detailedDiffEnabled = useAppStore((s) => s.detailedDiffEnabled);
  const setDetailedDiffEnabled = useAppStore((s) => s.setDetailedDiffEnabled);
  const adventureEnabled = useAppStore((s) => s.adventureEnabled);
  const setAdventureEnabled = useAppStore((s) => s.setAdventureEnabled);
  const weatherWidgetEnabled = useAppStore((s) => s.weatherWidgetEnabled);
  const setWeatherWidgetEnabled = useAppStore((s) => s.setWeatherWidgetEnabled);
  const translationLanguage = useAppStore((s) => s.translationLanguage);
  const setTranslationLanguage = useAppStore((s) => s.setTranslationLanguage);
  const turnAnalysisEnabled = useAppStore((s) => s.turnAnalysisEnabled);
  const analysisModel = useAppStore((s) => s.analysisModel);
  const skillGenEnabled = useAppStore((s) => s.skillGenEnabled);
  const usageWidgetEnabled = useAppStore((s) => s.usageWidgetEnabled);
  const setUsageWidgetEnabled = useAppStore((s) => s.setUsageWidgetEnabled);
  const restoreSessionsEnabled = useAppStore((s) => s.restoreSessionsEnabled);
  const setRestoreSessionsEnabled = useAppStore((s) => s.setRestoreSessionsEnabled);
  const activitySummaryEnabled = useAppStore((s) => s.activitySummaryEnabled);
  const setActivitySummaryEnabled = useAppStore((s) => s.setActivitySummaryEnabled);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const maskedApiKey = useAppStore((s) => s.maskedApiKey);
  const claudeAuthLoggedIn = useAppStore((s) => s.claudeAuthLoggedIn);
  const claudeAuthEmail = useAppStore((s) => s.claudeAuthEmail);
  const claudeAuthSubscriptionType = useAppStore((s) => s.claudeAuthSubscriptionType);

  const [showApiKeyInput, setShowApiKeyInput] = React.useState(false);
  const [apiKeyDraft, setApiKeyDraft] = React.useState('');

  const handleToggle = () => {
    const next = !vitalsEnabled;
    setVitalsEnabled(next);
    postToExtension({ type: 'setVitalsEnabled', enabled: next });
  };

  // Derive current display mode position from the 3 boolean flags
  const displayModePosition = summaryModeEnabled ? 1 : vpmEnabled ? 2 : detailedDiffEnabled ? 3 : 0;

  const handleDisplayModeChange = (position: number) => {
    const summaryNext = position === 1;
    const vpmNext = position === 2;
    const diffNext = position === 3;

    setSummaryModeEnabled(summaryNext);
    setVpmEnabled(vpmNext);
    setDetailedDiffEnabled(diffNext);

    postToExtension({ type: 'setSummaryModeEnabled', enabled: summaryNext });
    postToExtension({ type: 'setVpmEnabled', enabled: vpmNext });
    postToExtension({ type: 'setDetailedDiffViewEnabled', enabled: diffNext });
  };

  const handleAdventureToggle = () => {
    const next = !adventureEnabled;
    setAdventureEnabled(next);
    postToExtension({ type: 'setAdventureWidgetEnabled', enabled: next });
  };

  const handleWeatherWidgetToggle = () => {
    const next = !weatherWidgetEnabled;
    setWeatherWidgetEnabled(next);
    postToExtension({ type: 'setWeatherWidgetEnabled', enabled: next });
  };

  const handleLanguageChange = (language: string) => {
    setTranslationLanguage(language);
    postToExtension({ type: 'setTranslationLanguage', language });
  };

  const handleTurnAnalysisToggle = () => {
    const next = !turnAnalysisEnabled;
    useAppStore.getState().setTurnAnalysisSettings({ enabled: next, analysisModel });
    postToExtension({ type: 'setTurnAnalysisEnabled', enabled: next });
  };

  const handleAnalysisModelChange = (model: string) => {
    useAppStore.getState().setTurnAnalysisSettings({ enabled: turnAnalysisEnabled, analysisModel: model });
    postToExtension({ type: 'setAnalysisModel', model });
  };

  const handleSkillGenToggle = () => {
    postToExtension({ type: 'setSkillGenEnabled', enabled: !skillGenEnabled });
  };

  const handleUsageWidgetToggle = () => {
    const next = !usageWidgetEnabled;
    setUsageWidgetEnabled(next);
    postToExtension({ type: 'setUsageWidgetEnabled', enabled: next });
    if (next) {
      postToExtension({ type: 'requestUsage' });
    }
  };

  const handleRestoreSessionsToggle = () => {
    const next = !restoreSessionsEnabled;
    setRestoreSessionsEnabled(next);
    postToExtension({ type: 'setRestoreSessionsEnabled', enabled: next });
  };

  const handleSaveApiKey = () => {
    if (apiKeyDraft.trim()) {
      postToExtension({ type: 'setApiKey', apiKey: apiKeyDraft.trim() });
      setApiKeyDraft('');
      setShowApiKeyInput(false);
    }
  };

  const handleClearApiKey = () => {
    postToExtension({ type: 'setApiKey', apiKey: '' });
  };

  const handleClaudeAuthRefresh = () => {
    postToExtension({ type: 'claudeAuthStatus' });
  };

  const handleClaudeAuthLogin = () => {
    postToExtension({ type: 'claudeAuthLogin' });
  };

  const handleClaudeAuthLogout = () => {
    postToExtension({ type: 'claudeAuthLogout' });
  };

  return (
    <div className="vitals-info-panel">
      <div className="vitals-info-header">
        <span className="vitals-info-title">Session Vitals</span>
        <button className="vitals-info-close" onClick={onClose} data-tooltip="Close">x</button>
      </div>

      <div className="vitals-info-items">
        <div className="vitals-info-item">
          <span className="vitals-info-icon">{'\u2600'}</span>
          <div className="vitals-info-text">
            <strong>Weather Icon</strong>
            <span>Shows session health based on recent error patterns. Clear sky = smooth, storms = many errors, rainbow = just recovered.</span>
          </div>
        </div>

        <div className="vitals-info-item">
          <span className="vitals-info-icon">{'\u2502'}</span>
          <div className="vitals-info-text">
            <strong>Timeline</strong>
            <span>
              Vertical minimap on the right side. Each segment = one completed Claude turn.
              <br />
              Green = success, Red = error/failure, Blue = discussion only (no tools).
              <br />
              Purple = code-write tools (Write/Edit/MultiEdit/NotebookEdit).
              <br />
              Orange = research tools (Read/Grep/Glob/WebSearch/WebFetch), Cyan = command tools (Bash/Terminal).
            </span>
          </div>
        </div>

        <div className="vitals-info-item">
          <span className="vitals-info-icon">{'\u275A'}</span>
          <div className="vitals-info-text">
            <strong>Intensity Borders</strong>
            <span>
              Left border on assistant messages uses the same category colors as the timeline.
              <br />
              Border width reflects tool activity in that turn:
              thin/light = 0 tools, medium = 1-3 tools, thick/strong = 4+ tools.
            </span>
          </div>
        </div>

        <div className="vitals-info-item">
          <span className="vitals-info-icon">{'\u2694'}</span>
          <div className="vitals-info-text">
            <strong>Adventure Widget</strong>
            <span>Pixel-art dungeon crawler. Each turn = a room: scrolls (read), anvils (edit), traps (errors), dragons (3+ errors), treasure (recovery).</span>
          </div>
        </div>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6, flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span data-tooltip="Manage your Claude CLI authentication. Login to use your Anthropic account quota instead of an API key.">Claude Account</span>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="vitals-info-close"
              onClick={handleClaudeAuthRefresh}
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
              data-tooltip="Refresh Claude CLI login status after completing auth"
            >
              {'\u21BB'}
            </button>
            {claudeAuthLoggedIn ? (
              <button
                className="vitals-info-close"
                onClick={handleClaudeAuthLogout}
                style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
                data-tooltip="Run 'claude auth logout'"
              >
                Logout
              </button>
            ) : (
              <button
                className="vitals-info-close"
                onClick={handleClaudeAuthLogin}
                style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
                data-tooltip="Open a terminal and run 'claude auth login'"
              >
                Login
              </button>
            )}
          </div>
        </div>
        {claudeAuthLoggedIn ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <span style={{ opacity: 0.75, fontSize: 11 }}>Signed in</span>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', minWidth: 0 }}>
              <span
                style={{
                  fontFamily: 'monospace',
                  fontSize: 11,
                  opacity: 0.85,
                  maxWidth: 220,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={claudeAuthEmail}
              >
                {claudeAuthEmail || 'Unknown account'}
              </span>
              {!!claudeAuthSubscriptionType && (
                <span style={{ fontSize: 10, opacity: 0.6 }}>{claudeAuthSubscriptionType}</span>
              )}
            </div>
          </div>
        ) : (
          <span style={{ opacity: 0.75, fontSize: 11 }}>Not logged in</span>
        )}
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6, flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span data-tooltip="Set an Anthropic API key for direct API access. Stored securely in the OS keychain. Used when no Claude CLI auth is available.">API Key</span>
          {hasApiKey ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span style={{ fontFamily: 'monospace', fontSize: 11, opacity: 0.7 }}>{maskedApiKey}</span>
              <button
                className="vitals-info-close"
                onClick={handleClearApiKey}
                style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
                data-tooltip="Remove stored API key"
              >
                Clear
              </button>
            </div>
          ) : !showApiKeyInput ? (
            <button
              className="vitals-info-close"
              onClick={() => setShowApiKeyInput(true)}
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
              data-tooltip="Set an Anthropic API key for this extension"
            >
              Set
            </button>
          ) : null}
        </div>
        {showApiKeyInput && !hasApiKey && (
          <div style={{ display: 'flex', gap: 4 }}>
            <input
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveApiKey(); if (e.key === 'Escape') { setShowApiKeyInput(false); setApiKeyDraft(''); } }}
              placeholder="sk-ant-..."
              style={{
                flex: 1,
                background: 'var(--vscode-input-background)',
                color: 'var(--vscode-input-foreground)',
                border: '1px solid var(--vscode-input-border, transparent)',
                borderRadius: 3,
                padding: '2px 6px',
                fontSize: 11,
                fontFamily: 'monospace',
              }}
              autoFocus
            />
            <button
              className="vitals-info-close"
              onClick={handleSaveApiKey}
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
              data-tooltip="Save API key to OS keychain"
            >
              Save
            </button>
            <button
              className="vitals-info-close"
              onClick={() => { setShowApiKeyInput(false); setApiKeyDraft(''); }}
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
              data-tooltip="Cancel"
            >
              x
            </button>
          </div>
        )}
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="A pixel-art dungeon crawler that visualizes your coding session. Each Claude turn becomes a room: scrolls for reads, anvils for edits, traps for errors, dragons for 3+ errors.">Adventure Widget</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {adventureEnabled && (
            <button
              className="vitals-info-close"
              onClick={() => { resetAdventureWidgetPosition(); }}
              data-tooltip="Reset widget position to default"
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
            >
              Reset
            </button>
          )}
          <button
            className={`vitals-info-toggle-btn ${adventureEnabled ? 'on' : 'off'}`}
            onClick={handleAdventureToggle}
            data-tooltip="Toggle Adventure Widget"
          >
            <span className="vitals-toggle-knob" />
          </button>
        </div>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="Floating weather icon showing the session's mood: clear sky for smooth runs, clouds/rain/storm for rising errors, rainbow on recovery, moon when idle.">Session Mood (Weather)</span>
        <button
          className={`vitals-info-toggle-btn ${weatherWidgetEnabled ? 'on' : 'off'}`}
          onClick={handleWeatherWidgetToggle}
          data-tooltip="Toggle Session Mood weather widget"
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="Analyze each Claude turn using AI to extract insights like intent, quality, and key decisions. Results appear in the turn details.">Semantic Analysis</span>
        <button
          className={`vitals-info-toggle-btn ${turnAnalysisEnabled ? 'on' : 'off'}`}
          onClick={handleTurnAnalysisToggle}
          data-tooltip="Toggle semantic turn analysis"
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="Choose which Claude model performs the semantic analysis. Haiku is fastest and cheapest, Opus is most capable but slower.">Analysis Model</span>
        <select
          className="vitals-info-language-select"
          value={analysisModel}
          onChange={(e) => handleAnalysisModelChange(e.target.value)}
        >
          {MODEL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="Automatically generate reusable skill files from completed conversations. Skills capture patterns and solutions for future use.">Skill Generation</span>
        <button
          className={`vitals-info-toggle-btn ${skillGenEnabled ? 'on' : 'off'}`}
          onClick={handleSkillGenToggle}
          data-tooltip="Toggle skill generation"
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="vitals-info-toggle-row" style={{ marginBottom: 6 }}>
        <span data-tooltip="Show a floating widget displaying real-time API usage costs and token counts for the current session.">Usage Widget</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {usageWidgetEnabled && (
            <button
              className="vitals-info-close"
              onClick={() => { resetUsageWidgetPosition(); }}
              data-tooltip="Reset widget position to default"
              style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}
            >
              Reset
            </button>
          )}
          <button
            className={`vitals-info-toggle-btn ${usageWidgetEnabled ? 'on' : 'off'}`}
            onClick={handleUsageWidgetToggle}
            data-tooltip="Toggle Usage Widget"
          >
            <span className="vitals-toggle-knob" />
          </button>
        </div>
      </div>

      <div className="vitals-info-toggle-row">
        <span data-tooltip="When VS Code reopens this workspace, automatically resume all ClaUi session tabs that were open when it last closed. Up to 10 tabs restored serially.">Restore Last Sessions</span>
        <button
          className={`vitals-info-toggle-btn ${restoreSessionsEnabled ? 'on' : 'off'}`}
          onClick={handleRestoreSessionsToggle}
          data-tooltip="Toggle restoring last sessions on reopen"
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="vitals-info-toggle-row">
        <span data-tooltip="Toggle the session vitals display: timeline minimap and intensity borders on assistant messages. The weather/mood icon has its own toggle above.">Show Vitals</span>
        <button
          className={`vitals-info-toggle-btn ${vitalsEnabled ? 'on' : 'off'}`}
          onClick={handleToggle}
          data-tooltip="Toggle session vitals display"
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="vitals-info-toggle-row">
        <span data-tooltip="Show AI-generated activity summaries in the busy indicator while Claude is working.">Activity Summary</span>
        <button
          className={`vitals-info-toggle-btn ${activitySummaryEnabled ? 'on' : 'off'}`}
          data-tooltip="Toggle activity summary in busy indicator"
          onClick={() => {
            const next = !activitySummaryEnabled;
            setActivitySummaryEnabled(next);
            postToExtension({ type: 'setActivitySummaryEnabled', enabled: next });
          }}
        >
          <span className="vitals-toggle-knob" />
        </button>
      </div>

      <div className="display-mode-slider">
        <div className="display-mode-header">
          <span data-tooltip="Choose how Claude's output is displayed. Normal: standard output. Summary: animated activity summaries. Visual: animated progress cards. Diff: inline file diffs.">
            Display Mode
          </span>
        </div>
        <div
          className="display-mode-track-container"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const fraction = (e.clientX - rect.left) / rect.width;
            const position = Math.round(fraction * 3);
            handleDisplayModeChange(Math.max(0, Math.min(3, position)));
          }}
        >
          <div className="display-mode-track" />
          {[0, 1, 2, 3].map((pos) => (
            <div
              key={pos}
              className={`display-mode-tick ${displayModePosition === pos ? 'active' : ''}`}
              style={{ left: `${(pos / 3) * 100}%` }}
            />
          ))}
          <div
            className="display-mode-thumb"
            style={{ left: `${(displayModePosition / 3) * 100}%` }}
          />
        </div>
        <div className="display-mode-labels">
          {['Normal', 'Summary', 'Visual', 'Diff'].map((label, i) => (
            <span
              key={label}
              className={`display-mode-label ${displayModePosition === i ? 'active' : ''}`}
              onClick={() => handleDisplayModeChange(i)}
            >
              {label}
            </span>
          ))}
        </div>
      </div>

      <div className="status-bar-group-dropdown-separator" style={{ margin: '8px 0' }} />
      <ParticleAcceleratorSettingsPanel />
    </div>
  );
};
