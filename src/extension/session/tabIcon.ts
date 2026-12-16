import * as fs from 'fs';
import * as path from 'path';
import type { TabAttentionKind } from '../types/webview-messages';

/**
 * Native editor-tab icon for ClaUi panels: a circle in the tab's color
 * (hollow and faded while sleeping), plus an optional unread dot.
 *
 * The unread dot sits in the top-right corner inside a transparent notch cut
 * out of the circle, so it reads on light and dark themes and stays distinct
 * even when the tab's own color is close to the dot color.
 */

/** Unread dot colors. Keep in sync with `.vertical-tab-attention-dot` in global.css. */
export const TAB_ATTENTION_COLORS: Record<TabAttentionKind, string> = {
  question: '#F14C4C',
  done: '#3794FF',
};

export interface TabIconSpec {
  color: string;
  sleeping: boolean;
  attention: TabAttentionKind | null;
}

export function buildTabIconSvg(spec: TabIconSpec): string {
  const { color } = spec;
  const base = spec.sleeping
    ? `<circle cx="8" cy="8" r="6.5" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-opacity="0.55"/>`
    : `<circle cx="8" cy="8" r="7" fill="${color}"/>`;
  if (!spec.attention) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${base}</svg>`;
  }
  const dotColor = TAB_ATTENTION_COLORS[spec.attention];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">` +
    `<defs><mask id="notch"><rect width="16" height="16" fill="#fff"/>` +
    `<circle cx="12" cy="4" r="5.2" fill="#000"/></mask></defs>` +
    `<g mask="url(#notch)">${base}</g>` +
    `<circle cx="12" cy="4" r="3.8" fill="${dotColor}"/></svg>`
  );
}

/**
 * Write the icon file for `spec` and return its path. Every variant (color x
 * sleeping x unread dot) gets its own file name: VS Code caches a tab icon by
 * URI, so rewriting one file with different content (e.g. a folder recolor,
 * then clearing the dot) could keep showing the old picture.
 */
export function writeTabIconFile(storageDir: string, fileStem: string, spec: TabIconSpec): string {
  const colorSafe = spec.color.replace(/[^a-zA-Z0-9]/g, '');
  const suffix =
    `-${colorSafe}` + (spec.sleeping ? '-sleeping' : '') + (spec.attention ? `-${spec.attention}` : '');
  fs.mkdirSync(storageDir, { recursive: true });
  const iconPath = path.join(storageDir, `${fileStem}${suffix}.svg`);
  fs.writeFileSync(iconPath, buildTabIconSvg(spec), 'utf-8');
  return iconPath;
}
