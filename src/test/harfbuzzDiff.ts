/**
 * The differential test of the GSUB port (src/editor/text/glyphSubstitution.ts)
 * against HarfBuzz, step A10 of docs/reviews/plan-to-a-2026-12-03.md (move
 * `TXA/T7`): for each bundled font and each text of a fixed corpus, the glyphs
 * the port says the canvas draws at each character, and the glyphs HarfBuzz
 * (harfbuzzjs, the engine Chromium shapes with) gives for the same font, text
 * and language with its default features.
 *
 * Only glyph ids are compared, never positions: kerning and mark positioning
 * (GPOS) do not change which glyphs are drawn.
 *
 * HarfBuzz shapes one script and one direction at a time, so the text is cut
 * the way a browser cuts it before shaping: into runs of one script, with
 * digits, spaces, punctuation and combining marks in the run of the letter
 * before them (of the first letter, for those leading the text), and text with
 * no letters at all shaped as Latin, as the port does. A run is shaped whole;
 * a character that comes out as glyph 0 (the font has nothing for it) is drawn
 * from another font, so it keeps its own (missing) glyph, as in Chromium, which
 * shapes a run with the text's font first and then only the missing pieces
 * with the next one.
 *
 * The result per character has the port's shape (`GlyphsPerCharacter`): the
 * glyphs drawn at a character, with the glyphs of a ligature at its first
 * character and none at the others. HarfBuzz's clusters are asked for per
 * character (`ClusterLevel.MONOTONE_CHARACTERS`), so a base and its combining
 * mark stay apart unless a lookup joins them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as hb from 'harfbuzzjs';
import * as opentype from 'opentype.js';

import { createGlyphSubstituter } from '../editor/text/glyphSubstitution';

const FONT_DIRECTORY = 'src/assets/fonts';
const EMOJI_FONT = 'NotoEmoji-Regular.ttf';
const LANGUAGE = 'en-US';

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

// --- The corpus ------------------------------------------------------------------------

export type Category =
  | 'ligatures'
  | 'contextual'
  | 'small caps'
  | 'kerning'
  | 'combining marks'
  | 'scripts'
  | 'language'
  | 'emoji'
  | 'keycaps'
  | 'no ink'
  | 'right to left'
  | 'missing';

interface CorpusEntry {
  category: Category;
  text: string;
  /** The language to shape in; `LANGUAGE` when not given. */
  language?: string;
  /** Which fonts the text is shaped with. */
  fonts: 'all' | 'emoji' | 'covering' | 'small caps';
}

const ZWJ = cp(0x200d);
const ZWNJ = cp(0x200c);
const VS15 = cp(0xfe0e);
const VS16 = cp(0xfe0f);
const KEYCAP = cp(0x20e3);
const FRACTION_SLASH = cp(0x2044);
const SNOWMAN = cp(0x2603);

/** Sample text per script, shaped only with fonts that have every character of it. */
const SCRIPT_SAMPLES: Record<string, string> = {
  'Latin (Western European)': 'Façade naïve Æsop œuvre déjà Straße',
  'Latin (Central European)': 'Zażółć gęślą jaźń, Příliš žluťoučký kůň',
  'Latin (Turkish)': 'Işık ağır şey, İstanbul Ğğ',
  'Latin (Vietnamese)': 'Tiếng Việt có dấu, chữ Nôm',
  Cyrillic: 'Съешь же ещё этих мягких французских булок',
  Greek: 'Ξεσκεπάζω την ψυχοφθόρα βδελυγμία',
  Armenian: 'Բարեւ աշխարհ',
  Georgian: 'ქართული ენა',
  Hebrew: 'שלום עולם',
  Arabic: 'مرحبا بالعالم',
  Devanagari: 'नमस्ते दुनिया',
  Thai: 'สวัสดีชาวโลก',
  Hangul: '안녕하세요',
  'Han and kana': '日本語のテキスト',
};

const CORPUS: CorpusEntry[] = [
  ...['fi', 'fl', 'ffi', 'ffl', 'ff', 'ft', 'fj', 'Th', 'office floor', 'affluent waffle', 'ct st sp', 'efficient fluffy'].map(
    (text): CorpusEntry => ({ category: 'ligatures', text, fonts: 'all' }),
  ),
  ...['-> => <= >= != ===', '... -- ---', 'www', ':) ;)'].map(
    (text): CorpusEntry => ({ category: 'ligatures', text, fonts: 'all' }),
  ),
  ...[
    'Hello world',
    'mississippi llama',
    'the quick brown fox jumps over the lazy dog',
    'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG',
    'Sphinx of black quartz, judge my vow.',
    'Anna & Otto (1999)',
    '1234567890',
    '10:30 12:45',
    `1${FRACTION_SLASH}2 3${FRACTION_SLASH}4 cup`,
    'eeee oooo nnnn',
    'A-Z a-z 0-9',
    'end.',
  ].map((text): CorpusEntry => ({ category: 'contextual', text, fonts: 'all' })),
  ...['Small Caps', 'small caps 123'].map((text): CorpusEntry => ({ category: 'small caps', text, fonts: 'small caps' })),
  ...['AVATAR', 'To Wa Ty.', 'LT Yo Vo', 'P. F. T,'].map((text): CorpusEntry => ({ category: 'kerning', text, fonts: 'all' })),
  ...[
    `e${cp(0x301)}`,
    `n${cp(0x303)}a`,
    `A${cp(0x30a)}ngstro${cp(0x308)}m`,
    `fi${cp(0x301)}`,
    `f${cp(0x301)}i`,
    `x${cp(0x301)}`,
  ].map((text): CorpusEntry => ({ category: 'combining marks', text, fonts: 'all' })),
  ...Object.values(SCRIPT_SAMPLES).map((text): CorpusEntry => ({ category: 'scripts', text, fonts: 'covering' })),
  { category: 'language', text: 'fi fl ffi', language: 'tr', fonts: 'all' },
  { category: 'language', text: 'fi fl ffi', language: 'az', fonts: 'all' },
  { category: 'language', text: 'ij IJ', language: 'nl', fonts: 'all' },
  { category: 'language', text: 'ş ţ Ş Ţ', language: 'ro', fonts: 'all' },
  { category: 'language', text: 'бгдпт', language: 'bg', fonts: 'all' },
  { category: 'language', text: 'бгдпт', language: 'sr', fonts: 'all' },
  { category: 'language', text: 'бгдпт', language: 'sh', fonts: 'all' },
  { category: 'language', text: 'ł Ł ó Ó', language: 'pl', fonts: 'all' },
  ...[
    cp(0x1f600),
    cp(0x1f600, 0x1f600, 0x1f600),
    cp(0x1f44d, 0x1f3fd),
    cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    cp(0x1f469, 0x1f3fd, 0x200d, 0x1f4bb),
    cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308),
    cp(0x1f1fa, 0x1f1f8, 0x1f1ef, 0x1f1f5),
    cp(0x1f1fa),
    cp(0x2764, 0xfe0f),
    cp(0x2764, 0xfe0e),
    cp(0x263a, 0xfe0f),
    cp(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f),
    cp(0x1f9d1, 0x200d, 0x1f91d, 0x200d, 0x1f9d1),
    cp(0x1f408, 0x200d, 0x2b1b),
    `${cp(0x1f600)} ok ${cp(0x2764, 0xfe0f)}`,
  ].map((text): CorpusEntry => ({ category: 'emoji', text, fonts: 'emoji' })),
  ...[
    // As the app draws keycaps: one private-use character each (fonts/emojiFallback.ts, KEYCAP_BASES).
    cp(0x100000),
    cp(0x100001, 0x100002, 0x100003),
    cp(0x10000a, 0x10000b),
    // As typed: base, variation selector 16, combining enclosing keycap.
    `1${VS16}${KEYCAP}`,
    `#${VS16}${KEYCAP}`,
    `*${KEYCAP}`,
  ].map((text): CorpusEntry => ({ category: 'keycaps', text, fonts: 'emoji' })),
  ...[
    ' ',
    'a b',
    `a${cp(0xa0)}b`,
    `a${cp(0x09)}b`,
    `a${cp(0x2009)}b`,
    `a${cp(0x3000)}b`,
    `a${cp(0x200b)}b`,
    `f${ZWJ}i`,
    `f${ZWNJ}i`,
    `f${cp(0xad)}i`,
    `f${cp(0x2060)}i`,
    `f${cp(0x34f)}i`,
    `f${cp(0x200e)}i`,
    `fi${VS16}`,
    `A${VS15}`,
    `a${cp(0xfeff)}b`,
  ].map((text): CorpusEntry => ({ category: 'no ink', text, fonts: 'all' })),
  ...['שלום', 'مرحبا', `abc ${'שלום'} fi`, 'fi אבג fl', 'عام 2024', `${'שלום'} 123`].map(
    (text): CorpusEntry => ({ category: 'right to left', text, fonts: 'all' }),
  ),
  ...[
    `abc${SNOWMAN}def`,
    `f${SNOWMAN}i`,
    `fi${SNOWMAN}fi`,
    '€100 → ←',
    'Ω≈ç√∫',
    'ŋ ħ ŧ',
    `${cp(0x1f600)}fi`,
    '中文fi',
    `f${cp(0x2603)}${cp(0x301)}i`,
  ].map((text): CorpusEntry => ({ category: 'missing', text, fonts: 'all' })),
];

// --- Fonts --------------------------------------------------------------------------------

interface FontUnderTest {
  file: string;
  /** Null when opentype.js cannot read the file: the exporter cannot either. */
  port: ((text: string, language?: string) => number[][] | null) | null;
  ownGlyph: (ch: string) => number;
  hasChar: (ch: string) => boolean;
  /** Whether a glyph leaves ink: its outline encloses some area. */
  hasInk: (glyph: number) => boolean;
  hbFont: hb.Font;
  gsubFeatures: string[];
  /** The exporter gives fonts with cursive attachment no substitutions at all (`chainsGlyphs`). */
  chainsGlyphs: boolean;
}

export function bundledFontFiles(): string[] {
  return readdirSync(FONT_DIRECTORY)
    .filter((file) => /\.(ttf|otf)$/i.test(file))
    .sort();
}

function loadFont(file: string): FontUnderTest {
  const bytes = readFileSync(resolve(FONT_DIRECTORY, file));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const hbFace = new hb.Face(new hb.Blob(buffer), 0);
  const hbFont = new hb.Font(hbFace);
  const gsubFeatures = [...new Set(hbFace.getTableFeatureTags('GSUB'))].sort();

  let parsed: opentype.Font | null = null;
  try {
    parsed = opentype.parse(buffer);
  } catch {
    parsed = null;
  }
  const gposLookups = (parsed?.tables.gpos as { lookups?: { lookupType?: number }[] } | undefined)?.lookups;
  return {
    file,
    port: parsed ? createGlyphSubstituter(parsed) : null,
    ownGlyph: (ch) => (parsed ? parsed.charToGlyphIndex(ch) : (hbFont.nominalGlyph(ch.codePointAt(0) ?? 0) ?? 0)),
    hasChar: (ch) => (hbFont.nominalGlyph(ch.codePointAt(0) ?? 0) ?? 0) !== 0,
    hasInk: (glyph) => {
      const extents = hbFont.glyphExtents(glyph);
      return extents !== undefined && extents.width !== 0 && extents.height !== 0;
    },
    hbFont,
    gsubFeatures,
    chainsGlyphs: Array.isArray(gposLookups) && gposLookups.some((lookup) => lookup?.lookupType === 3),
  };
}

// --- Shaping with HarfBuzz ----------------------------------------------------------------

/** Scripts by Unicode name and ISO 15924 tag; a letter of none of them is shaped with HarfBuzz's guess. */
const SCRIPTS: [RegExp, string][] = (
  [
    ['Latin', 'Latn'],
    ['Greek', 'Grek'],
    ['Cyrillic', 'Cyrl'],
    ['Armenian', 'Armn'],
    ['Georgian', 'Geor'],
    ['Hebrew', 'Hebr'],
    ['Arabic', 'Arab'],
    ['Syriac', 'Syrc'],
    ['Thaana', 'Thaa'],
    ['Devanagari', 'Deva'],
    ['Bengali', 'Beng'],
    ['Gurmukhi', 'Guru'],
    ['Gujarati', 'Gujr'],
    ['Tamil', 'Taml'],
    ['Telugu', 'Telu'],
    ['Kannada', 'Knda'],
    ['Malayalam', 'Mlym'],
    ['Thai', 'Thai'],
    ['Lao', 'Laoo'],
    ['Tibetan', 'Tibt'],
    ['Myanmar', 'Mymr'],
    ['Khmer', 'Khmr'],
    ['Ethiopic', 'Ethi'],
    ['Cherokee', 'Cher'],
    ['Mongolian', 'Mong'],
    ['Hangul', 'Hang'],
    ['Hiragana', 'Hira'],
    ['Katakana', 'Kana'],
    ['Bopomofo', 'Bopo'],
    ['Han', 'Hani'],
  ] as const
).map(([name, tag]) => [new RegExp(`\\p{Script=${name}}`, 'u'), tag]);
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
const RIGHT_TO_LEFT = new Set(['Hebr', 'Arab', 'Syrc', 'Thaa']);
/** Scripts the port shapes; it leaves every other script's glyphs alone. */
const PORT_SCRIPTS = new Set(['Latn', 'Cyrl', 'Grek', 'Armn', 'Geor']);
const UNKNOWN = 'Zzzz';

function scriptOf(ch: string): string | undefined {
  if (NEUTRAL.test(ch)) return undefined;
  for (const [pattern, tag] of SCRIPTS) if (pattern.test(ch)) return tag;
  return UNKNOWN;
}

/** Script tag per character: neutral characters take the script of the letter before them. */
function itemizeScripts(chars: string[]): string[] {
  const scripts = chars.map(scriptOf);
  let current = scripts.find((script) => script !== undefined) ?? 'Latn';
  return scripts.map((script) => (current = script ?? current));
}

/** The glyphs HarfBuzz draws at each character of `text` with `font`'s own face. */
function shapeWithHarfBuzz(font: FontUnderTest, text: string, language: string): number[][] {
  const chars = Array.from(text);
  const codePoints = chars.map((ch) => ch.codePointAt(0) ?? 0);
  const scripts = itemizeScripts(chars);
  const result: number[][] = chars.map(() => []);

  for (let start = 0; start < chars.length; ) {
    let end = start + 1;
    while (end < chars.length && scripts[end] === scripts[start]) end += 1;

    const buffer = new hb.Buffer();
    buffer.addCodePoints(codePoints, start, end - start);
    if (scripts[start] === UNKNOWN) {
      buffer.guessSegmentProperties();
    } else {
      buffer.setScript(scripts[start]);
      buffer.setDirection(RIGHT_TO_LEFT.has(scripts[start]) ? hb.Direction.RTL : hb.Direction.LTR);
    }
    buffer.setLanguage(language);
    buffer.setClusterLevel(hb.ClusterLevel.MONOTONE_CHARACTERS);
    hb.shape(font.hbFont, buffer);
    const infos = buffer.getGlyphInfos();
    const rightToLeft = RIGHT_TO_LEFT.has(scripts[start]);
    if (rightToLeft) infos.reverse();

    // A cluster with glyph 0 in it is drawn from another font: its characters keep their own glyphs.
    const missing = new Set(infos.filter((info) => info.codepoint === 0).map((info) => info.cluster));
    const clusters = [...new Set(infos.map((info) => info.cluster))].sort((a, b) => a - b);
    for (const info of infos) {
      if (!missing.has(info.cluster)) result[info.cluster].push(info.codepoint);
    }
    for (const cluster of missing) {
      const next = clusters.find((other) => other > cluster) ?? end;
      for (let index = cluster; index < next; index += 1) result[index] = [font.ownGlyph(chars[index])];
    }
    start = end;
  }
  return result;
}

/** The glyphs the port draws at each character of `text`: the characters' own where it has nothing to say. */
function shapeWithPort(font: FontUnderTest, text: string, language: string): number[][] | null {
  if (!font.port) return null;
  const chars = Array.from(text);
  return font.port(text, language) ?? chars.map((ch) => [font.ownGlyph(ch)]);
}

// --- Comparison ----------------------------------------------------------------------------

/**
 * What a disagreement is about, as far as it can be told without looking, in
 * this order:
 *
 * - `same glyphs, other grouping`: the same glyphs in the same order, but
 *   HarfBuzz draws some of them at another character (it merged their
 *   clusters);
 * - `unshaped script`: they differ at characters of a script the port leaves
 *   alone by design (it shapes Latin, Cyrillic, Greek, Armenian and Georgian),
 *   digits, spaces and punctuation after them included;
 * - `no ink, port draws ink`, `no ink, neither draws ink`: they differ only
 *   where HarfBuzz draws a glyph without ink for a character that leaves none
 *   (spaces, joiners, variation selectors, other default ignorables, which
 *   HarfBuzz hides), and the port that character's own glyph, with ink (often
 *   .notdef, the missing-glyph box) or without;
 * - `no ink, HarfBuzz draws ink`: they differ only at such characters, and
 *   HarfBuzz's glyph there has ink (the font's space glyph has some);
 * - `normalization`: they differ at a combining mark, or HarfBuzz draws a
 *   character from the font that the port finds no glyph for: HarfBuzz composes
 *   a base and its mark into one glyph, or decomposes a character the font
 *   lacks into a base and a mark it has, as Chromium does;
 * - `fewer glyphs from HarfBuzz`, `more glyphs from HarfBuzz`, `other glyphs`:
 *   anything else, by the number of glyphs drawn.
 */
export type Kind =
  | 'same glyphs, other grouping'
  | 'unshaped script'
  | 'no ink, port draws ink'
  | 'no ink, neither draws ink'
  | 'no ink, HarfBuzz draws ink'
  | 'normalization'
  | 'fewer glyphs from HarfBuzz'
  | 'more glyphs from HarfBuzz'
  | 'other glyphs';

export interface Disagreement {
  font: string;
  category: Category;
  text: string;
  language: string;
  port: number[][];
  harfBuzz: number[][];
  kind: Kind;
}

export interface FontResult {
  file: string;
  readable: boolean;
  chainsGlyphs: boolean;
  gsubFeatures: string[];
  /** Per category: the strings shaped and the strings on which both agree exactly. */
  counts: Partial<Record<Category, { shaped: number; agree: number }>>;
}

export interface DiffResult {
  fonts: FontResult[];
  disagreements: Disagreement[];
  /** Script sample name to the fonts that have all of it. */
  scriptCoverage: Record<string, string[]>;
  harfBuzzVersion: string;
}

const NO_INK = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/u;
const COMBINING_MARK = /\p{M}/u;

const sameGlyphs = (a: number[], b: number[]) => a.length === b.length && a.every((glyph, index) => glyph === b[index]);

function classify(font: FontUnderTest, chars: string[], port: number[][], harfBuzz: number[][]): Kind {
  const flatPort = port.flat();
  const flatHarfBuzz = harfBuzz.flat();
  if (sameGlyphs(flatPort, flatHarfBuzz)) return 'same glyphs, other grouping';

  const differing = chars.map((_, index) => index).filter((index) => !sameGlyphs(port[index], harfBuzz[index]));
  const scripts = itemizeScripts(chars);
  if (differing.some((index) => !PORT_SCRIPTS.has(scripts[index]))) return 'unshaped script';

  if (chars.some((ch) => NO_INK.test(ch)) && flatPort.length === flatHarfBuzz.length) {
    const positions = flatPort.map((_, index) => index).filter((index) => flatPort[index] !== flatHarfBuzz[index]);
    if (positions.every((index) => !font.hasInk(flatHarfBuzz[index]))) {
      return positions.some((index) => font.hasInk(flatPort[index]))
        ? 'no ink, port draws ink'
        : 'no ink, neither draws ink';
    }
    if (differing.every((index) => NO_INK.test(chars[index]))) return 'no ink, HarfBuzz draws ink';
  }

  const visible = (index: number) => !NO_INK.test(chars[index]);
  const composedOrDecomposed = (index: number) =>
    COMBINING_MARK.test(chars[index]) ||
    (port[index].length === 1 && port[index][0] === 0 && harfBuzz[index].some((glyph) => glyph !== 0));
  if (differing.some((index) => visible(index) && composedOrDecomposed(index))) return 'normalization';

  if (flatHarfBuzz.length < flatPort.length) return 'fewer glyphs from HarfBuzz';
  if (flatHarfBuzz.length > flatPort.length) return 'more glyphs from HarfBuzz';
  return 'other glyphs';
}

function fontsFor(entry: CorpusEntry, font: FontUnderTest): boolean {
  switch (entry.fonts) {
    case 'all':
      return true;
    case 'emoji':
      return font.file === EMOJI_FONT;
    case 'small caps':
      return font.gsubFeatures.includes('smcp') || font.gsubFeatures.includes('c2sc');
    case 'covering':
      return Array.from(entry.text).every((ch) => NO_INK.test(ch) || font.hasChar(ch));
  }
}

/** Shape the corpus with every font in `files` through the port and through HarfBuzz. */
export function runDifferentialTest(files: string[] = bundledFontFiles()): DiffResult {
  const fonts: FontResult[] = [];
  const disagreements: Disagreement[] = [];
  const scriptCoverage: Record<string, string[]> = Object.fromEntries(
    Object.keys(SCRIPT_SAMPLES).map((name) => [name, []]),
  );

  for (const file of files) {
    const font = loadFont(file);
    const result: FontResult = {
      file,
      readable: font.port !== null,
      chainsGlyphs: font.chainsGlyphs,
      gsubFeatures: font.gsubFeatures,
      counts: {},
    };
    fonts.push(result);

    for (const [name, sample] of Object.entries(SCRIPT_SAMPLES)) {
      if (fontsFor({ category: 'scripts', text: sample, fonts: 'covering' }, font)) scriptCoverage[name].push(file);
    }
    if (!result.readable) continue;

    for (const entry of CORPUS) {
      if (!fontsFor(entry, font)) continue;
      const language = entry.language ?? LANGUAGE;
      const port = shapeWithPort(font, entry.text, language)!;
      const harfBuzz = shapeWithHarfBuzz(font, entry.text, language);
      const counts = (result.counts[entry.category] ??= { shaped: 0, agree: 0 });
      counts.shaped += 1;
      if (port.every((glyphs, index) => sameGlyphs(glyphs, harfBuzz[index]))) {
        counts.agree += 1;
        continue;
      }
      const chars = Array.from(entry.text);
      disagreements.push({
        font: file,
        category: entry.category,
        text: entry.text,
        language,
        port,
        harfBuzz,
        kind: classify(font, chars, port, harfBuzz),
      });
    }
  }
  return { fonts, disagreements, scriptCoverage, harfBuzzVersion: hb.versionString() };
}

// --- Summary ----------------------------------------------------------------------------------

export const CATEGORIES: readonly Category[] = [
  'ligatures',
  'contextual',
  'small caps',
  'kerning',
  'combining marks',
  'scripts',
  'language',
  'emoji',
  'keycaps',
  'no ink',
  'right to left',
  'missing',
];

export const KINDS: readonly Kind[] = [
  'same glyphs, other grouping',
  'unshaped script',
  'no ink, port draws ink',
  'no ink, neither draws ink',
  'no ink, HarfBuzz draws ink',
  'normalization',
  'fewer glyphs from HarfBuzz',
  'more glyphs from HarfBuzz',
  'other glyphs',
];

/** Strings of the corpus, for the report. */
export const CORPUS_SIZE = CORPUS.length;

const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** `text` with every character other than a visible letter, digit or symbol and the space written as <U+XXXX>. */
export function showText(text: string): string {
  return Array.from(text)
    .map((ch) =>
      ch === ' ' || (VISIBLE.test(ch) && !IGNORABLE.test(ch))
        ? ch
        : `<U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`,
    )
    .join('');
}

export interface DisagreementGroup {
  kind: Kind;
  category: Category;
  text: string;
  language: string;
  members: Disagreement[];
}

/** Disagreements by kind, category, text and language, in the order of `KINDS` and of the corpus. */
export function groupDisagreements(disagreements: readonly Disagreement[]): DisagreementGroup[] {
  const groups = new Map<string, DisagreementGroup>();
  for (const disagreement of disagreements) {
    const { kind, category, text, language } = disagreement;
    const key = [kind, category, text, language].join('\u0000');
    let group = groups.get(key);
    if (!group) {
      group = { kind, category, text, language, members: [] };
      groups.set(key, group);
    }
    group.members.push(disagreement);
  }
  return [...groups.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/**
 * A short text of what the test found, one line per category and per group of
 * disagreements, for a file snapshot: a change in the port, in HarfBuzz or in
 * the fonts shows up as a change in it.
 */
export function summarize(result: DiffResult): string {
  const lines = [`fonts: ${result.fonts.length}, unreadable: ${result.fonts.filter((font) => !font.readable).length}`];
  for (const category of CATEGORIES) {
    let shaped = 0;
    let agree = 0;
    for (const font of result.fonts) {
      shaped += font.counts[category]?.shaped ?? 0;
      agree += font.counts[category]?.agree ?? 0;
    }
    lines.push(`${category}: ${agree} of ${shaped} agree`);
  }
  for (const group of groupDisagreements(result.disagreements)) {
    lines.push(
      `${group.kind} | ${group.category} | ${showText(group.text)} | ${group.language} | ${group.members.length} fonts`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** The strings of the corpus `file` is shaped with, by category, with their language. */
export function corpusOf(file: string): { category: Category; text: string; language: string }[] {
  const font = loadFont(file);
  return CORPUS.filter((entry) => fontsFor(entry, font)).map(({ category, text, language }) => ({
    category,
    text,
    language: language ?? LANGUAGE,
  }));
}
