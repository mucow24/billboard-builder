import type { CanvasItem, TextCanvasItem } from '../document/documentTypes';
import type { EditorAction } from './editorActions';

/** The styles a whole text item has on or off, in the order the inspector's Formatting buttons show them. */
export const TEXT_STYLE_TOGGLES = ['bold', 'italic', 'underline', 'strikethrough'] as const;

export type TextStyleToggle = (typeof TEXT_STYLE_TOGGLES)[number];

type UpdateNodeCommand = Extract<EditorAction, { type: 'update_node' }>;

/** Whether all of `item`'s text has `style`. */
export function hasTextStyle(item: TextCanvasItem, style: TextStyleToggle): boolean {
  switch (style) {
    case 'bold':
      return item.fontWeight === 'bold';
    case 'italic':
      return item.fontStyle === 'italic';
    default:
      return item[style];
  }
}

/** The change that turns `style` on or off for a text item. */
export function textStyleChange(style: TextStyleToggle, on: boolean): Partial<TextCanvasItem> {
  switch (style) {
    case 'bold':
      return { fontWeight: on ? 'bold' : 'normal' };
    case 'italic':
      return { fontStyle: on ? 'italic' : 'normal' };
    default:
      return { [style]: on };
  }
}

/**
 * Commands that toggle bold or italic on the text items among `items`; other
 * kinds are left alone. As with the inspector's B and I buttons, a selection
 * that is only partly bold (or italic) is turned on, and it is turned off only
 * when every text item already has the style. Items already in the target
 * state get no command, and no text items means no commands.
 */
export function buildTextStyleToggleCommands(
  items: CanvasItem[],
  style: TextStyleToggle,
): UpdateNodeCommand[] {
  const textItems = items.filter((item): item is TextCanvasItem => item.kind === 'text');
  if (textItems.length === 0) {
    return [];
  }
  const on = !textItems.every((item) => hasTextStyle(item, style));
  const changes = textStyleChange(style, on);
  return textItems
    .filter((item) => hasTextStyle(item, style) !== on)
    .map((item) => ({ type: 'update_node', itemId: item.id, changes }));
}
