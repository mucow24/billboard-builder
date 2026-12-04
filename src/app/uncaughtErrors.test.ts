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

  it('stops listening', () => {
    stop();
    window.dispatchEvent(rejection(new Error('write failed')));

    expect(useAppStatus.getState().errorMessage).toBeNull();
  });
});
