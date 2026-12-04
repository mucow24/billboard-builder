import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import { loadBundledFontBytes } from '../../test/bundledFonts';
import { registerTestFont } from '../../test/registerTestFont';

// The text shaper's load, which fails while `online` is false, and for good
// (until a reload) while `importFails` is true.
const shaper = vi.hoisted(() => ({ online: true, loads: 0, importFails: false }));
vi.mock(import('./shaper'), async (importOriginal) => {
  const original = await importOriginal<typeof import('./shaper')>();
  return {
    ...original,
    loadShaper: async () => {
      shaper.loads += 1;
      if (!shaper.online) throw new Error('offline');
      if (shaper.importFails) throw new original.ShaperReloadNeeded(new Error('chunk'));
      return original.loadShaper();
    },
  };
});

// Every HarfBuzz font made, to count them.
const madeFonts = vi.hoisted(() => ({ count: 0 }));
vi.mock(import('./shape'), async (importOriginal) => {
  const original = await importOriginal<typeof import('./shape')>();
  return {
    ...original,
    createShapingFont: (...args: Parameters<typeof original.createShapingFont>) => {
      madeFonts.count += 1;
      return original.createShapingFont(...args);
    },
  };
});

import { _resetFontOutlines, fontOutlinesSettled, loadRunOutline, peekRunOutline, requestRunOutline } from './fontOutlines';

beforeEach(() => {
  _resetFontOutlines();
  shaper.online = true;
  shaper.loads = 0;
  shaper.importFails = false;
  madeFonts.count = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  registerTestFont('Barlow', { sourceName: 'Barlow-Regular.ttf' }, { bytes: loadBundledFontBytes('Barlow-Regular.ttf') });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the outlines of a text while the text shaper cannot be loaded', () => {
  const run = createTextItem({ id: 'layer', text: 'office', fontFamily: 'Barlow' });
  const unavailable = {
    outline: { ok: false, reason: 'shaper-unavailable', fontFamily: 'Barlow' },
    fallbackUnavailable: false,
  };

  it('are refused with that reason, and the read settles', async () => {
    shaper.online = false;
    await expect(loadRunOutline(run)).resolves.toEqual(unavailable);
    await expect(fontOutlinesSettled()).resolves.toBe(false);
    expect(peekRunOutline(run)).toEqual(unavailable);
  });

  it('are refused as needing a reload when the shaper itself did not import', async () => {
    shaper.importFails = true;
    await expect(loadRunOutline(run)).resolves.toEqual({
      outline: { ok: false, reason: 'shaper-needs-reload', fontFamily: 'Barlow' },
      fallbackUnavailable: false,
    });
  });

  it('are read once the shaper loads on the next export, without reloading the page', async () => {
    shaper.online = false;
    await loadRunOutline(run);
    // The canvas, which asks on every redraw, does not try again...
    requestRunOutline(run);
    await fontOutlinesSettled();
    expect(shaper.loads).toBe(1);
    // ...an export does.
    shaper.online = true;
    const read = await loadRunOutline(run);
    expect(read.outline.ok).toBe(true);
    expect(shaper.loads).toBe(2);
  });
});

// Condition G: HarfBuzz's memory does not shrink, so it gets each font file once.
describe('HarfBuzz fonts', () => {
  it('are made once per font file, however many texts and exports use it', async () => {
    const first = await loadRunOutline(createTextItem({ id: 'one', text: 'office', fontFamily: 'Barlow' }));
    const second = await loadRunOutline(createTextItem({ id: 'two', text: 'waffle', fontFamily: 'Barlow' }));
    await loadRunOutline(createTextItem({ id: 'one', text: 'office', fontFamily: 'Barlow' }));
    expect(first.outline.ok && second.outline.ok && first.outline.font === second.outline.font).toBe(true);
    expect(madeFonts.count).toBe(1);
  });
});
