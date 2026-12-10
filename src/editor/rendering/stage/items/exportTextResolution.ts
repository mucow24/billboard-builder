/**
 * The resolution every text item is drawn at, and the one Export > PNG asks
 * for while it draws its file (B3).
 *
 * The screen draws a text at max(1, zoom) x the device pixel ratio
 * (`PixiTextContent`). An export draws the screen's own text, so without this
 * a file would carry text drawn for the screen: softer zoomed out on a page
 * zoomed below 100%, sampled down from a larger picture zoomed in, enlarged
 * at a pixel ratio of 2. While `setExportTextResolution` holds a resolution,
 * every text is drawn at it instead (its Pixi texts, its shadow image and its
 * faked-bold outline image, all laid out for it as for a zoom), and at the
 * screen's again once it is cleared. Nothing else draws text a second time:
 * the screen's own text objects are drawn again in place.
 *
 * Each text shown says which resolution it was last drawn at, in a layout
 * effect, after its shadow and outline images were drawn for it in theirs
 * (children's layout effects run first), so `whenTextsDrawn` can wait for
 * all of them.
 */
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';

/** How long an export waits for every text to be drawn at its resolution, or back at the screen's. */
export const TEXT_REDRAW_DEADLINE_MS = 10_000;

let exportResolution: number | null = null;
const listeners = new Set<() => void>();

/** Each text shown: the resolution it was last drawn at, and the screen's. */
const shown = new Map<object, { drawn: number; screen: number }>();
const waiting = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every text drawn at `resolution` from its next render on, or with null at the screen's own again. */
export function setExportTextResolution(resolution: number | null): void {
  if (resolution === exportResolution) return;
  exportResolution = resolution;
  for (const listener of [...listeners]) listener();
}

/** That `token`'s text was drawn at `drawn`, where the screen asks for `screen`; undefined: it is gone. */
export function noteTextDrawn(token: object, drawn?: { drawn: number; screen: number }): void {
  if (drawn) shown.set(token, drawn);
  else shown.delete(token);
  for (const check of [...waiting]) check();
}

/**
 * The resolution a text item is drawn at: `screen`, the screen's
 * (max(1, zoom) x device pixel ratio), or the export's while one is set.
 * A text whose `screen` already is the export's is not drawn again.
 */
export function useTextResolution(screen: number): number {
  const resolution = useSyncExternalStore(subscribe, () => exportResolution ?? screen);
  const [token] = useState(() => ({}));
  useLayoutEffect(() => {
    noteTextDrawn(token, { drawn: resolution, screen });
  }, [token, resolution, screen]);
  useLayoutEffect(() => () => noteTextDrawn(token), [token]);
  return resolution;
}

/** Whether every text shown is drawn at the screen's resolution and that is `resolution`: an export there draws none again. */
export function textsDrawnAt(resolution: number): boolean {
  return [...shown.values()].every(({ drawn, screen }) => drawn === resolution && screen === resolution);
}

/** The error an export fails with when its text is not drawn at its resolution in time. */
export class TextRedrawTimeout extends Error {
  constructor(seconds: number) {
    super(`Some text could not be drawn at the export's resolution within ${seconds} s, so nothing was exported. Try again.`);
    this.name = 'TextRedrawTimeout';
  }
}

/** Whether every text shown is drawn at the resolution it is asked for now (the export's, or each its screen's). */
export function textsDrawnAsAsked(): boolean {
  return [...shown.values()].every(({ drawn, screen }) => drawn === (exportResolution ?? screen));
}

/**
 * Resolves once every text shown is drawn at the resolution it is asked for
 * now (the one `setExportTextResolution` set, or each its screen's); rejects with
 * `TextRedrawTimeout` after `deadlineMs`.
 */
export function whenTextsDrawn(deadlineMs = TEXT_REDRAW_DEADLINE_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      waiting.delete(check);
    };
    const check = () => {
      if (!textsDrawnAsAsked()) return;
      finish();
      resolve();
    };
    const timer = setTimeout(() => {
      finish();
      reject(new TextRedrawTimeout(deadlineMs / 1000));
    }, deadlineMs);
    waiting.add(check);
    check();
  });
}
