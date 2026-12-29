import React, { useCallback, useMemo, useState } from 'react';
import type { PromptBlockInfo } from '../../../extension/types/webview-messages';
import { postToExtension } from '../../hooks/useClaudeStream';
import {
  blockedPromptOriginLabel,
  fileNameFromPath,
  isLongBlockedText,
  splitBySuspects,
  usableSuspects,
} from '../../utils/promptBlock';

/** Suspected fragments listed before "show more". */
const INITIAL_SUSPECT_COUNT = 5;

/** Marks a refused prompt that the user did not type. */
export const BlockedPromptOriginChip: React.FC<{ originKind: PromptBlockInfo['originKind'] }> = ({ originKind }) => {
  const kindLabel = blockedPromptOriginLabel(originKind);
  return (
    <span
      className="prompt-blocked-origin-chip"
      data-tooltip="ההודעה לא הוקלדה על ידך. Claude Code שלח אותה אוטומטית"
    >
      הודעה אוטומטית{kindLabel ? `: ${kindLabel}` : ''}
    </span>
  );
};

/** Marks a refusal that arrived late, from the session this tab showed before. */
export const BlockedPromptOtherSessionChip: React.FC = () => (
  <span
    className="prompt-blocked-origin-chip"
    data-tooltip="ההודעה נחסמה בסשן שהיה פתוח בלשונית הזו קודם. אפשר לראות את הטקסט שלה בפתיחה מחדש של אותו סשן"
  >
    מסשן קודם
  </span>
);

/**
 * The refused text. Always plain text: it may be anything, including text that
 * tries to look like part of the UI. Suspected fragments are marked in place.
 */
export const BlockedPromptText: React.FC<{
  text: string;
  blockInfo: PromptBlockInfo;
  forceLtr?: boolean;
}> = React.memo(({ text, blockInfo, forceLtr }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const isLong = useMemo(() => isLongBlockedText(text), [text]);
  const segments = useMemo(() => splitBySuspects(text, blockInfo), [text, blockInfo]);

  if (!text) {
    return null;
  }
  return (
    <div className="prompt-blocked-text-area">
      <div
        className={`prompt-blocked-text${isLong && !isExpanded ? ' collapsed' : ''}`}
        dir={forceLtr ? 'ltr' : 'auto'}
      >
        {segments.map((segment, index) =>
          segment.isSuspect ? (
            <mark key={index} className="prompt-blocked-mark">{segment.text}</mark>
          ) : (
            <React.Fragment key={index}>{segment.text}</React.Fragment>
          ),
        )}
      </div>
      {isLong && (
        <button
          type="button"
          className="prompt-blocked-link-btn"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((expanded) => !expanded)}
        >
          {isExpanded ? 'צמצם' : 'הצג הכל'}
        </button>
      )}
    </div>
  );
});
BlockedPromptText.displayName = 'BlockedPromptText';

/** The parts of the notice below the reason: saved file and suspected fragments. */
export const BlockedPromptDetails: React.FC<{ blockInfo: PromptBlockInfo }> = ({ blockInfo }) => {
  const [showAllSuspects, setShowAllSuspects] = useState(false);
  const [isPathCopied, setIsPathCopied] = useState(false);
  const filePath = typeof blockInfo.filePath === 'string' ? blockInfo.filePath : undefined;
  const wasScanned = Array.isArray(blockInfo.suspects);
  const suspects = useMemo(() => usableSuspects(blockInfo.suspects), [blockInfo.suspects]);

  const handleCopyPath = useCallback(async () => {
    if (!filePath) return;
    // Copied here and not through the extension, which logs copied text and
    // reports the request to Remote Control.
    try {
      await navigator.clipboard.writeText(filePath);
      setIsPathCopied(true);
      setTimeout(() => setIsPathCopied(false), 2000);
    } catch {
      // Clipboard not available: the full path is still in the link's tooltip.
    }
  }, [filePath]);

  if (blockInfo.textSource === 'unavailable') {
    return <div className="prompt-blocked-hint">לא ניתן היה לשחזר את הטקסט שנחסם.</div>;
  }

  const visibleSuspects = showAllSuspects ? suspects : suspects.slice(0, INITIAL_SUSPECT_COUNT);
  const hiddenSuspectCount = suspects.length - visibleSuspects.length;

  return (
    <>
      {filePath && (
        <div className="prompt-blocked-file-row">
          <span>קובץ עם הטקסט המלא:</span>
          <button
            type="button"
            className="prompt-blocked-link-btn"
            dir="ltr"
            data-tooltip={filePath}
            onClick={() => postToExtension({ type: 'openBlockedPromptFile', filePath })}
          >
            {fileNameFromPath(filePath)}
          </button>
          <button type="button" className="prompt-blocked-small-btn" onClick={handleCopyPath}>
            {isPathCopied ? 'הועתק' : 'העתק נתיב'}
          </button>
        </div>
      )}
      {wasScanned && suspects.length === 0 && (
        <div className="prompt-blocked-hint">
          לא זוהה מקומית קטע חשוד. המדיניות לא מדווחת מה גרם לחסימה.
        </div>
      )}
      {suspects.length > 0 && (
        <div className="prompt-blocked-suspects">
          <div className="prompt-blocked-suspects-title">קטעים חשודים (זיהוי מקומי)</div>
          <div className="prompt-blocked-hint">
            המדיניות לא מדווחת מה גרם לחסימה. אלה קטעים שזוהו במחשב שלך כרגישים אפשריים.
          </div>
          {visibleSuspects.map((suspect) => (
            <button
              type="button"
              key={`${suspect.start}-${suspect.end}`}
              className="prompt-blocked-suspect"
              disabled={!filePath}
              data-tooltip={filePath ? 'פתיחת הקובץ עם הקטע מסומן' : undefined}
              onClick={() =>
                filePath && postToExtension({ type: 'openBlockedPromptFile', filePath, range: suspect.fileRange })
              }
            >
              <span className="prompt-blocked-suspect-label">{suspect.label}</span>
              <span className="prompt-blocked-suspect-context" dir="auto">
                {suspect.before}
                <mark className="prompt-blocked-mark">{suspect.match}</mark>
                {suspect.after}
              </span>
            </button>
          ))}
          {hiddenSuspectCount > 0 && (
            <button type="button" className="prompt-blocked-link-btn" onClick={() => setShowAllSuspects(true)}>
              הצג עוד {hiddenSuspectCount}
            </button>
          )}
        </div>
      )}
    </>
  );
};
