import type { CanvasTool } from '../document/documentTypes';

/**
 * The key that picks each tool, as `getShortcutKey` reports it: the one table
 * the shortcuts act on and the tool palette names in its tooltips.
 */
export const TOOL_HOTKEYS: Readonly<Record<CanvasTool, string>> = {
  select: 'v',
  pan: 'h',
  zoom: 'z',
  text: 't',
  rectangle: 'r',
  ellipse: 'o',
  ngon: 'g',
  polygon: 'p',
  line: 'l',
};

/** The tool `key` picks, if any. */
export function toolForHotkey(key: string): CanvasTool | undefined {
  return (Object.keys(TOOL_HOTKEYS) as CanvasTool[]).find((tool) => TOOL_HOTKEYS[tool] === key);
}
