/**
 * The glyph contours of the registered font files, read and parsed once per
 * file, and put together for a text as the canvas draws it: its own font, and
 * the emoji fallback for the characters its own font lacks. The SVG export
 * outlines its text from these, and the canvas draws the outline of faked bold
 * from them (`text/vectorTextOutline`).
 *
 * What a text is drawn with is decided by the registry (`fonts/fontRegistry`)
 * as it is at the moment of asking (`drawnFontFile`), so a file registered
 * later is used from then on. A file's contours never change, so what has
 * been read is kept by the file's source, never thrown away: a file that could
 * not be parsed is kept as that too, and is not parsed again. A file that
 * could not be fetched is kept as that only until the next export, which
 * fetches it again (`loadRunOutline`): the failure may have been the network's.
 * The same goes for the text shaper (`shaper`), which every file waits for
 * before it is parsed: a file read while it could not be loaded is kept as
 * that until the next export, which loads it again.
 * The canvas, which asks on every redraw (`requestRunOutline`), does not, or
 * it would fetch in a loop while the network is down.
 *
 * Reading is one step for a text, own font then fallback (`loadRunOutline`):
 * whether the fallback is needed is known only once the own font has been
 * read, and an export waiting on `fontOutlinesSettled` must not slip in
 * between the two and catch the text half-way.
 */
import { drawnFontOf } from '../document/boldWeight';
import type { TextCanvasItem, UploadedFont } from '../document/documentTypes';
import { drawnText, isInEmojiFallbackRange } from '../fonts/emojiFallback';
import { fontSourceOf, registeredFonts, type FontSource } from '../fonts/fontRegistry';
import { drawnFontFile } from './drawnFontFile';
import { parseOutlineFont } from './glyphOutline';
import { createShapingFont } from './shape';
import { type HarfBuzz, loadShaper, ShaperReloadNeeded } from './shaper';
import { emojiFallbackOutline, hasGlyphsFor } from './svgTextGlyphs';
import type { FontOutlineProvider, OutlineFont, OutlineResult } from './types';
import { isWoff, woffToSfnt } from './woff';

/** One font file as read: its contours, or why there are none. */
type FileOutline =
  | { ok: true; font: OutlineFont }
  | { ok: false; reason: 'no-bytes' | 'parse-failed' | 'shaper-unavailable' | 'shaper-needs-reload' };

/** What a text (a plain item, or one run of a tagged one) is drawn with, as far as its outlines go. */
export interface RunOutline {
  /** The contours of its own font, with the fallback's where it needs and has them; or why its own has none. */
  outline: OutlineResult;
  /**
   * Its own font lacks characters that the emoji fallback would draw, and the
   * fallback has no contours to be had: no file of it is registered, or its
   * file could not be read.
   */
  fallbackUnavailable: boolean;
}

let read = new WeakMap<FontSource, FileOutline>();
let reading = new WeakMap<FontSource, Promise<void>>();
/** Every compound read under way (`loadRunOutline`). */
const waiting = new Set<Promise<unknown>>();
const listeners = new Set<() => void>();
let version = 0;
/** The fallback's font as the canvas uses it (`emojiFallbackOutline`), one per parsed file. */
let asFallback = new WeakMap<OutlineFont, OutlineFont>();

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` whenever a file has been read. Returns the unsubscribe function. */
export function subscribeToFontOutlines(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A number that changes whenever a file has been read: what `peekRunOutline` answers by. */
export function fontOutlinesVersion(): number {
  return version;
}

async function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    // A file that cannot be fetched has no outlines: the export blocks on it,
    // and the canvas keeps the browser's outline.
    return null;
  }
}

/**
 * Parse `bytes`, or null where they cannot be. The substitutions and the slant
 * are worked out from the file as it is parsed, outside opentype.js's own
 * parse, on whatever file was uploaded: whatever they throw makes the file
 * unreadable too.
 *
 * HarfBuzz gets the file once, here, and keeps it for as long as the parsed
 * font is kept, that is for as long as the registry has the file: its memory
 * does not shrink, so it must never get a file per export or per text.
 *
 * A WOFF file is parsed as the TrueType or OpenType file it wraps, as HarfBuzz
 * gets it: `parseOutlineFont` reads some glyphs' bearings from the file itself,
 * which it can only do in a bare one (B28).
 */
async function parseFile(file: UploadedFont, bytes: ArrayBuffer, hb: HarfBuzz): Promise<OutlineFont | null> {
  try {
    const sfnt = isWoff(bytes) ? await woffToSfnt(bytes) : bytes;
    return parseOutlineFont(sfnt, () => createShapingFont(hb, sfnt));
  } catch (error) {
    console.warn(`The font file ${file.sourceName} could not be read for its outlines.`, error);
    return null;
  }
}

/** What has gone wrong for good, and what an export tries again: a fetch, or the shaper's load. */
const triedAgain = (kept: FileOutline) =>
  !kept.ok && (kept.reason === 'no-bytes' || kept.reason === 'shaper-unavailable' || kept.reason === 'shaper-needs-reload');

/**
 * Read and parse `file`, unless it has been or is being read; `refetch` fetches
 * a file again whose fetch failed, and loads the shaper again where it did not
 * load (`loadRunOutline`). Never rejects.
 */
function readFile(file: UploadedFont, refetch = false): Promise<void> {
  const source = fontSourceOf(file);
  if (!source) return Promise.resolve();
  const kept = read.get(source);
  if (kept && !(refetch && triedAgain(kept))) return Promise.resolve();
  const underWay = reading.get(source);
  if (underWay) return underWay;
  const done = (async () => {
    try {
      const bytes = 'bytes' in source ? source.bytes : await fetchBytes(source.url);
      if (!bytes) {
        read.set(source, { ok: false, reason: 'no-bytes' });
        return;
      }
      let hb: HarfBuzz;
      try {
        hb = await loadShaper();
      } catch (error) {
        console.warn('The text shaper could not be loaded.', error);
        read.set(source, { ok: false, reason: error instanceof ShaperReloadNeeded ? 'shaper-needs-reload' : 'shaper-unavailable' });
        return;
      }
      const font = await parseFile(file, bytes, hb);
      read.set(source, font ? { ok: true, font } : { ok: false, reason: 'parse-failed' });
    } finally {
      reading.delete(source);
      changed();
    }
  })();
  reading.set(source, done);
  return done;
}

/** What has been read of `file`; undefined while it has not. */
function peekFile(file: UploadedFont): FileOutline | undefined {
  const source = fontSourceOf(file);
  return source ? read.get(source) : { ok: false, reason: 'no-bytes' };
}

/** Whether `run`'s text has a character `font` lacks that the emoji fallback may draw. */
function needsFallback(font: OutlineFont, run: TextCanvasItem): boolean {
  return !hasGlyphsFor(font, [...drawnText(run.text)].filter(isInEmojiFallbackRange).join(''));
}

function fallbackFont(font: OutlineFont): OutlineFont {
  let fallback = asFallback.get(font);
  if (!fallback) {
    fallback = emojiFallbackOutline(font);
    asFallback.set(font, fallback);
  }
  return fallback;
}

/**
 * The outlines `run` is drawn with, from the files of `fonts` (the registry's,
 * unless given), or undefined while one of the files it needs has not been
 * read. A family with no registered file is drawn by the system, which has no
 * contours to give (`system-font`). Where its own font has none, the result
 * names the family of the font that has none: a heavier weight of the
 * typeface draws a bold run.
 */
export function peekRunOutline(run: TextCanvasItem, fonts = registeredFonts()): RunOutline | undefined {
  const own = drawnFontFile(run, 'own', fonts);
  if (!own) {
    const { fontFamily } = drawnFontOf(run, fonts);
    return { outline: { ok: false, reason: 'system-font', fontFamily }, fallbackUnavailable: false };
  }
  const ownRead = peekFile(own.file);
  if (!ownRead) return undefined;
  if (!ownRead.ok) return { outline: { ...ownRead, fontFamily: own.file.family }, fallbackUnavailable: false };
  const outline: OutlineResult = { ok: true, font: ownRead.font, ...(own.synthetic ? { synthetic: own.synthetic } : {}) };
  if (!needsFallback(ownRead.font, run)) return { outline, fallbackUnavailable: false };

  const fallback = drawnFontFile(run, 'fallback', fonts);
  if (!fallback) return { outline, fallbackUnavailable: true };
  const fallbackRead = peekFile(fallback.file);
  if (!fallbackRead) return undefined;
  if (!fallbackRead.ok) return { outline, fallbackUnavailable: true };
  return {
    outline: {
      ...outline,
      fallback: {
        font: fallbackFont(fallbackRead.font),
        ...(fallback.synthetic ? { synthetic: fallback.synthetic } : {}),
      },
    },
    fallbackUnavailable: false,
  };
}

/**
 * Read what `run` is drawn with: its own font, then the fallback where its text
 * turns out to need it. `refetch` as for `readFile`.
 */
async function readRun(run: TextCanvasItem, refetch = false): Promise<RunOutline> {
  const fonts = registeredFonts();
  const own = drawnFontFile(run, 'own', fonts);
  if (own) {
    await readFile(own.file, refetch);
    const ownRead = peekFile(own.file);
    const fallback = drawnFontFile(run, 'fallback', fonts);
    if (ownRead?.ok && fallback && needsFallback(ownRead.font, run)) await readFile(fallback.file, refetch);
  }
  // Everything it needs has been read by now, and is kept.
  return peekRunOutline(run, fonts) ?? { outline: { ok: false, reason: 'no-bytes' }, fallbackUnavailable: false };
}

/** Keep `load` among the reads `fontOutlinesSettled` waits for until it has settled. */
function track(load: Promise<unknown>): void {
  const settled = load.finally(() => {
    waiting.delete(settled);
  });
  waiting.add(settled);
}

/**
 * The outlines `run` is drawn with, once every file of them has been read.
 * The read is one step, own font then fallback, that `fontOutlinesSettled`
 * waits for. A file whose fetch failed is fetched again: this is for an
 * export, which the user may try again once the network is back. Never
 * rejects.
 */
export function loadRunOutline(run: TextCanvasItem): Promise<RunOutline> {
  const load = readRun(run, true);
  track(load);
  return load;
}

/** Start reading whatever `run` is drawn with, unless it has been read: for the canvas, which peeks again when a file is in. */
export function requestRunOutline(run: TextCanvasItem): void {
  if (!peekRunOutline(run)) track(readRun(run));
}

/**
 * Resolves once no read is under way, with whether there was one: for a PNG
 * export, which must not catch a text's outline half-way.
 */
export async function fontOutlinesSettled(): Promise<boolean> {
  const waited = waiting.size > 0;
  while (waiting.size > 0) await Promise.all([...waiting]);
  return waited;
}

/**
 * What `fontOutlineProvider` answers by: the text item, and its font variant
 * (family + weight + style). The runs of a tagged item keep the item's id.
 */
function fontVariantKey(item: Pick<TextCanvasItem, 'id' | 'fontFamily' | 'fontWeight' | 'fontStyle'>): string {
  return `${item.id}|${item.fontFamily}|${item.fontWeight}|${item.fontStyle}`;
}

/**
 * A `FontOutlineProvider` answering, for a text item in the variant of any of
 * its `runs`, that run's outline. Where several runs of an item share a
 * variant, a font with no outlines wins, and otherwise the one that has the
 * fallback: one run's text may need it where another's does not. Items are
 * answered for apart, so that one item's text does not block another's.
 */
export function fontOutlineProvider(
  runs: Iterable<{ run: TextCanvasItem; outline: OutlineResult }>,
): FontOutlineProvider {
  const byVariant = new Map<string, OutlineResult>();
  for (const { run, outline } of runs) {
    const key = fontVariantKey(run);
    const kept = byVariant.get(key);
    if (!kept || (kept.ok && (!outline.ok || (outline.fallback && !kept.fallback)))) byVariant.set(key, outline);
  }
  return {
    getOutlineFont: (item) => byVariant.get(fontVariantKey(item)) ?? { ok: false, reason: 'no-bytes' },
  };
}

/**
 * Visible for tests: forget everything read.
 * @internal
 */
export function _resetFontOutlines(): void {
  read = new WeakMap();
  reading = new WeakMap();
  asFallback = new WeakMap();
  waiting.clear();
  version = 0;
}
