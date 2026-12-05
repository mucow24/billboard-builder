import { reportError, useAppStatus } from '../editor/actions/appStatus';
import { getErrorMessage } from '../editor/actions/errorUtils';

/**
 * Error events that are not errors: browsers report a ResizeObserver whose
 * callback changed the layout again as one, and App.tsx has such an observer.
 */
const BENIGN_ERRORS = [/^ResizeObserver loop/];

/** A dynamic import that failed, in the words of Chromium, WebKit and Firefox. */
const FAILED_IMPORT = /dynamically imported module|Importing a module script failed/;

function describe(error: unknown, fallback: string): string {
  return typeof error === 'string' && error.length > 0 ? error : getErrorMessage(error, fallback);
}

/**
 * Shows what nothing caught, since an error boundary sees only errors thrown
 * while React renders:
 * - an `error` event (a throw from an event handler, a timer, or the canvas's
 *   drawing loop, which stops after one) sets `uncaughtError`, shown with
 *   Save to JSON and Reload until the page reloads: the canvas may no longer
 *   be drawn, so there is nothing to dismiss;
 * - an `unhandledrejection` goes to the error surface like any other failure,
 *   except a failed download of a chunk of the app, which sets `uncaughtError`.
 * The browser logs both already. Returns a function that stops listening.
 */
export function listenForUncaughtErrors(target: Window = window): () => void {
  const onError = (event: ErrorEvent) => {
    const message = describe(event.error ?? event.message, 'Unknown error.');
    if (BENIGN_ERRORS.some((pattern) => pattern.test(message))) {
      return;
    }
    // The first one is kept: later ones are often its consequences.
    if (useAppStatus.getState().uncaughtError === null) {
      useAppStatus.setState({ uncaughtError: message });
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const message = describe(event.reason, 'Unknown error.');
    // A chunk of the app that did not download and that nothing caught, such
    // as Pixi's renderer as the canvas starts (B33): what needs it never runs,
    // and only a reload tries the download again.
    if (FAILED_IMPORT.test(message)) {
      if (useAppStatus.getState().uncaughtError === null) useAppStatus.setState({ uncaughtError: message });
      return;
    }
    reportError(`Something went wrong: ${message}`);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
