import { afterEach, describe, expect, it, vi } from 'vitest';

import { DOCUMENT_DRAWN_WAIT_MS, noteDrawnDocument, whenDocumentDrawn } from './drawnDocument';

/** A wait for `document`, and what it has resolved with so far (undefined while it waits). */
function watch(document: object, current: () => object = () => document) {
  const answer = vi.fn<(drawn: boolean) => void>();
  const waiting = whenDocumentDrawn(document, current).then(answer);
  const answered = async () => {
    await Promise.resolve();
    await Promise.resolve();
    return answer.mock.calls.at(-1)?.[0];
  };
  return { waiting, answered };
}

describe('whenDocumentDrawn (B45)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers at once for the document the scene has drawn', async () => {
    const shown = { name: 'shown' };
    noteDrawnDocument(shown);
    expect(await watch(shown).answered()).toBe(true);
  });

  it('waits until the scene draws the document, not the one before it', async () => {
    const before = { name: 'before' };
    const after = { name: 'after' };
    noteDrawnDocument(before);
    const { answered } = watch(after);
    expect(await answered()).toBeUndefined();
    noteDrawnDocument(before);
    expect(await answered()).toBeUndefined();
    noteDrawnDocument(after);
    expect(await answered()).toBe(true);
  });

  it('is done when the scene draws a later document, which the editor holds by then', async () => {
    const before = { name: 'before' };
    const after = { name: 'after' };
    const later = { name: 'later' };
    noteDrawnDocument(before);
    let current: object = after;
    const { answered } = watch(after, () => current);
    current = later;
    noteDrawnDocument(later);
    expect(await answered()).toBe(true);
  });

  it('gives up at the deadline, 10 s, with false', async () => {
    vi.useFakeTimers();
    const before = { name: 'before' };
    const after = { name: 'after' };
    noteDrawnDocument(before);
    const { waiting, answered } = watch(after);
    expect(DOCUMENT_DRAWN_WAIT_MS).toBe(10_000);
    await vi.advanceTimersByTimeAsync(DOCUMENT_DRAWN_WAIT_MS - 1);
    expect(await answered()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await answered()).toBe(false);
    // A drawing after the deadline changes nothing.
    noteDrawnDocument(after);
    await waiting;
    expect(await answered()).toBe(false);
  });
});
