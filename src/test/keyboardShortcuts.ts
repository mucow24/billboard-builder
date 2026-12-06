import type { CanvasTool } from '../editor/document/documentTypes';

// README's Keyboard Shortcuts tables, as plain lists: docs.test.ts checks
// that README shows exactly these rows, in this order. The tools' keys come
// from TOOL_HOTKEYS (src/editor/core/toolHotkeys.ts), which the shortcuts act
// on; the other rows are written here by hand, beside nothing that runs them:
// a shortcut added to or changed in src/app/editorShortcuts.ts or the font
// menu (src/editor/ui/fontMenuModel.ts) is added or changed here too, and
// README then follows.

/** The name README gives each tool in its Tools table. */
export const README_TOOL_NAMES: Readonly<Record<CanvasTool, string>> = {
  select: 'Select',
  pan: 'Hand (pan)',
  zoom: 'Zoom',
  text: 'Text',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  ngon: 'N-gon',
  polygon: 'Polygon',
  line: 'Line',
};

export interface ShortcutRow {
  keys: string;
  does: string;
}

/** README's Editing table. On macOS, Cmd works wherever Ctrl is listed. */
export const EDITING_SHORTCUTS: readonly ShortcutRow[] = [
  { keys: 'Ctrl+Z', does: 'Undo' },
  { keys: 'Ctrl+Y / Ctrl+Shift+Z', does: 'Redo' },
  { keys: 'Ctrl+C', does: 'Copy' },
  { keys: 'Ctrl+X', does: 'Cut' },
  { keys: 'Ctrl+V', does: 'Paste' },
  { keys: 'Ctrl+D', does: 'Duplicate' },
  { keys: 'Ctrl+B', does: 'Bold the selected text, or unbold it when all of it is bold' },
  { keys: 'Ctrl+I', does: 'Italicize the selected text, or straighten it when all of it is italic' },
  { keys: 'Ctrl+A', does: 'Select all' },
  { keys: 'Ctrl+S', does: 'Save to the library' },
  {
    keys: 'Alt+Click',
    does: 'Select through the items under the cursor: each click steps to the next one down, including locked and covered items; a group is selected first, then each of its items under the cursor',
  },
  {
    keys: 'Alt+Drag a corner handle',
    does: 'Scales the selection like a picture of itself: the resize is proportional, and font sizes, letter spacing, padding, outlines, corner radii, shadows and blur scale with the boxes',
  },
  {
    keys: 'Drag over a covered selected item',
    does: 'Moves the selection, even when another item is on top; a click there selects the top item',
  },
  { keys: 'Ctrl+G', does: 'Group' },
  { keys: 'Ctrl+Shift+G', does: 'Ungroup' },
  { keys: 'Delete / Backspace', does: 'Delete selected' },
  { keys: 'Escape', does: 'Select the parent group; with nothing above, deselect and switch to the Select tool' },
  { keys: 'Arrow keys', does: 'Nudge (1px)' },
  { keys: 'Shift+Arrow keys', does: 'Nudge (5px)' },
  { keys: 'Ctrl+Up / Ctrl+Down', does: 'Bring forward / send backward' },
  { keys: 'Ctrl+Shift+Up / Ctrl+Shift+Down', does: 'Bring to front / send to back' },
  { keys: '1 / 2 / 3', does: 'Open the Properties / Layers / Favorites tab, or collapse it when it is already open' },
  { keys: 'Hold Space', does: 'Pan by dragging, with any tool' },
  { keys: 'Hold F', does: 'Dim everything outside the canvas, to show what an export covers' },
];

/** README's Font menu table. */
export const FONT_MENU_SHORTCUTS: readonly ShortcutRow[] = [
  { keys: 'Up / Down, Home / End', does: 'Move through the fonts of every section' },
  { keys: 'Enter / Space', does: "Pick the font, or open a typeface's weights" },
  { keys: 'Left / Right', does: "Open a typeface's weights / go back from them" },
  { keys: '*', does: 'Star the font, or take its star away' },
  {
    keys: 'Tab / Shift+Tab',
    does: 'Move between the section headers, the import commands and the fonts; past either end, leave the menu',
  },
  { keys: 'Escape', does: 'Close the weights, then the menu' },
];
