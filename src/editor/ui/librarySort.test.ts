import { describe, expect, it } from 'vitest';

import type { DocumentLibraryEntry } from '../persistence/documentLibraryService';
import {
  defaultLibrarySortDirection,
  filterAndSortLibraryEntries,
  librarySortDirectionLabel,
} from './librarySort';

function entry(id: string, name: string, createdAt: number, updatedAt: number): DocumentLibraryEntry {
  return { id, name, createdAt, updatedAt, fonts: [] };
}

// Created in the order a, b, c; saved last in the order c, a, b.
const ENTRIES = [
  entry('b', 'banner 10', 2, 30),
  entry('a', 'Poster', 1, 20),
  entry('c', 'banner 9', 3, 10),
];

function ids(options: Partial<Parameters<typeof filterAndSortLibraryEntries>[0]>) {
  return filterAndSortLibraryEntries({
    entries: ENTRIES,
    query: '',
    field: 'saved',
    direction: 'desc',
    ...options,
  }).map((candidate) => candidate.id);
}

describe('filterAndSortLibraryEntries', () => {
  it('sorts by the date of the last save', () => {
    expect(ids({ field: 'saved', direction: 'desc' })).toEqual(['b', 'a', 'c']);
    expect(ids({ field: 'saved', direction: 'asc' })).toEqual(['c', 'a', 'b']);
  });

  it('sorts by when each was last opened, counting one never opened from its last save', () => {
    const entries = [
      { ...entry('x', 'X', 1, 50), openedAt: 60 },
      entry('y', 'Y', 1, 70),
      { ...entry('z', 'Z', 1, 80), openedAt: 40 },
    ];
    const sorted = (direction: 'asc' | 'desc') =>
      filterAndSortLibraryEntries({ entries, query: '', field: 'opened', direction }).map((e) => e.id);

    expect(sorted('desc')).toEqual(['y', 'x', 'z']);
    expect(sorted('asc')).toEqual(['z', 'x', 'y']);
  });

  it('sorts by the creation date', () => {
    expect(ids({ field: 'created', direction: 'desc' })).toEqual(['c', 'b', 'a']);
    expect(ids({ field: 'created', direction: 'asc' })).toEqual(['a', 'b', 'c']);
  });

  it('sorts names without regard to case, and numbers by their value', () => {
    expect(ids({ field: 'name', direction: 'asc' })).toEqual(['c', 'b', 'a']);
    expect(ids({ field: 'name', direction: 'desc' })).toEqual(['a', 'b', 'c']);
  });

  it('keeps entries that tie in the order given, whichever the direction', () => {
    const tied = [entry('x', 'Same', 1, 1), entry('y', 'same', 1, 1)];
    for (const direction of ['asc', 'desc'] as const) {
      for (const field of ['name', 'created', 'saved', 'opened'] as const) {
        expect(
          filterAndSortLibraryEntries({ entries: tied, query: '', field, direction }).map((e) => e.id),
        ).toEqual(['x', 'y']);
      }
    }
  });

  it('keeps the names that contain the search, ignoring case, accents and surrounding spaces', () => {
    expect(ids({ query: 'BANNER' })).toEqual(['b', 'c']);
    expect(ids({ query: '  er 1 ' })).toEqual(['b']);
    expect(ids({ query: 'nothing' })).toEqual([]);
    expect(ids({ query: '   ' })).toEqual(['b', 'a', 'c']);

    const accented = [entry('k', 'Caf\u00e9 menu', 1, 1)];
    expect(
      filterAndSortLibraryEntries({ entries: accented, query: 'cafe', field: 'name', direction: 'asc' }),
    ).toHaveLength(1);
  });

  it('leaves the given list alone', () => {
    const given = [...ENTRIES];
    filterAndSortLibraryEntries({ entries: given, query: '', field: 'name', direction: 'asc' });
    expect(given).toEqual(ENTRIES);
  });
});

describe('sort directions', () => {
  it('starts names A to Z and dates newest first', () => {
    expect(defaultLibrarySortDirection('name')).toBe('asc');
    expect(defaultLibrarySortDirection('created')).toBe('desc');
    expect(defaultLibrarySortDirection('saved')).toBe('desc');
    expect(defaultLibrarySortDirection('opened')).toBe('desc');
  });

  it('names each order in words', () => {
    expect(librarySortDirectionLabel('name', 'asc')).toBe('A to Z');
    expect(librarySortDirectionLabel('name', 'desc')).toBe('Z to A');
    expect(librarySortDirectionLabel('saved', 'desc')).toBe('Newest first');
    expect(librarySortDirectionLabel('created', 'asc')).toBe('Oldest first');
  });
});
