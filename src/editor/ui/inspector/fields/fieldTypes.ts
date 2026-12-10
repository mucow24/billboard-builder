/**
 * The inspector's fields as data. A kind of item has a static table of
 * sections (see index.ts); each field reads a primitive from one item and
 * computes its write from the item it changes. No getter returns an object, so
 * "Mixed" is always a comparison of primitives, and no write carries one
 * item's values to another.
 *
 * Nothing in this folder imports React: FieldRenderer.tsx draws a field by
 * its widget.
 */
import type { TextStyleToggle } from '../../../core/textStyleToggle';
import type { CanvasItem } from '../../../document/documentTypes';

/** What a field reads from one item. Null where the item has nothing to show, such as a shape's original size. */
export type Primitive = string | number | boolean | null;

export interface SelectOption {
  label: string;
  value: string;
}

export type GradientFillAction =
  | { kind: 'primaryColor'; value: string }
  | { kind: 'secondaryColor'; value: string }
  | { kind: 'swap' }
  | { kind: 'toggleGradient'; value: boolean };

export type DimensionAction =
  | { kind: 'absWidth'; value: number }
  | { kind: 'absHeight'; value: number }
  | { kind: 'pctWidth'; value: number }
  | { kind: 'pctHeight'; value: number }
  | { kind: 'setLock'; value: boolean }
  | { kind: 'resetOriginal' };

/** What a click on one of the Formatting buttons asks for. */
export interface TextFormattingAction {
  style: TextStyleToggle;
  value: boolean;
}

/** What one click on a toggle group commits: the option it turns, and to what. */
export interface ToggleGroupAction {
  key: string;
  value: boolean;
}

/** The limits and look of a number box and its slider. */
export interface NumberSettings {
  digits?: number;
  /** A whole-number field, such as a count. */
  integer?: boolean;
  max?: number;
  min?: number;
  slider?: boolean;
  sliderDetentThreshold?: number;
  sliderDetentValue?: number;
  step?: number;
  textMax?: number;
  textMin?: number;
}

interface FieldBase {
  key: string;
  label: string;
  /** One or two sentences explaining the property, shown when the pointer rests on its label. */
  tooltip?: string;
  /**
   * The family's own name and tooltip, which a mixed selection shows when its
   * items' fields name the property differently (a text's outline and a
   * line's stroke). Required wherever two tables differ; see sharedField.ts.
   */
  generic?: { label?: string; tooltip?: string };
  /**
   * Where a field of this key means one thing: a mixed selection shows it only
   * when every item's field has the same scope. A generator's settings are
   * scoped to its kind, since kinds reuse a key with another meaning (rotation
   * is degrees in Burst and a fraction of a turn in Shapes).
   */
  scope?: string;
  /** Whether the field is greyed out, which depends on the whole selection. */
  disabled?: (items: readonly CanvasItem[]) => boolean;
}

/** A field that shows one value and writes one value. */
interface ValueField<TWidget extends string, TValue extends Primitive> extends FieldBase {
  widget: TWidget;
  get: (item: CanvasItem) => TValue;
  set: (item: CanvasItem, value: TValue) => Partial<CanvasItem>;
}

export interface NumberField extends ValueField<'number', number>, NumberSettings {}

export interface TextField extends ValueField<'text', string> {
  multiline?: boolean;
}

export type CheckboxField = ValueField<'checkbox', boolean>;

export type ColorField = ValueField<'color', string>;

/** An on/off button with a glyph: the image's Mirror, which is applied when drawing. */
export type ToggleField = ValueField<'toggle', boolean>;

/** Text alignment: one button per option. */
export interface SegmentedField extends ValueField<'segmented', string> {
  options: readonly SelectOption[];
  /** Each option's button, by option value: its accessible name and its glyph. */
  buttons: Readonly<Record<string, { ariaLabel: string; glyph: string }>>;
}

/** The font menu. Its options are the fonts of the document and the session. */
export type FontFamilyField = ValueField<'fontFamily', string>;

/** A one-click button with no state to show, such as Reset crop. */
export interface ActionField extends FieldBase {
  widget: 'action';
  /** 'mirror': a mirror glyph beside the label. 'text': a button that names itself. */
  look: 'mirror' | 'text';
  get: (item: CanvasItem) => Primitive;
  apply: (item: CanvasItem) => Partial<CanvasItem>;
}

/** A field of several parts, each read as a primitive, written by an action. */
interface CompoundField<TWidget extends string, TAction> extends FieldBase {
  widget: TWidget;
  get: (item: CanvasItem) => Primitive;
  parts: Readonly<Record<string, (item: CanvasItem) => Primitive>>;
  apply: (item: CanvasItem, action: TAction) => Partial<CanvasItem>;
}

export interface GradientFillField extends CompoundField<'gradientFill', GradientFillAction> {
  /**
   * A row of its own, labelled with `label`, its second color named
   * `secondaryLabel` (a generator's gradient color). Without it the widget sits
   * under its section's title, its colors named Fill and Secondary fill.
   */
  row?: { secondaryLabel: string };
}

export type DimensionsField = CompoundField<'dimensions', DimensionAction>;

/** Bold, italic, underline and strikethrough: one part per style. */
export type FormattingField = CompoundField<'formatting', TextFormattingAction>;

/**
 * Independent on/off options under one label, such as a generator's Shape
 * Types. Each option is read and written by itself: no control holds a whole
 * set, so a click never carries one item's set to another.
 */
export interface TogglesField extends FieldBase {
  widget: 'toggles';
  options: readonly { icon?: string; key: string; label: string }[];
  get: (item: CanvasItem, optionKey: string) => boolean;
  set: (item: CanvasItem, optionKey: string, on: boolean) => Partial<CanvasItem>;
}

export type Field =
  | ActionField
  | CheckboxField
  | ColorField
  | DimensionsField
  | FontFamilyField
  | FormattingField
  | GradientFillField
  | NumberField
  | SegmentedField
  | TextField
  | ToggleField
  | TogglesField;

/**
 * What a field's control commits: by its widget, the value to write or the
 * action asked for. A commit reaches each selected item through that item's
 * own field of the same widget (`resolveSections`).
 */
export type FieldCommit =
  | { widget: 'action' }
  | { widget: 'number'; value: number }
  | { widget: 'text' | 'color' | 'segmented' | 'fontFamily'; value: string }
  | { widget: 'checkbox' | 'toggle'; value: boolean }
  | { widget: 'dimensions'; action: DimensionAction }
  | { widget: 'formatting'; action: TextFormattingAction }
  | { widget: 'gradientFill'; action: GradientFillAction }
  | { widget: 'toggles'; action: ToggleGroupAction };

export interface Section {
  key: string;
  label: string;
  /** Whether the section is open when the inspector first shows it. */
  startsOpen: boolean;
  /** In display order. */
  fields: readonly Field[];
}
