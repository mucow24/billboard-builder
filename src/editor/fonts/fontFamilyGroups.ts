/**
 * Groups the font picker's entries into families, for its menu.
 *
 * Every weight of a typeface is an entry of its own: "Barlow", "Barlow Light",
 * "Barlow Bold", "Barlow Black" (a Bold file is also the bold face of the
 * regular entry, for the Bold button; see `fontEntriesForFile`). The menu
 * shows those as one "Barlow" row with a submenu of weights. The grouping is by name alone: entries whose names differ only in
 * a weight word at the end belong together, and the one without a weight word
 * is the family's "Regular". Nothing about a document changes, and the flat
 * list, which the picker's arrow buttons step through, stays as it is.
 *
 * Pure: no DOM, so it is testable on its own.
 */
import { splitFontFamilyVariant } from '../document/fontFamilyVariant';

/** What a font is called in its family's submenu when its name has no weight word. */
export const REGULAR_VARIANT_LABEL = 'Regular';

export interface FontMenuMember<T> {
  option: T;
  /** The option's position in the flat list. */
  index: number;
  /** What the submenu calls it: its weight word, or "Regular". */
  label: string;
}

export type FontMenuEntry<T> =
  | { kind: 'font'; option: T; index: number }
  | { kind: 'family'; label: string; members: Array<FontMenuMember<T>> };

/** The names of one family are matched without regard to case, as the browser matches them. */
function familyKey(base: string): string {
  return base.trim().toLowerCase();
}

/**
 * The rows of the font menu for a flat list of fonts.
 *
 * Fonts that share a family, with at least two different weights between them,
 * become one family row, placed where the first of them stood; its members are
 * in weight order, lightest first. Every other font is a row of its own, in
 * list order.
 */
export function groupFontOptions<T extends { family: string }>(
  options: readonly T[],
): Array<FontMenuEntry<T>> {
  const splits = options.map((option) => splitFontFamilyVariant(option.family));
  const indexesByFamily = new Map<string, number[]>();
  splits.forEach((split, index) => {
    const key = familyKey(split.base);
    indexesByFamily.set(key, [...(indexesByFamily.get(key) ?? []), index]);
  });

  const entries: Array<FontMenuEntry<T>> = [];
  const emittedFamilies = new Set<string>();

  options.forEach((option, index) => {
    const key = familyKey(splits[index].base);
    const indexes = indexesByFamily.get(key) ?? [index];
    const distinctVariants = new Set(
      indexes.map((memberIndex) => (splits[memberIndex].variant ?? '').toLowerCase()),
    );
    if (distinctVariants.size < 2) {
      entries.push({ kind: 'font', option, index });
      return;
    }
    if (emittedFamilies.has(key)) {
      return;
    }
    emittedFamilies.add(key);

    const regularIndex = indexes.find((memberIndex) => splits[memberIndex].variant === null);
    entries.push({
      kind: 'family',
      label: splits[regularIndex ?? indexes[0]].base,
      members: indexes
        .slice()
        .sort((left, right) => splits[left].weight - splits[right].weight || left - right)
        .map((memberIndex) => ({
          option: options[memberIndex],
          index: memberIndex,
          label: splits[memberIndex].variant ?? REGULAR_VARIANT_LABEL,
        })),
    });
  });

  return entries;
}
