import '@testing-library/jest-dom';
// The editor keeps everything in IndexedDB, and has no fallback without it:
// every test file gets an in-memory one (`fake-indexeddb`), shared by its
// tests. For an empty one per test, use `freshIndexedDbPerTest`. Requests
// complete on macrotasks, so code that reaches it runs on real timers.
import 'fake-indexeddb/auto';
import { afterEach, vi } from 'vitest';

import { resetFontRegistry } from '../editor/fonts/fontRegistry';
import { setEscapeStackOpen } from '../editor/input/escapeStackOpen';
import { markRendererStarted } from '../editor/rendering/rendererStarted';
import { resetShellStore } from '../editor/ui/shellStore';
import { FakeCanvasRenderingContext2D, fakeGetContext } from './fakeCanvasContext';
import { FakeLockManager } from './fakeWebLocks';

// The font registry, the shell store and the Escape stack's flag are module
// state that outlives a test: every test starts with no font registered, no
// group collapsed and nothing on the Escape stack. (The favorites are reset
// by the tests that read them: importing them here would load the modules
// they import before a test file can mock them.)
afterEach(() => {
  resetFontRegistry();
  resetShellStore();
  setEscapeStackOpen(false);
});

/**
 * Installs a stand-in for a browser global jsdom lacks, for the whole file.
 * Not with `vi.stubGlobal`: `vi.unstubAllGlobals()` (in `freshIndexedDbPerTest`,
 * and in tests that stub a global of their own) would take it away again for
 * every later test of the file. A test's own `vi.stubGlobal` of the same name
 * is undone back to this.
 */
function installGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

class TestFontFace {
  family: string;
  source: string | ArrayBuffer;

  constructor(family: string, source: string | ArrayBuffer) {
    this.family = family;
    this.source = source;
  }

  async load() {
    return this;
  }
}

// DOM-dependent stubs are skipped under the `node` test environment (used by
// e.g. the opentype glyph-outline test), which has no document/HTMLElement.
// jsdom has no `document.fonts`. This one takes faces and lists none, so code
// that walks the registered faces (SVG export) finds none rather than failing.
if (typeof document !== 'undefined') {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      add: vi.fn(),
      *[Symbol.iterator]() {},
    },
  });
}

installGlobal('FontFace', TestFontFace);

// jsdom has no Web Locks API, which the app takes its one-tab lock from.
if (typeof navigator !== 'undefined' && !('locks' in navigator)) {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: new FakeLockManager() });
}

// fake-indexeddb clones what it stores and gives back with Node's
// `structuredClone`, whose ArrayBuffers are of Node's realm, not of the one
// jsdom gives the tests and the app: `instanceof ArrayBuffer` rejects them
// (as the uploaded-font schema does). A browser's IndexedDB gives back its own
// page's. Each ArrayBuffer in a clone is copied into this realm.
if (typeof structuredClone === 'function') {
  const cloneInNodeRealm = structuredClone;
  const intoThisRealm = (value: unknown): unknown => {
    if (value instanceof ArrayBuffer || typeof value !== 'object' || value === null) {
      return value;
    }
    if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') {
      const buffer = new ArrayBuffer((value as ArrayBuffer).byteLength);
      new Uint8Array(buffer).set(new Uint8Array(value as ArrayBuffer));
      return buffer;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    const plainObject = prototype === null || (prototype as { constructor?: { name?: string } }).constructor?.name === 'Object';
    if (Array.isArray(value) || plainObject) {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        record[key] = intoThisRealm(record[key]);
      }
    }
    return value;
  };
  installGlobal('structuredClone', (value: unknown, options?: StructuredSerializeOptions) =>
    intoThisRealm(cloneInNodeRealm(value, options)),
  );
}

// jsdom's Blob, and so its File, has no `text()` or `arrayBuffer()`. A file the
// user picks is read through jsdom's own FileReader instead, as a browser would
// read it. A test that gives one file a reader of its own still can.
if (typeof Blob !== 'undefined' && typeof FileReader !== 'undefined') {
  const readBlob = <T>(blob: Blob, read: 'readAsText' | 'readAsArrayBuffer') =>
    new Promise<T>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as T);
      reader.onerror = () => reject(reader.error);
      reader[read](blob);
    });
  if (!('text' in Blob.prototype)) {
    Object.defineProperty(Blob.prototype, 'text', {
      configurable: true,
      writable: true,
      value(this: Blob) {
        return readBlob<string>(this, 'readAsText');
      },
    });
  }
  if (!('arrayBuffer' in Blob.prototype)) {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      configurable: true,
      writable: true,
      value(this: Blob) {
        return readBlob<ArrayBuffer>(this, 'readAsArrayBuffer');
      },
    });
  }
}

if (typeof HTMLElement !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
}


class TestResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): ResizeObserverEntry[] { return []; }
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = TestResizeObserver;
}

// Make requestAnimationFrame synchronous in tests so rAF-batched state
// updates (session, guides, crop-session) flush immediately within act().
// Returns null so that `rafRef.current = requestAnimationFrame(cb)` leaves
// the ref as null after the callback (which also sets it to null) runs.
installGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
  cb(performance.now());
  return null;
});
installGlobal('cancelAnimationFrame', () => {});

// jsdom doesn't implement PointerEvent.  Production code listens for
// pointermove/pointerup on the window (the only events Chromium fires for
// CDP-driven middle-button gestures).  Fall back to a MouseEvent-derived
// shim so tests can dispatch pointer events without crashing.
if (typeof globalThis.PointerEvent === 'undefined' && typeof MouseEvent !== 'undefined') {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? 'mouse';
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  globalThis.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
}

// jsdom doesn't implement HTMLCanvasElement.getContext (its stub logs "not
// implemented" and returns null). Every canvas gets the one fake 2D context of
// fakeCanvasContext.ts instead, which measures text by documented metrics; any
// other context type, WebGL included, is null, so rasterCaps.ts's probe falls
// through cleanly.
if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: fakeGetContext,
  });
  if (typeof globalThis.CanvasRenderingContext2D === 'undefined') {
    installGlobal('CanvasRenderingContext2D', FakeCanvasRenderingContext2D);
  }
}

// Every test file gets the real @pixi/react except its Application, which needs
// WebGL: the stub of pixiReactStub.tsx stands in for it.
vi.mock(import('@pixi/react'), async (importOriginal) => {
  const actual = await importOriginal();
  // The stub takes any props: it renders its children and ignores the rest.
  const { Application } = await import('./pixiReactStub');
  return { ...actual, Application: Application as unknown as typeof actual.Application };
});

// The stub never starts a renderer, so it never calls `onInit`. Startup holds
// the background fonts back until a renderer has started (at most
// RENDERER_WAIT_MS): in tests they go at once, as they did before.
markRendererStarted();

// Filter known-harmless React warnings caused by the stub Application.
// Production uses @pixi/react v8's lowercase JSX (<pixiContainer>, etc.), which
// the real Application's own reconciler renders. Under the stub its children go
// to React-DOM, which treats the tags as unknown HTML and complains about
// casing, unknown elements, and Pixi-specific props. These never appear in
// production.
//
// Match the format string (args[0]) which contains %s placeholders before
// Node's util.format substitutes the prop/tag names — so the regexes need to
// be on the static text, not the resolved values.
const PIXI_MOCK_NOISE = [
  /is using incorrect casing\. Use PascalCase for React components/,
  /is unrecognized in this browser/,
  /React does not recognize the .+ prop on a DOM element/,
  /Invalid value for prop .+ on <.+> tag/,
];

// Only the eventMode / hitArea / draw / tileScale props that flow from @pixi/react JSX.
// Restrict on the substituted arg so unrelated DOM prop typos still surface.
const PIXI_PROP_NAMES = new Set(['eventMode', 'hitArea', 'draw', 'tileScale']);

const originalConsoleError = console.error;
console.error = (...args: unknown[]) => {
  const first = args[0];
  const message = typeof first === 'string' ? first : '';
  if (!PIXI_MOCK_NOISE.some((re) => re.test(message))) {
    originalConsoleError(...args);
    return;
  }
  // For prop-style messages, verify the substituted value is a known Pixi
  // prop name (or tag like 'pixi*') before suppressing.  Otherwise pass through.
  if (
    /React does not recognize the .+ prop on a DOM element/.test(message) ||
    /Invalid value for prop .+ on <.+> tag/.test(message)
  ) {
    const propName = typeof args[1] === 'string' ? args[1] : '';
    const tagName = typeof args[2] === 'string' ? args[2] : '';
    const isPixiProp = PIXI_PROP_NAMES.has(propName);
    const isPixiTag = tagName.startsWith('pixi') || propName.startsWith('pixi');
    if (!isPixiProp && !isPixiTag) {
      originalConsoleError(...args);
      return;
    }
  }
  // For casing / unrecognized-tag messages, verify the substituted tag starts
  // with "pixi".  Otherwise pass through.
  if (
    /is using incorrect casing\. Use PascalCase for React components/.test(message) ||
    /is unrecognized in this browser/.test(message)
  ) {
    const tagName = typeof args[1] === 'string' ? args[1] : '';
    if (!tagName.startsWith('pixi')) {
      originalConsoleError(...args);
      return;
    }
  }
};
