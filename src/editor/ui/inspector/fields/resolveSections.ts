import type { CanvasItem } from '../../../document/documentTypes';
import type { FontOption } from '../../fontMenuModel';
import type { Field, FieldCommit, Primitive, Section } from './fieldTypes';
import { sectionsFor } from './index';
import { sharedField } from './sharedField';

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
  /** What the field shows: its label, tooltip and limits, the same in any order of selection (sharedField.ts). */
  field: Field;
  disabled: boolean;
  /** The fonts a font menu lists, as the inspector was given them (the same list from render to render); none for any other field. */
  fonts: readonly FontOption[];
  state: FieldState;
  parts: Readonly<Record<string, FieldState>>;
  /** What `commit` writes to `item`, computed through that item's own field. */
  commit: (item: CanvasItem, commit: FieldCommit) => Partial<CanvasItem>;
}

export interface ResolvedSection {
  key: string;
  label: string;
  startsOpen: boolean;
  fields: readonly ResolvedField[];
}

/** A field is the same in two tables when its section, key, widget and scope are. */
const fieldId = (section: Section, field: Field) =>
  `${section.key}:${field.key}:${field.widget}${field.scope === undefined ? '' : `:${field.scope}`}`;

function fieldsById(sections: readonly Section[]): Map<string, Field> {
  return new Map(sections.flatMap((section) => section.fields.map((field) => [fieldId(section, field), field])));
}

function stateOf(values: readonly Primitive[]): FieldState {
  const firstValue = values[0] ?? null;
  const isMixed = values.some((value) => value !== firstValue);
  return { firstValue, isMixed, value: isMixed ? null : firstValue };
}

const NOTHING: Partial<CanvasItem> = {};

/**
 * What `field` writes to `item` for `commit`. A commit of another widget than
 * the field's writes nothing: none arises, since an item's own field is found
 * by an id that holds the widget.
 */
function write(field: Field, item: CanvasItem, commit: FieldCommit): Partial<CanvasItem> {
  switch (commit.widget) {
    case 'action':
      return field.widget === 'action' ? field.apply(item) : NOTHING;
    case 'number':
      return field.widget === 'number' ? field.set(item, commit.value) : NOTHING;
    case 'text':
    case 'color':
    case 'segmented':
    case 'fontFamily':
      return field.widget === commit.widget ? field.set(item, commit.value) : NOTHING;
    case 'checkbox':
    case 'toggle':
      return field.widget === commit.widget ? field.set(item, commit.value) : NOTHING;
    case 'dimensions':
      return field.widget === 'dimensions' ? field.apply(item, commit.action) : NOTHING;
    case 'formatting':
      return field.widget === 'formatting' ? field.apply(item, commit.action) : NOTHING;
    case 'gradientFill':
      return field.widget === 'gradientFill' ? field.apply(item, commit.action) : NOTHING;
    case 'toggles':
      return field.widget === 'toggles' ? field.set(item, commit.action.key, commit.action.value) : NOTHING;
  }
}

type Reader = (item: CanvasItem) => Primitive;

/** How a field reads an item: its value, and each of its parts. A toggle group has a part per option and no value. */
function readersOf(field: Field): { parts: Readonly<Record<string, Reader>>; value: Reader } {
  if (field.widget === 'toggles') {
    const parts = field.options.map((option): [string, Reader] => [option.key, (item) => field.get(item, option.key)]);
    return { parts: Object.fromEntries(parts), value: () => null };
  }
  return { parts: 'parts' in field ? field.parts : {}, value: field.get };
}

const NO_FONTS: readonly FontOption[] = [];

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
      const owned = own as Field[];
      const first = readersOf(field);
      const readers = owned.map(readersOf);
      // Each item through its own field; a part its field lacks, through the first item's.
      const read = (reader: (of: ReturnType<typeof readersOf>) => Reader | undefined) =>
        stateOf(items.map((item, index) => (reader(readers[index]) ?? reader(first))?.(item) ?? null));
      return [{
        field: sharedField(owned),
        disabled: field.disabled?.(items) ?? false,
        fonts: field.widget === 'fontFamily' ? fontOptions : NO_FONTS,
        state: read((of) => of.value),
        parts: Object.fromEntries(Object.keys(first.parts).map((name) => [name, read((of) => of.parts[name])])),
        commit: (item, commit) => write(ownField(item, id) ?? field, item, commit),
      }];
    });
    return fields.length > 0 ? [{ key: section.key, label: section.label, startsOpen: section.startsOpen, fields }] : [];
  });
}
