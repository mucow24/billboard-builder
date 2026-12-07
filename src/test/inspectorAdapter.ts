/**
 * The one way tests read the selection inspector's model: what it shows for a
 * selection, and what a field's commit writes to an item. A rewrite of the
 * model (src/editor/ui/inspector/fields/) changes this file and leaves the
 * tests that use it, and the goldens of
 * src/editor/ui/inspector/inspectorPinned.test.ts, as they are.
 */
import type {
  CanvasItem,
  DocumentFontReference,
  UploadedFont,
} from '../editor/document/documentTypes';
import type { Field, SelectOption } from '../editor/ui/inspector/fields/fieldTypes';
import { resolveSections } from '../editor/ui/inspector/fields/resolveSections';
import { buildFontOptions } from '../editor/ui/inspector/inspectorModel';

export type { DimensionAction } from '../editor/ui/inspector/fields/fieldTypes';

/** The kind of control each widget was before the inspector's widgets were rebuilt, as the goldens name it. */
const CONTROLS: Partial<Record<Field['widget'], string>> = {
  checkbox: 'boolean',
  color: 'color',
  number: 'number',
  text: 'text',
};

export interface InspectorEnvironmentOptions {
  availableFonts?: UploadedFont[];
  canvasSize?: { height: number; width: number };
  fonts?: DocumentFontReference[];
}

/** One part of a compound field, such as the height or the lock beside W. */
export interface InspectorPartView {
  mixed: boolean;
  value: unknown;
}

/** The settings a field may carry. A view has only those its field sets. */
interface FieldSettings {
  digits?: number;
  integer?: boolean;
  max?: number;
  min?: number;
  multiline?: boolean;
  slider?: boolean;
  sliderDetentThreshold?: number;
  sliderDetentValue?: number;
  step?: number;
  textMax?: number;
  textMin?: number;
  tooltip?: string;
}

/** The settings in the order a golden lists them. */
export const INSPECTOR_FIELD_SETTINGS: readonly (keyof FieldSettings)[] = [
  'tooltip',
  'multiline',
  'integer',
  'digits',
  'step',
  'min',
  'max',
  'textMin',
  'textMax',
  'slider',
  'sliderDetentValue',
  'sliderDetentThreshold',
];

export interface InspectorFieldView extends FieldSettings {
  /** The kind of control: number, text, boolean, color, select or custom. */
  control: string;
  disabled: boolean;
  /** The first selected item's value, which a colour swatch shows even when mixed. */
  firstValue: unknown;
  key: string;
  label: string;
  mixed: boolean;
  options: SelectOption[];
  parts: Record<string, InspectorPartView>;
  section: string;
  /** Null when mixed. */
  value: unknown;
  /** What a commit of `value` from this field writes to `item`, one of the selected items. */
  commit: (item: CanvasItem, value: unknown) => Partial<CanvasItem>;
}

export interface InspectorSectionView {
  fields: InspectorFieldView[];
  key: string;
  label: string;
}

/** The inspector's sections and fields for a selection, in display order. */
export function inspectSelection(
  items: CanvasItem[],
  { availableFonts = [], canvasSize, fonts = [] }: InspectorEnvironmentOptions = {},
): InspectorSectionView[] {
  const fontOptions = buildFontOptions(availableFonts, fonts);
  return resolveSections(items, { canvasSize, fontOptions }).map((section) => ({
    key: section.key,
    label: section.label,
    fields: section.fields.map(({ commit, disabled, field, options, parts, state }) => {
      const settings: Record<string, unknown> = {};
      for (const name of INSPECTOR_FIELD_SETTINGS) {
        const setting = (field as FieldSettings)[name];
        if (setting !== undefined) settings[name] = setting;
      }
      return {
        ...settings,
        control: CONTROLS[field.widget] ?? 'custom',
        disabled,
        firstValue: state.firstValue,
        key: field.key,
        label: field.label,
        mixed: state.isMixed,
        options: [...options],
        parts: Object.fromEntries(
          Object.entries(parts).map(([name, part]) => [name, { mixed: part.isMixed, value: part.value }]),
        ),
        section: section.key,
        value: state.value,
        commit,
      };
    }),
  }));
}

/** The fields of a selection in display order, section by section. */
export function inspectFields(
  items: CanvasItem[],
  options?: InspectorEnvironmentOptions,
): InspectorFieldView[] {
  return inspectSelection(items, options).flatMap((section) => section.fields);
}

/** One field of a selection by its key, and optionally its section. */
export function inspectField(
  items: CanvasItem[],
  key: string,
  { section, ...options }: InspectorEnvironmentOptions & { section?: string } = {},
): InspectorFieldView | undefined {
  return inspectFields(items, options).find(
    (field) => field.key === key && (section === undefined || field.section === section),
  );
}
