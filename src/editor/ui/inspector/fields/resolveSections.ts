import type { CanvasItem } from '../../../document/documentTypes';
import type { FontOption } from '../../fontMenuModel';
import type { Field, Primitive, Section, SelectOption } from './fieldTypes';
import { sectionsFor } from './index';

export interface InspectorEnvironment {
  /** Size of the document canvas. Generators draw across all of it, whatever the layer's own box. */
  canvasSize?: { height: number; width: number };
  /** The fonts the font menu lists. */
  fontOptions: readonly FontOption[];
}

/** What a field, or one part of it, shows for the selection. */
export interface FieldState {
  /** The first selected item's value, which a colour swatch shows even when mixed. */
  firstValue: Primitive;
  isMixed: boolean;
  /** Null when mixed. */
  value: Primitive;
}

export interface ResolvedField {
  /** The first selected item's field: its label, tooltip and limits are the ones shown. */
  field: Field;
  disabled: boolean;
  options: readonly SelectOption[];
  state: FieldState;
  parts: Readonly<Record<string, FieldState>>;
  /** What a commit of `value` writes to `item`, computed through that item's own field. */
  commit: (item: CanvasItem, value: unknown) => Partial<CanvasItem>;
}

export interface ResolvedSection {
  key: string;
  label: string;
  startsOpen: boolean;
  fields: readonly ResolvedField[];
}

/** A field is the same in two tables when its section, key and widget are. */
const fieldId = (section: Section, field: Field) => `${section.key}:${field.key}:${field.widget}`;

function fieldsById(sections: readonly Section[]): Map<string, Field> {
  return new Map(sections.flatMap((section) => section.fields.map((field) => [fieldId(section, field), field])));
}

function stateOf(values: readonly Primitive[]): FieldState {
  const firstValue = values[0] ?? null;
  const isMixed = values.some((value) => value !== firstValue);
  return { firstValue, isMixed, value: isMixed ? null : firstValue };
}

/** What `field` writes to `item` for a commit of `value`, typed by the field's widget. */
function write(field: Field, item: CanvasItem, value: unknown): Partial<CanvasItem> {
  switch (field.widget) {
    case 'action':
      return field.apply(item);
    case 'dimensions':
    case 'formatting':
    case 'gradientFill':
    case 'toggles':
      return field.apply(item, value as never);
    default:
      return field.set(item, value as never);
  }
}

function optionsOf(field: Field, fontOptions: readonly FontOption[]): readonly SelectOption[] {
  if (field.widget === 'segmented') return field.options;
  if (field.widget !== 'fontFamily') return [];
  return fontOptions.map((font) => ({ kind: font.kind, label: font.family, sourceName: font.sourceName, value: font.family }));
}

/**
 * The sections and fields the inspector shows for a selection, in the first
 * item's display order. A field is shown when every selected item's own table
 * has it, and each item's value is read through its own field.
 */
export function resolveSections(
  items: readonly CanvasItem[],
  { canvasSize, fontOptions }: InspectorEnvironment,
): ResolvedSection[] {
  if (items.length === 0) return [];
  const tables = items.map((item) => fieldsById(sectionsFor(item, canvasSize)));
  const ownField = (item: CanvasItem, id: string) => fieldsById(sectionsFor(item, canvasSize)).get(id);

  return sectionsFor(items[0], canvasSize).flatMap((section) => {
    const fields = section.fields.flatMap((field): ResolvedField[] => {
      const id = fieldId(section, field);
      const own = tables.map((table) => table.get(id));
      if (!own.every((candidate) => candidate !== undefined)) return [];
      const read = (part: (owned: Field) => ((item: CanvasItem) => Primitive) | undefined) =>
        stateOf(items.map((item, index) => (part(own[index] as Field) ?? part(field))?.(item) ?? null));
      const partNames = 'parts' in field ? Object.keys(field.parts) : [];
      return [{
        field,
        disabled: field.disabled?.(items) ?? false,
        options: optionsOf(field, fontOptions),
        state: read((owned) => owned.get),
        parts: Object.fromEntries(
          partNames.map((name) => [name, read((owned) => ('parts' in owned ? owned.parts[name] : undefined))]),
        ),
        commit: (item, value) => write(ownField(item, id) ?? field, item, value),
      }];
    });
    return fields.length > 0 ? [{ key: section.key, label: section.label, startsOpen: section.startsOpen, fields }] : [];
  });
}
