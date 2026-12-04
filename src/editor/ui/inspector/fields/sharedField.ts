/**
 * The one field a mixed selection shows for a property that each selected
 * item's own table describes. Nothing in it depends on the order of selection:
 *
 * - Limits are the intersection of the items' own: the largest min and the
 *   smallest max, for the slider and for the text box alike; the finest step
 *   and the most digits; whole numbers when any item takes only those; a
 *   slider when every item has one; a detent only where every item has it.
 * - The label and the tooltip are the items' own when they all agree, and the
 *   family's generic (the field's `generic`) where they differ. A test checks
 *   that every field two tables describe differently declares a generic.
 *
 * Reads and writes are not merged: each item is read and written through its
 * own field (resolveSections.ts).
 */
import type { Field, NumberField } from './fieldTypes';

/** The one value every field has, or undefined when they differ. */
function agreed<T>(values: readonly T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

/** What the fields show where they differ: the generic, or, if a table lacks one, the alphabetically first. */
function shownText(values: readonly (string | undefined)[], generic: string | undefined): string | undefined {
  if (values.every((value) => value === values[0])) return values[0];
  return generic ?? values.filter((value) => value !== undefined).sort()[0];
}

const largest = (values: readonly number[]) => Math.max(...values);
const smallest = (values: readonly number[]) => Math.min(...values);

/** A text box's bound, which is the slider's own when the field sets none; undefined when no field sets one. */
function textBound(
  fields: readonly NumberField[],
  own: (field: NumberField) => number | undefined,
  slider: (field: NumberField) => number | undefined,
  pick: (values: readonly number[]) => number,
): number | undefined {
  if (fields.every((field) => own(field) === undefined)) return undefined;
  const bounds = fields.map((field) => own(field) ?? slider(field)).filter((bound) => bound !== undefined);
  return bounds.length > 0 ? pick(bounds) : undefined;
}

/** A limit every field sets, combined; undefined when one leaves it open. */
function bound(fields: readonly NumberField[], read: (field: NumberField) => number | undefined, pick: (values: readonly number[]) => number) {
  const bounds = fields.map(read);
  return bounds.every((value) => value !== undefined) ? pick(bounds) : undefined;
}

function sharedLimits(fields: readonly NumberField[]): Partial<NumberField> {
  const digits = fields.map((field) => field.digits).filter((value) => value !== undefined);
  return {
    min: bound(fields, (field) => field.min, largest),
    max: bound(fields, (field) => field.max, smallest),
    textMin: textBound(fields, (field) => field.textMin, (field) => field.min, largest),
    textMax: textBound(fields, (field) => field.textMax, (field) => field.max, smallest),
    step: bound(fields, (field) => field.step, smallest),
    digits: digits.length > 0 ? largest(digits) : undefined,
    integer: fields.some((field) => field.integer) || undefined,
    slider: fields.every((field) => field.slider) || undefined,
    sliderDetentValue: agreed(fields.map((field) => field.sliderDetentValue)),
    sliderDetentThreshold: agreed(fields.map((field) => field.sliderDetentThreshold)),
  };
}

/**
 * The field to show for `fields`, the selected items' own fields for one
 * property (all of one widget). The first one's reads and writes are kept, as
 * nothing but its look is taken from it.
 */
export function sharedField(fields: readonly Field[]): Field {
  const [first] = fields;
  if (fields.every((field) => field === first)) return first;
  const generic = fields.find((field) => field.generic)?.generic;
  const text = {
    label: shownText(fields.map((field) => field.label), generic?.label) ?? first.label,
    tooltip: shownText(fields.map((field) => field.tooltip), generic?.tooltip),
  };
  if (first.widget !== 'number') return { ...first, ...text };
  return { ...first, ...text, ...sharedLimits(fields as readonly NumberField[]) };
}
