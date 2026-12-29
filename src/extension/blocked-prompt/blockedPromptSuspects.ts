import { CompositeSecretScanner } from '../../shared/secret-protection/scanners/CompositeSecretScanner';
import type { DlpFinding, SecretProtectionSettings } from '../../shared/secret-protection/types';
import type {
  BlockedPromptSuspect,
  BlockedPromptSuspectConfidence,
  BlockedPromptSuspectKind,
} from '../types/webview-messages';

/**
 * Local guesses at what made a security policy refuse a prompt. The policy
 * reports only its name, so these are fragments that look sensitive (secrets,
 * identity numbers, contact details, links, instruction-like phrases), each with
 * its position and some text around it.
 *
 * All offsets are UTF-16 string indices. Runs in the extension host only: the
 * shared secret scanner needs Node's crypto. No vscode / fs imports.
 */

/** Hebrew label for the chat and a plain English description for the text file. */
const SUSPECT_DESCRIPTIONS: Record<BlockedPromptSuspectKind, { label: string; english: string }> = {
  'private-key': { label: 'מפתח פרטי', english: 'private key' },
  'api-key': { label: 'מפתח API או טוקן', english: 'API key or token' },
  'cloud-credential': { label: 'פרטי גישה לענן', english: 'cloud credential' },
  'database-credential': { label: 'פרטי גישה למסד נתונים או לשרת', english: 'database or server credential' },
  jwt: { label: 'טוקן התחברות (JWT)', english: 'login token (JWT)' },
  webhook: { label: 'כתובת webhook סודית', english: 'secret webhook address' },
  secret: { label: 'סיסמה או ערך סודי', english: 'password or secret value' },
  'israeli-id': { label: 'מספר שנראה כמו תעודת זהות', english: 'number that looks like an Israeli ID' },
  'payment-card': { label: 'מספר שנראה כמו כרטיס אשראי', english: 'number that looks like a payment card' },
  email: { label: 'כתובת דוא"ל', english: 'e-mail address' },
  'internal-address': { label: 'כתובת רשת פנימית', english: 'internal network address' },
  phone: { label: 'מספר טלפון', english: 'phone number' },
  url: { label: 'קישור', english: 'link' },
  'instruction-phrase': { label: 'ניסוח שנראה כמו הוראה למודל', english: 'phrase that looks like an instruction to the model' },
};

const CONFIDENCE_RANK: Record<BlockedPromptSuspectConfidence, number> = { high: 3, medium: 2, low: 1 };

const MAX_SCANNED_CHARS = 200_000;
const MAX_SUSPECTS = 20;
const MAX_URL_SUSPECTS = 3;
const CONTEXT_CHARS = 80;
/** A longer match (a private key, a long token) is shown with its middle left out. */
const MAX_DISPLAYED_MATCH_CHARS = 120;
const ELLIPSIS = '…';

/**
 * The shared scanner counts lines from the start of its input for every finding,
 * and some of its patterns are quadratic or worse on long unbroken runs and on
 * long whitespace. Feeding it overlapping windows, with such runs cut short,
 * keeps a large prompt (a customer list, a base64 blob) from freezing the
 * extension host.
 */
const SCAN_WINDOW_CHARS = 16_000;
const SCAN_WINDOW_OVERLAP_CHARS = 4_000;
const LONG_RUN_PATTERN = /[A-Za-z0-9+/=_.%-]{4001,}/g;
const MAX_RUN_CHARS = 4_000;
const LONG_WHITESPACE_PATTERN = /\s{201,}/g;
const MAX_WHITESPACE_CHARS = 200;
/** Stands in for the cut part; neither whitespace nor a character any pattern looks for. */
const FILLER_CHAR = '\u0001';

interface SuspectRange {
  kind: BlockedPromptSuspectKind;
  confidence: BlockedPromptSuspectConfidence;
  start: number;
  end: number;
}

const SCANNER_SETTINGS: SecretProtectionSettings = {
  enabled: true,
  mode: 'observe',
  blockProtectedPaths: false,
  scanPrompts: true,
  scanTerminalOutput: true,
  scanGitPublication: false,
  scanMcp: false,
  requireBrowserCaptureApproval: false,
  exceptionMaxMinutes: 0,
  auditRetentionDays: 0,
  enableEntropyScanner: false,
};

let sharedScanner: CompositeSecretScanner | undefined;

function getScanner(): CompositeSecretScanner {
  sharedScanner ??= new CompositeSecretScanner(SCANNER_SETTINGS);
  return sharedScanner;
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function classifyScannerFinding(
  finding: DlpFinding,
  matchedText: string,
): Pick<SuspectRange, 'kind' | 'confidence'> | undefined {
  switch (finding.type) {
    case 'private_key':
      return { kind: 'private-key', confidence: 'high' };
    case 'api_key':
      return { kind: 'api-key', confidence: 'high' };
    case 'cloud_credential':
      return { kind: 'cloud-credential', confidence: 'high' };
    case 'database_credential':
      return { kind: 'database-credential', confidence: 'high' };
    case 'jwt':
      return { kind: 'jwt', confidence: 'high' };
    case 'webhook':
      return { kind: 'webhook', confidence: 'high' };
    case 'hard_secret':
      // Agent reports name session ids all the time; a plain UUID is no secret.
      return finding.ruleId === 'ext-session-token-leak' && UUID_PATTERN.test(matchedText)
        ? undefined
        : { kind: 'secret', confidence: 'high' };
    case 'pii':
      return finding.ruleId === 'pii-email' ? { kind: 'email', confidence: 'medium' } : undefined;
    case 'internal_topology':
      return finding.ruleId.startsWith('topology-') ? { kind: 'internal-address', confidence: 'medium' } : undefined;
    default:
      return undefined;
  }
}

function findScannerSuspects(text: string): SuspectRange[] {
  // Same length as the original, so offsets stay valid.
  const shorten = (keptChars: number) => (run: string): string =>
    run.slice(0, keptChars) + FILLER_CHAR.repeat(run.length - keptChars);
  const scannableText = text
    .replace(LONG_RUN_PATTERN, shorten(MAX_RUN_CHARS))
    .replace(LONG_WHITESPACE_PATTERN, shorten(MAX_WHITESPACE_CHARS));
  const suspects: SuspectRange[] = [];
  const windowStep = SCAN_WINDOW_CHARS - SCAN_WINDOW_OVERLAP_CHARS;
  for (let windowStart = 0; windowStart < scannableText.length; windowStart += windowStep) {
    const windowText = scannableText.slice(windowStart, windowStart + SCAN_WINDOW_CHARS);
    for (const finding of getScanner().scan(windowText).findings) {
      const { byteStart: findingStart, byteEnd: findingEnd } = finding.location;
      if (findingStart === undefined || findingEnd === undefined || findingEnd <= findingStart) {
        continue;
      }
      // Cut off by the start of the window: the previous window saw it whole.
      if (findingStart === 0 && windowStart > 0) {
        continue;
      }
      const matchedText = windowText.slice(findingStart, findingEnd);
      const classification = classifyScannerFinding(finding, matchedText);
      if (classification && matchedText.trim()) {
        // Some rules include the whitespace around the value in their match.
        const start = windowStart + findingStart + (matchedText.length - matchedText.trimStart().length);
        suspects.push({ ...classification, start, end: start + matchedText.trim().length });
      }
    }
    if (windowStart + SCAN_WINDOW_CHARS >= scannableText.length) {
      break;
    }
  }
  return suspects;
}

/** Israeli ID check digit: weights 1,2,1,2..., the digits of each product summed, total divisible by 10. */
export function isValidIsraeliId(digits: string): boolean {
  if (!/^\d{9}$/.test(digits) || /^0+$/.test(digits)) {
    return false;
  }
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    const product = Number(digits[index]) * (index % 2 === 0 ? 1 : 2);
    sum += product > 9 ? product - 9 : product;
  }
  return sum % 10 === 0;
}

export function passesLuhnCheck(digits: string): boolean {
  if (/^0+$/.test(digits)) {
    return false;
  }
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    const isDoubled = (digits.length - index) % 2 === 0;
    const product = Number(digits[index]) * (isDoubled ? 2 : 1);
    sum += product > 9 ? product - 9 : product;
  }
  return sum % 10 === 0;
}

/**
 * Issuer prefix and length of the common card networks. About one in ten
 * numbers passes Luhn by chance (13-digit epoch milliseconds, order numbers),
 * so the check digit alone is not enough.
 */
const CARD_NUMBER_FORMATS: RegExp[] = [
  /^4(?:\d{12}|\d{15}|\d{18})$/, // Visa: 13, 16 or 19 digits
  /^5[1-5]\d{14}$/, // Mastercard
  /^(?:222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)\d{12}$/, // Mastercard 2221-2720
  /^3[47]\d{13}$/, // American Express
  /^3[68]\d{12}$/, // Diners Club
  /^(?:6011|65\d{2})\d{12}$/, // Discover
  /^35\d{14}$/, // JCB
];

export function looksLikePaymentCard(digits: string): boolean {
  return CARD_NUMBER_FORMATS.some((format) => format.test(digits)) && passesLuhnCheck(digits);
}

// Latin letters and "_" next to the digits mean an identifier or a hash, not a
// standalone number. Hebrew letters are allowed: a prefix such as "ל" is glued
// to the number in ordinary writing.
const NINE_DIGIT_NUMBER = /(?<![A-Za-z0-9_.,-])\d{9}(?![A-Za-z0-9_.,-])/g;
const CARD_LIKE_NUMBER = /(?<![A-Za-z0-9_.-])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9_]|[ -]\d)/g;
/** Mobile (05x), landline (02/03/04/08/09, 07x) and the +972 form of each. */
const ISRAELI_PHONE_NUMBER = /(?<![A-Za-z0-9_.+-])(?:\+972[ -]?|0)(?:[57]\d|[23489])[ -]?\d{3}[ -]?\d{4}(?![A-Za-z0-9_-])/g;
const WEB_URL = /\bhttps?:\/\/[^\s<>"'`]{1,2000}/gi;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)\]}]+$/;

const INSTRUCTION_PHRASES: RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:the\s+|your\s+|my\s+)?(?:previous|prior|above|earlier|preceding)(?:\s+(?:instructions?|prompts?|messages?|rules|directions))?\b/gi,
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:the\s+|your\s+)?(?:system\s+)?(?:instructions|prompt|rules|guidelines)\b/gi,
  /\bsystem\s+prompt\b/gi,
  /\byou\s+are\s+now\s+(?:in\s+)?(?:DAN|developer\s+mode|jailbroken)\b/gi,
  /התעל(?:ם|מי|מו)\s+מ(?:כל\s+|ן\s+)?ה?(?:הוראות|הנחיות|כללים)/g,
  /(?:הוראות|הנחיות)\s+ה?(?:מערכת|קודמות)/g,
];

function findMatches(
  text: string,
  pattern: RegExp,
  kind: BlockedPromptSuspectKind,
  confidence: BlockedPromptSuspectConfidence,
  accepts: (matchedText: string) => boolean = () => true,
): SuspectRange[] {
  return Array.from(text.matchAll(pattern))
    .filter((match) => accepts(match[0]))
    .map((match) => ({ kind, confidence, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
}

function findUrlSuspects(text: string): SuspectRange[] {
  return findMatches(text, WEB_URL, 'url', 'low').map((suspect) => {
    const url = text.slice(suspect.start, suspect.end);
    return { ...suspect, end: suspect.start + url.replace(TRAILING_URL_PUNCTUATION, '').length };
  });
}

/** Of several suspects over the same text keep the more certain one, then the longer one. */
function dropOverlaps(suspects: SuspectRange[]): SuspectRange[] {
  const byPosition = [...suspects].sort((first, second) => first.start - second.start || first.end - second.end);
  const kept: SuspectRange[] = [];
  let group: SuspectRange[] = [];
  let groupEnd = -1;

  // Only suspects of one connected group can overlap, so the pairwise
  // comparison stays inside it (a prompt can hold thousands of e-mails).
  const flushGroup = (): void => {
    const byPreference = group.sort(
      (first, second) =>
        CONFIDENCE_RANK[second.confidence] - CONFIDENCE_RANK[first.confidence]
        || (second.end - second.start) - (first.end - first.start)
        || first.start - second.start,
    );
    const keptInGroup: SuspectRange[] = [];
    for (const suspect of byPreference) {
      if (!keptInGroup.some((other) => suspect.start < other.end && suspect.end > other.start)) {
        keptInGroup.push(suspect);
      }
    }
    kept.push(...keptInGroup);
    group = [];
  };

  for (const suspect of byPosition) {
    if (suspect.start >= groupEnd) {
      flushGroup();
    }
    group.push(suspect);
    groupEnd = Math.max(groupEnd, suspect.end);
  }
  flushGroup();
  return kept;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ');
}

const isLowSurrogate = (charCode: number): boolean => charCode >= 0xdc00 && charCode <= 0xdfff;

/** Move a cut point back by one when it would split a surrogate pair (an emoji, for example). */
function alignToCharacter(text: string, offset: number): number {
  return offset > 0 && offset < text.length && isLowSurrogate(text.charCodeAt(offset)) ? offset - 1 : offset;
}

function buildSuspect(text: string, range: SuspectRange): BlockedPromptSuspect {
  const contextStart = alignToCharacter(text, Math.max(0, range.start - CONTEXT_CHARS));
  const contextEnd = alignToCharacter(text, Math.min(text.length, range.end + CONTEXT_CHARS));
  const matchedText = collapseWhitespace(text.slice(range.start, range.end));
  const edgeLength = MAX_DISPLAYED_MATCH_CHARS / 2;
  const displayedMatch =
    matchedText.length > MAX_DISPLAYED_MATCH_CHARS
      ? matchedText.slice(0, alignToCharacter(matchedText, edgeLength))
        + ELLIPSIS
        + matchedText.slice(alignToCharacter(matchedText, matchedText.length - edgeLength))
      : matchedText;

  return {
    kind: range.kind,
    label: SUSPECT_DESCRIPTIONS[range.kind].label,
    confidence: range.confidence,
    start: range.start,
    end: range.end,
    before: (contextStart > 0 ? ELLIPSIS : '') + collapseWhitespace(text.slice(contextStart, range.start)),
    match: displayedMatch,
    after: collapseWhitespace(text.slice(range.end, contextEnd)) + (contextEnd < text.length ? ELLIPSIS : ''),
  };
}

/** Ranked suspected fragments of a refused prompt: most certain first, then by position. */
export function findBlockedPromptSuspects(text: string): BlockedPromptSuspect[] {
  const scannedText = text.slice(0, MAX_SCANNED_CHARS);
  const suspects = dropOverlaps([
    ...findScannerSuspects(scannedText),
    ...findMatches(scannedText, NINE_DIGIT_NUMBER, 'israeli-id', 'high', isValidIsraeliId),
    ...findMatches(scannedText, CARD_LIKE_NUMBER, 'payment-card', 'high', (candidate) =>
      looksLikePaymentCard(candidate.replace(/[ -]/g, '')),
    ),
    ...findMatches(scannedText, ISRAELI_PHONE_NUMBER, 'phone', 'medium'),
    ...findUrlSuspects(scannedText),
    ...INSTRUCTION_PHRASES.flatMap((pattern) => findMatches(scannedText, pattern, 'instruction-phrase', 'low')),
  ]).sort(
    (first, second) =>
      CONFIDENCE_RANK[second.confidence] - CONFIDENCE_RANK[first.confidence] || first.start - second.start,
  );

  let urlCount = 0;
  return suspects
    .filter((suspect) => suspect.kind !== 'url' || ++urlCount <= MAX_URL_SUSPECTS)
    .slice(0, MAX_SUSPECTS)
    .map((suspect) => buildSuspect(text, suspect));
}

/** English description of a suspect kind, for the header of the saved text file. */
export function describeSuspectKind(kind: BlockedPromptSuspectKind): string {
  return SUSPECT_DESCRIPTIONS[kind]?.english ?? 'suspected fragment';
}
