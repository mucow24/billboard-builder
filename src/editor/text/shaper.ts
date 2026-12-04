/**
 * Loading HarfBuzz (harfbuzzjs), the text shaper that glyph outlines are
 * taken from (see `shape`). It is a WebAssembly file of about 180 KB
 * gzipped, so it is loaded lazily: as soon as the Export menu is reached for,
 * hovered, focused or opened (`prefetchShaper`, called by the App), and at
 * the latest when a font file is read for its outlines (`loadShaper`, in
 * text/fontOutlines). That happens for an SVG export, and on the canvas for
 * a text that draws its outline from the fonts' contours (an outline, faked
 * bold and a see-through fill, see `wantsVectorOutline`): such a text keeps
 * the browser's own outline until the shaper is in, or if it cannot load.
 *
 * harfbuzzjs fetches its WASM file in a top-level await, and a browser keeps
 * a module whose evaluation failed as failed for the rest of the page: a
 * fetch that failed once would make the export fail until a reload. So the
 * bytes are fetched here first, retried, and handed to harfbuzzjs's own fetch
 * when the module is imported. The module is only imported once the bytes are
 * in, and a load that fails is not kept: the next export tries again.
 *
 * What cannot be retried is the import of harfbuzzjs's JavaScript itself:
 * Chromium, Firefox and WebKit keep a dynamic import that failed as failed,
 * and import it again only under another address (measured,
 * e2e/shaper/probes.shaper.ts). The bundled chunk's address is fixed, so such
 * a failure is a `ShaperReloadNeeded`: the page has to be reloaded.
 *
 * In Node (the unit tests, and the scripts), harfbuzzjs reads its file from
 * the disk itself.
 */
import type * as HarfBuzzModule from 'harfbuzzjs';
import wasmUrl from 'harfbuzzjs/dist/harfbuzz.wasm?url';

export type HarfBuzz = typeof HarfBuzzModule;

/** How a loader gets the WASM bytes and the module: see `createShaperLoader`. */
export interface ShaperSource {
  /** The WASM file's bytes, or null where harfbuzzjs reads the file itself (Node). Rejects when it cannot. */
  fetchWasm(): Promise<ArrayBuffer | null>;
  /** Import harfbuzzjs, serving `wasm` to its own fetch where given. */
  importHarfBuzz(wasm: ArrayBuffer | null): Promise<HarfBuzz>;
  /** Wait before try `attempt` (1 for the second) of the fetch. */
  wait(attempt: number): Promise<void>;
}

export interface ShaperLoader {
  /** HarfBuzz, loading it unless it has been. Rejects when it cannot be loaded; the next call tries again. */
  load(): Promise<HarfBuzz>;
}

/** Tries of the WASM fetch per load. */
export const FETCH_ATTEMPTS = 3;

/**
 * The performance measure a successful load leaves, from its start (the
 * fetch) to HarfBuzz ready: what the e2e gate reports as the shaper's load.
 */
export const SHAPER_LOAD_MEASURE = 'text shaper loaded';

/** HarfBuzz's JavaScript did not import, which the browser does not try again before a reload. */
export class ShaperReloadNeeded extends Error {
  constructor(cause: unknown) {
    super('The text shaper could not be loaded; the page has to be reloaded.', { cause });
    this.name = 'ShaperReloadNeeded';
  }
}

/**
 * A loader over `source`. Loads that overlap share one; a load that failed
 * leaves nothing behind, so the next one starts again from the fetch.
 */
export function createShaperLoader(source: ShaperSource): ShaperLoader {
  let loaded: HarfBuzz | undefined;
  let loading: Promise<HarfBuzz> | undefined;

  const fetchWithRetries = async (): Promise<ArrayBuffer | null> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await source.fetchWasm();
      } catch (error) {
        if (attempt + 1 >= FETCH_ATTEMPTS) throw error;
        await source.wait(attempt + 1);
      }
    }
  };

  return {
    load() {
      if (loaded) return Promise.resolve(loaded);
      loading ??= (async () => {
        const started = performance.now();
        try {
          const wasm = await fetchWithRetries();
          try {
            loaded = await source.importHarfBuzz(wasm);
          } catch (error) {
            throw new ShaperReloadNeeded(error);
          }
          // For the e2e gate's summary (e2e/editor.export-svg.spec.ts reads it).
          performance.measure(SHAPER_LOAD_MEASURE, { start: started });
          return loaded;
        } finally {
          loading = undefined;
        }
      })();
      return loading;
    },
  };
}

const IN_NODE = typeof process === 'object' && typeof process.versions?.node === 'string';

/**
 * Run `run` with `globalThis.fetch` answering a request for the WASM file
 * (`url`, resolved against the page) with `wasm`, and every other request as
 * before.
 * @internal Exported for its test.
 */
export async function withWasmServed<T>(url: string, wasm: ArrayBuffer, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const target = new URL(url, globalThis.location?.href).href;
  globalThis.fetch = (input, init) => {
    const requested = input instanceof Request ? input.url : String(input);
    if (new URL(requested, globalThis.location?.href).href === target) {
      return Promise.resolve(new Response(wasm.slice(0), { headers: { 'Content-Type': 'application/wasm' } }));
    }
    return original(input, init);
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

async function fetchWasm(): Promise<ArrayBuffer | null> {
  if (IN_NODE) return null;
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`The text shaper could not be fetched (HTTP ${response.status}).`);
  return response.arrayBuffer();
}

const loader = createShaperLoader({
  fetchWasm,
  importHarfBuzz: (wasm) => (wasm ? withWasmServed(wasmUrl, wasm, () => import('harfbuzzjs')) : import('harfbuzzjs')),
  wait: (attempt) => new Promise((resolve) => setTimeout(resolve, 500 * attempt)),
});

/** HarfBuzz, loading it unless it has been. Rejects when it cannot be loaded; the next call tries again. */
export function loadShaper(): Promise<HarfBuzz> {
  return loader.load();
}

/** Start loading HarfBuzz, for an export that may come: when the export menu opens. Never rejects. */
export function prefetchShaper(): void {
  loader.load().catch(() => {
    // The export that follows loads it again, and reports a failure.
  });
}
