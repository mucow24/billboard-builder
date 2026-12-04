// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createShaperLoader,
  FETCH_ATTEMPTS,
  type HarfBuzz,
  loadShaper,
  SHAPER_LOAD_MEASURE,
  ShaperReloadNeeded,
  type ShaperSource,
  withWasmServed,
} from './shaper';

const FAKE_HARFBUZZ = { fake: true } as unknown as HarfBuzz;

function fakeSource(overrides: Partial<ShaperSource> = {}): ShaperSource {
  return {
    fetchWasm: vi.fn(async () => new ArrayBuffer(4)),
    importHarfBuzz: vi.fn(async () => FAKE_HARFBUZZ),
    wait: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('createShaperLoader', () => {
  it('fetches the WASM file and imports HarfBuzz with it, once for loads that overlap', async () => {
    const source = fakeSource();
    const loader = createShaperLoader(source);
    const [first, second] = await Promise.all([loader.load(), loader.load()]);
    expect(first).toBe(FAKE_HARFBUZZ);
    expect(second).toBe(FAKE_HARFBUZZ);
    await loader.load();
    expect(source.fetchWasm).toHaveBeenCalledTimes(1);
    expect(source.importHarfBuzz).toHaveBeenCalledTimes(1);
    expect(source.importHarfBuzz).toHaveBeenCalledWith(expect.any(ArrayBuffer));
  });

  it('leaves a performance measure of a load that succeeded, and none of one that failed', async () => {
    performance.clearMeasures(SHAPER_LOAD_MEASURE);
    await expect(
      createShaperLoader(fakeSource({ fetchWasm: vi.fn(async () => Promise.reject(new Error('offline'))) })).load(),
    ).rejects.toThrow('offline');
    expect(performance.getEntriesByName(SHAPER_LOAD_MEASURE)).toHaveLength(0);
    await createShaperLoader(fakeSource()).load();
    expect(performance.getEntriesByName(SHAPER_LOAD_MEASURE)).toHaveLength(1);
  });

  it('tries the fetch again before it gives up, and never imports without the bytes', async () => {
    const source = fakeSource({ fetchWasm: vi.fn(async () => Promise.reject(new Error('offline'))) });
    await expect(createShaperLoader(source).load()).rejects.toThrow('offline');
    expect(source.fetchWasm).toHaveBeenCalledTimes(FETCH_ATTEMPTS);
    expect(source.wait).toHaveBeenCalledTimes(FETCH_ATTEMPTS - 1);
    expect(source.importHarfBuzz).not.toHaveBeenCalled();
  });

  it('succeeds when a later try of the fetch does', async () => {
    let calls = 0;
    const source = fakeSource({
      fetchWasm: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new Error('offline');
        return new ArrayBuffer(4);
      }),
    });
    await expect(createShaperLoader(source).load()).resolves.toBe(FAKE_HARFBUZZ);
  });

  // A failed load must not stick until the page is reloaded.
  it('keeps nothing of a load that failed: the next load starts again from the fetch', async () => {
    let online = false;
    const source = fakeSource({
      fetchWasm: vi.fn(async () => {
        if (!online) throw new Error('offline');
        return new ArrayBuffer(4);
      }),
    });
    const loader = createShaperLoader(source);
    await expect(loader.load()).rejects.toThrow('offline');
    online = true;
    await expect(loader.load()).resolves.toBe(FAKE_HARFBUZZ);
    expect(source.fetchWasm).toHaveBeenCalledTimes(FETCH_ATTEMPTS + 1);
  });

  it('reports an import that failed as needing a reload, and keeps nothing of it', async () => {
    let fails = true;
    const source = fakeSource({
      importHarfBuzz: vi.fn(async () => {
        if (fails) throw new Error('bad module');
        return FAKE_HARFBUZZ;
      }),
    });
    const loader = createShaperLoader(source);
    // The browser will not import it again before a reload: the failure says so.
    await expect(loader.load()).rejects.toBeInstanceOf(ShaperReloadNeeded);
    fails = false;
    await expect(loader.load()).resolves.toBe(FAKE_HARFBUZZ);
  });
});

describe('withWasmServed', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("answers the WASM file's URL with the bytes, passes other requests on, and restores fetch", async () => {
    const passedOn = vi.fn(async () => new Response('other'));
    globalThis.fetch = passedOn;
    const wasm = new Uint8Array([0, 97, 115, 109]).buffer;

    const [served, other] = await withWasmServed('https://example.test/assets/hb.wasm', wasm, async () => [
      await (await fetch('https://example.test/assets/hb.wasm')).arrayBuffer(),
      await (await fetch('https://example.test/other.js')).text(),
    ]);

    expect(new Uint8Array(served as ArrayBuffer)).toEqual(new Uint8Array(wasm));
    expect(other).toBe('other');
    expect(passedOn).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toBe(passedOn);
  });

  it('restores fetch when the import fails', async () => {
    const before = vi.fn(async () => new Response(''));
    globalThis.fetch = before;
    await expect(
      withWasmServed('https://example.test/hb.wasm', new ArrayBuffer(1), async () => {
        throw new Error('failed');
      }),
    ).rejects.toThrow('failed');
    expect(globalThis.fetch).toBe(before);
  });
});

describe('loadShaper', () => {
  it('loads the real HarfBuzz', async () => {
    const hb = await loadShaper();
    expect(hb.versionString()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(await loadShaper()).toBe(hb);
  });
});
