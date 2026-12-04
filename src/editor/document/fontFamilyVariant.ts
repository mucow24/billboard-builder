/**
 * The weight word at the end of a font-list entry's name.
 *
 * Every weight of a typeface is an entry of its own: "Barlow", "Barlow Light",
 * "Barlow Bold". Entries whose names differ only in a weight word at the end
 * belong together: the font menu groups them by it (`groupFontOptions`), and
 * bold text is drawn by it (`resolveBoldFont`).
 *
 * Pure: no DOM, so it is testable on its own, and the document's own code can
 * use it.
 */

const REGULAR_WEIGHT = 400;

/**
 * The weight words a family name can end in, with the CSS weight each stands
 * for. A two-part word may be written with or without the space ("Extra Light",
 * "ExtraLight", "Extralight"). "Bold" is one of them: a Bold file is listed as
 * the family's "<Family> Bold" entry, as well as being the bold face of its
 * regular entry.
 */
const WEIGHT_WORDS: ReadonlyArray<readonly [pattern: string, weight: number]> = [
  ['hairline', 50],
  ['thin', 100],
  ['extra ?light', 200],
  ['ultra ?light', 200],
  ['light', 300],
  ['medium', 500],
  ['semi ?bold', 600],
  ['demi ?bold', 600],
  ['bold', 700],
  ['extra ?bold', 800],
  ['ultra ?bold', 800],
  ['black', 900],
  ['heavy', 900],
  ['extra ?black', 950],
  ['ultra ?black', 950],
];

// The name before the weight word is matched lazily, so the longest weight word
// the name ends in is the one found: "Extra Light", not "Light".
const WEIGHT_SUFFIX = new RegExp(
  `^(.*?\\S) +(${WEIGHT_WORDS.map(([pattern]) => pattern).join('|')})$`,
  'i',
);

const WEIGHT_MATCHERS = WEIGHT_WORDS.map(
  ([pattern, weight]) => [new RegExp(`^${pattern}$`, 'i'), weight] as const,
);

export interface FontFamilyVariant {
  /** The name without its weight word: "Barlow" for "Barlow Extra Light". */
  base: string;
  /** The weight word as the name writes it ("Extra Light"), or null when it has none. */
  variant: string | null;
  /** The CSS weight the weight word stands for; 400 when there is none. */
  weight: number;
}

/** Splits a picker entry's name into its family and its weight word. */
export function splitFontFamilyVariant(family: string): FontFamilyVariant {
  const match = WEIGHT_SUFFIX.exec(family.trim());
  if (!match) {
    return { base: family, variant: null, weight: REGULAR_WEIGHT };
  }
  const [, base, variant] = match;
  const weight =
    WEIGHT_MATCHERS.find(([matcher]) => matcher.test(variant))?.[1] ?? REGULAR_WEIGHT;
  return { base, variant, weight };
}
