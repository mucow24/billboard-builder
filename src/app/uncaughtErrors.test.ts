import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetAppStatus, useAppStatus } from '../editor/actions/appStatus';
import { listenForUncaughtErrors } from './uncaughtErrors';

function rejection(reason: unknown): Event {
  // jsdom has no PromiseRejectionEvent.
  return Object.assign(new Event('unhandledrejection'), { reason });
}

describe('listenForUncaughtErrors', () => {
  let stop: () => void;

  beforeEach(() => {
    resetAppStatus();
    stop = listenForUncaughtErrors(window);
  });

  afterEach(() => {
    stop();
  });

  it('keeps the first uncaught error for the banner that offers Save to JSON and Reload', () => {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('ticker broke'), message: 'Uncaught Error: ticker broke' }));
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('and then this') }));

    expect(useAppStatus.getState().uncaughtError).toBe('ticker broke');
  });

  it('ignores the ResizeObserver loop notice, which is not an error', () => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }),
    );

    expect(useAppStatus.getState().uncaughtError).toBeNull();
  });

  it('puts an unhandled rejection on the error surface', () => {
    window.dispatchEvent(rejection(new Error('write failed')));

    expect(useAppStatus.getState().errorMessage).toBe('Something went wrong: write failed');
    expect(useAppStatus.getState().uncaughtError).toBeNull();
  });

  // B33: a chunk that did not download (Pixi's renderer as the canvas starts) needs a reload.
  it('takes a failed download of a chunk to the banner that offers Reload', () => {
    const failed = 'Failed to fetch dynamically imported module: http://localhost/assets/WebGLRenderer-x.js';
    window.dispatchEvent(rejection(new TypeError(failed)));

    expect(useAppStatus.getState().uncaughtError).toBe(failed);
    expect(useAppStatus.getState().errorMessage).toBeNull();
  });

  it('stops listening', () => {
    stop();
    window.dispatchEvent(rejection(new Error('write failed')));

    expect(useAppStatus.getState().errorMessage).toBeNull();
  });
});
