import { hasTextStyle, TEXT_STYLE_TOGGLES, textStyleChange } from '../../../core/textStyleToggle';
import type { CanvasItem, TextAlign, TextPadding, TextVerticalAlign } from '../../../document/documentTypes';
import {
  BLUR_SECTION,
  closedSection,
  FILL_SECTION,
  APPEARANCE_SECTION,
  openSection,
  POSITION_X_FIELD,
  POSITION_Y_FIELD,
  ROTATION_FIELD,
  SHADOW_SECTION,
  strokeSection,
} from './commonFields';
import { DIMENSIONS_FIELD } from './dimensionsField';
import type { Field, NumberField, Section } from './fieldTypes';

const TEXT_CONTENT_TOOLTIP =
  'The words shown in this text box. Press Enter to start a new line. ' +
  'Tags style part of the text: <b>bold</b>, <i>italic</i>, <u>underline</u>, ' +
  '<s>strikethrough</s>, <color=red>colour</color>, ' +
  '<gradient start=red end=blue angle=90>gradient</gradient>. ' +
  'Text inside <noparse> and </noparse> is shown as typed.';

const TEXT_SECTION_FIELDS: readonly Field[] = [
  {
    widget: 'text',
    key: 'text',
    label: 'Text content',
    tooltip: TEXT_CONTENT_TOOLTIP,
    multiline: true,
    get: (item) => (item.kind === 'text' ? item.text : ''),
    set: (_item, text) => ({ text }),
  },
  {
    widget: 'fontFamily',
    key: 'fontFamily',
    label: 'Font',
    tooltip: 'Typeface used for the text.',
    get: (item) => (item.kind === 'text' ? item.fontFamily : ''),
    set: (_item, fontFamily) => ({ fontFamily }),
  },
  {
    widget: 'number',
    key: 'fontSize',
    label: 'Size',
    tooltip: 'Font size in pixels.',
    // A scaling resize (Alt-drag on a corner) leaves fractional sizes.
    digits: 2,
    max: 500,
    min: 1,
    slider: true,
    step: 1,
    textMax: Infinity,
    get: (item) => (item.kind === 'text' ? item.fontSize : 0),
    set: (_item, fontSize) => ({ fontSize }),
  },
  // Four buttons side by side, each on or off by itself: a part per style
  // carries its state, so each button shows its own "mixed".
  {
    widget: 'formatting',
    key: 'formatting',
    label: 'Formatting',
    tooltip: 'Make the text bold, italic, underlined or struck through.',
    get: () => null,
    parts: Object.fromEntries(
      TEXT_STYLE_TOGGLES.map((style) => [style, (item: CanvasItem) => item.kind === 'text' && hasTextStyle(item, style)]),
    ),
    apply: (_item, { style, value }) => textStyleChange(style, value),
  },
  {
    widget: 'segmented',
    key: 'align',
    label: 'Align',
    tooltip: 'Line the text up with the left, center or right of its box.',
    options: [
      { label: 'Left', value: 'left' },
      { label: 'Center', value: 'center' },
      { label: 'Right', value: 'right' },
    ],
    buttons: {
      left: { ariaLabel: 'Align left', glyph: '≡' },
      center: { ariaLabel: 'Align center', glyph: '≣' },
      right: { ariaLabel: 'Align right', glyph: '≡' },
    },
    get: (item) => (item.kind === 'text' ? item.align : 'left'),
    set: (_item, align) => ({ align: align as TextAlign }),
  },
  {
    widget: 'segmented',
    key: 'verticalAlign',
    label: 'V. Align',
    tooltip: 'Place the text at the top, middle or bottom of its box.',
    options: [
      { label: 'Top', value: 'top' },
      { label: 'Middle', value: 'middle' },
      { label: 'Bottom', value: 'bottom' },
    ],
    buttons: {
      top: { ariaLabel: 'Align top', glyph: '⇡' },
      middle: { ariaLabel: 'Align middle', glyph: '⇕' },
      bottom: { ariaLabel: 'Align bottom', glyph: '⇣' },
    },
    get: (item) => (item.kind === 'text' ? item.verticalAlign : 'top'),
    set: (_item, verticalAlign) => ({ verticalAlign: verticalAlign as TextVerticalAlign }),
  },
];

/** One side of the text's padding; the write keeps the item's own other sides. */
function paddingField(side: keyof TextPadding, label: string, tooltip: string): NumberField {
  return {
    widget: 'number',
    key: `padding${side[0].toUpperCase()}${side.slice(1)}`,
    label,
    tooltip,
    digits: 1,
    get: (item) => (item.kind === 'text' ? item.padding[side] : 0),
    set: (item, value) => (item.kind === 'text' ? { padding: { ...item.padding, [side]: value } } : {}),
  };
}

const ADVANCED_TEXT_FIELDS: readonly Field[] = [
  {
    widget: 'number',
    key: 'lineHeight',
    label: 'Line height',
    tooltip:
      'Spacing between lines, as a multiple of the font size. 1 means each line is exactly as tall as the font size. 0 puts every line on the first, and negative values stack the lines upward.',
    digits: 1,
    max: 2,
    min: 0,
    slider: true,
    step: 0.1,
    textMax: Infinity,
    textMin: -Infinity,
    get: (item) => (item.kind === 'text' ? item.lineHeight : 0),
    set: (_item, lineHeight) => ({ lineHeight }),
  },
  {
    widget: 'number',
    key: 'letterSpacing',
    label: 'Character spacing',
    tooltip: 'Extra space between letters, in pixels. Negative values pull letters closer together.',
    digits: 1,
    max: 50,
    min: -50,
    slider: true,
    sliderDetentThreshold: 1.5,
    sliderDetentValue: 0,
    step: 0.1,
    textMax: Infinity,
    textMin: -Infinity,
    get: (item) => (item.kind === 'text' ? item.letterSpacing : 0),
    set: (_item, letterSpacing) => ({ letterSpacing }),
  },
  paddingField('top', 'Padding top', 'Space between the top of the box and the text, in pixels.'),
  paddingField('right', 'Padding right', 'Space between the right edge of the box and the text, in pixels.'),
  paddingField('bottom', 'Padding bottom', 'Space between the bottom of the box and the text, in pixels.'),
  paddingField('left', 'Padding left', 'Space between the left edge of the box and the text, in pixels.'),
];

export const TEXT_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  FILL_SECTION,
  strokeSection({
    colorTooltip: 'Color of the outline around the letters.',
    widthTooltip:
      'Thickness of the outline around the letters, in pixels. Half of it lies outside each letter ' +
      'and half behind it. 0 removes it.',
    min: 0,
  }),
  openSection('text', 'Text', TEXT_SECTION_FIELDS),
  closedSection('geometry', 'Geometry', [POSITION_X_FIELD, POSITION_Y_FIELD, DIMENSIONS_FIELD, ROTATION_FIELD]),
  closedSection('advancedText', 'Advanced text', ADVANCED_TEXT_FIELDS),
  BLUR_SECTION,
  SHADOW_SECTION,
];
