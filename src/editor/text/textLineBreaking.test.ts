import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import { withoutTrailingSpaces } from './textLineBreaking';
import { wrapLikePixi } from './textMeasurement';

// Line breaking frozen as a corpus: 4,000 seeded texts, each with a box width
// and a letter spacing, and the lines they break into. The lines were recorded
// from `wrapLikePixi` while a comparison test (deleted in step A7, when the
// canvas stopped drawing Pixi texts) showed it breaking these very texts as
// Pixi's own `wordWrap` does, so they are the lines Pixi drew. The corpus
// outlives that comparison: it is the oracle for any rewrite of the breaker,
// and existing documents keep their breaks.
//
// To re-record after a deliberate change to where lines break, run
//   RECORD_LINE_BREAKS=1 npx vitest run src/editor/text/textLineBreaking.test.ts
// and commit the corpus with the change, its diff showing every case it moved.
const CORPUS_PATH = resolve('src/editor/text/corpus/textLineBreaking.json');
const RECORDING = process.env.RECORD_LINE_BREAKS === '1';

interface LineBreakCase {
  text: string;
  wrapWidth: number;
  letterSpacing: number;
  lines: string[];
}

const code = (value: number) => String.fromCharCode(value);

// A fake font, the one the comparison with Pixi measured with. Advance widths
// by character; 10px for any other.
const advances = new Map([
  ['a', 10],
  ['f', 9],
  ['W', 18],
  ['-', 6],
  [' ', 5],
  [code(0x00a0), 5], // no-break space
  [code(0x0009), 20], // tab
  [code(0x2009), 2], // thin space
]);
const advance = (text: string) => [...text].reduce((sum, char) => sum + (advances.get(char) ?? 10), 0);
// Its ink: none for spaces; an "f" at the end leans 6px past its advance;
// other glyphs start 1px after the pen, except a "W", which starts at it.
const ink = (text: string) =>
  text.trim().length === 0 ? 0 : advance(text) + (text.endsWith('f') ? 6 : 0) - (text.startsWith('W') ? 0 : 1);

// The lines as drawn: each without the spaces it ends in, which the canvas
// does not draw.
const linesOf = (text: string, wrapWidth: number, letterSpacing: number) =>
  wrapLikePixi(createTextItem({ text, letterSpacing }), wrapWidth, (token) => ({
    advance: advance(token),
    ink: ink(token),
  })).lines.map((tokens) => withoutTrailingSpaces(tokens.join('')));

// The texts of the comparison with Pixi, from the same seed: words, hyphens,
// the spaces Pixi breaks at and one it does not, line feeds and carriage
// returns; "a" and the space more often than the rest.
function seededCases(): Omit<LineBreakCase, 'lines'>[] {
  const alphabet = ['a', 'a', 'a', 'f', 'W', '-', ' ', ' ', code(0x0009), code(0x2009), code(0x00a0), code(0x000a), code(0x000d)];
  let seed = 20261117;
  const random = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  return Array.from({ length: 4000 }, () => {
    const length = 1 + Math.floor(random() * 25);
    const text = Array.from({ length }, () => pick(alphabet)).join('');
    const wrapWidth = 20 + Math.floor(random() * 121);
    const letterSpacing = pick([0, 3, -2, 8]);
    return { text, wrapWidth, letterSpacing };
  });
}

// One case a line, ASCII only: characters outside it are written as escapes.
function serialize(cases: readonly LineBreakCase[]): string {
  const ascii = (json: string) =>
    json.replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `[\n${cases.map((entry) => ascii(JSON.stringify(entry))).join(',\n')}\n]\n`;
}

describe('line breaking corpus', () => {
  if (RECORDING) {
    it('records the lines of the seeded texts', () => {
      const cases = seededCases().map((entry) => ({
        ...entry,
        lines: linesOf(entry.text, entry.wrapWidth, entry.letterSpacing),
      }));
      writeFileSync(CORPUS_PATH, serialize(cases));
      expect(cases).toHaveLength(4000);
    });
    return;
  }

  it('breaks every text of the corpus into its recorded lines', () => {
    expect(existsSync(CORPUS_PATH)).toBe(true);
    const cases = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as LineBreakCase[];
    expect(cases).toHaveLength(4000);

    const mismatches = cases
      .map((entry) => ({ ...entry, actual: linesOf(entry.text, entry.wrapWidth, entry.letterSpacing) }))
      .filter(({ lines, actual }) => lines.length !== actual.length || lines.some((line, index) => line !== actual[index]));

    expect(mismatches.slice(0, 3)).toEqual([]);
    expect(mismatches).toHaveLength(0);
  });
});
