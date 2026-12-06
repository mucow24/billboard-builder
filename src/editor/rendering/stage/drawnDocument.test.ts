import { createElement, Fragment, useLayoutEffect } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { registerTestFont } from '../../../test/registerTestFont';
import { createTextItem } from '../../document/documentDefaults';
import { fontOutlinesSettled, requestRunOutline } from '../../text/fontOutlines';
import { DOCUMENT_DRAWN_WAIT_MS, noteDrawnDocument, useNoteDrawnDocument, whenDocumentDrawn } from './drawnDocument';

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
    vi.unstubAllGlobals();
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

  it('after a font is registered, waits until the scene has drawn with it (B47)', async () => {
    const x = { name: 'x' };
    noteDrawnDocument(x);
    registerTestFont('Late Arrival');
    const { answered } = watch(x);
    expect(await answered()).toBeUndefined();
    noteDrawnDocument(x);
    expect(await answered()).toBe(true);
  });

  // B50: the contour half of the check (B47), on its own: the fonts are
  // registered and drawn with before the read.
  it('after a contour read ends, waits until the scene has drawn with what it read (B47)', async () => {
    const x = { name: 'x' };
    registerTestFont('Contours Read Late');
    noteDrawnDocument(x);
    // A read that ends with nothing read moves the contours' version on as any read does.
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    requestRunOutline(createTextItem({ text: 'Hi', fontFamily: 'Contours Read Late' }));
    expect(await fontOutlinesSettled()).toBe(true);
    const { answered } = watch(x);
    expect(await answered()).toBeUndefined();
    noteDrawnDocument(x);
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

/** The scene's last element, as `DocumentDrawnNote` is. */
function Note({ document }: { document: object }) {
  useNoteDrawnDocument(document);
  return null;
}

/** Runs `onCommit` in a layout effect after the note's: at a commit, before any passive effect of it. */
function Probe({ onCommit }: { onCommit?: () => void }) {
  useLayoutEffect(() => onCommit?.());
  return null;
}

describe('useNoteDrawnDocument: what the scene holds now, commit by commit (B45, #290 review)', () => {
  // A root rendered with flushSync: each render commits at once, its layout
  // effects then its passive effects, with nothing else in between.
  let actEnvironment: unknown;
  beforeAll(() => {
    actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = false;
  });
  afterAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  });

  let root: Root;
  const scene = (document: object, onCommit?: () => void) =>
    flushSync(() => root.render(createElement(Fragment, null, createElement(Note, { document }), createElement(Probe, { onCommit }))));
  afterEach(() => {
    flushSync(() => root.unmount());
  });

  it('does not take a document drawn before for one the scene holds again, until it has drawn it again (a)', async () => {
    root = createRoot(window.document.createElement('div'));
    const x = { name: 'x' };
    const a = { name: 'a' };
    scene(x);
    // The scene commits A (a delete); before its note runs, an undo puts X
    // back in the editor and an export asks for X.
    let current: object = a;
    let undo: ReturnType<typeof watch> | undefined;
    scene(a, () => {
      current = x;
      undo = watch(x, () => current);
    });
    expect(await undo!.answered()).toBeUndefined();
    scene(x);
    expect(await undo!.answered()).toBe(true);
  });

  it('answers when the scene draws the document the editor went back to, the same one it drew before (b)', async () => {
    root = createRoot(window.document.createElement('div'));
    const x = { name: 'x' };
    const a = { name: 'a' };
    scene(x);
    // A delete (A) and an export of it; an undo back to X before the scene
    // renders A, so the scene renders X only.
    let current: object = a;
    const { answered } = watch(a, () => current);
    expect(await answered()).toBeUndefined();
    current = x;
    scene(x);
    expect(await answered()).toBe(true);
  });

  it('forgets the document once the scene is gone', async () => {
    root = createRoot(window.document.createElement('div'));
    const x = { name: 'x' };
    scene(x);
    flushSync(() => root.unmount());
    root = createRoot(window.document.createElement('div'));
    expect(await watch(x).answered()).toBeUndefined();
  });

  it('ends the wait on its own after a font registered that nothing drawn uses (B47, the trap)', async () => {
    root = createRoot(window.document.createElement('div'));
    const x = { name: 'x' };
    scene(x);
    // No text at all here: only the note itself can draw again, and must,
    // or the export would sit until its deadline.
    registerTestFont('Used By Nothing');
    const { answered } = watch(x);
    await vi.waitFor(async () => expect(await answered()).toBe(true), { timeout: 1_000 });
  });
});
