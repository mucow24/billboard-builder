import { describe, expect, it } from 'vitest';

import { everyItemKindDocument } from '../../test/everyItemKind';
import { normalizeProjectDocument } from './documentNormalizer';

// No NaN survives normalization, so none reaches a document the reducer
// holds, and its history can compare documents with `valuesEqual`, for which
// NaN is not NaN (it had a rule of its own for NaN; no NaN could reach it).
//
// Every number field of the every-item-kind fixture is set to NaN in turn and
// the document normalized, as every command and every load does. The fields
// are found by walking the fixture, not listed: the fixture sets every field
// of every item kind (its guard in documentRoundTrip.test.ts fails on a field
// it leaves at its default), so a number field added later is walked here.

type Path = (string | number)[];

function numberPaths(value: unknown, path: Path = []): Path[] {
  if (typeof value === 'number') return [path];
  if (Array.isArray(value)) return value.flatMap((entry, index) => numberPaths(entry, [...path, index]));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, entry]) => numberPaths(entry, [...path, key]));
  }
  return [];
}

function nanPaths(value: unknown, path: Path = []): string[] {
  if (typeof value === 'number') return Number.isNaN(value) ? [path.join('.')] : [];
  if (Array.isArray(value)) return value.flatMap((entry, index) => nanPaths(entry, [...path, index]));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, entry]) => nanPaths(entry, [...path, key]));
  }
  return [];
}

function withNaNAt(document: unknown, path: Path): unknown {
  const copy = structuredClone(document) as Record<string | number, unknown>;
  const holder = path.slice(0, -1).reduce<Record<string | number, unknown>>(
    (node, key) => node[key] as Record<string | number, unknown>,
    copy,
  );
  holder[path.at(-1)!] = Number.NaN;
  return copy;
}

const fixture = normalizeProjectDocument(everyItemKindDocument());
const paths = numberPaths(fixture);

describe('no NaN survives normalization', () => {
  it('has number fields to try', () => {
    expect(paths.length).toBeGreaterThan(100);
  });

  it.each(paths.map((path) => ({ name: path.join('.'), path })))('at $name', ({ path }) => {
    const normalized = normalizeProjectDocument(withNaNAt(fixture, path) as Parameters<typeof normalizeProjectDocument>[0]);
    expect(nanPaths(normalized)).toEqual([]);
  });
});
