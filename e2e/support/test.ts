import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { test as base, expect, type BrowserContext, type ConsoleMessage } from '@playwright/test';

import { expectCanvasDrawn } from './drawnCanvas';
import { installImageDecoder } from './pixels';

export { expect };

/**
 * The `test` every spec uses (lint requires it): Playwright's, with an
 * automatic check of what the app reported while the test ran.
 *
 * Every check below covers the test's browser context and every context the
 * test opens itself (`browser.newContext`, `browser.newPage`).
 *
 * - An uncaught error in any page of those contexts (Playwright's
 *   `pageerror`, collected for the whole context as `weberror`) fails the test
 *   when it ends, listing the errors. A test that feeds the app input meant to
 *   make it throw calls `allowPageErrors(pattern)` first, with a comment saying
 *   why; errors matching an allowed pattern do not fail it.
 * - Console messages of type `error` do not fail the test. Each distinct one
 *   is recorded on it as a `console-error` annotation, which the gate's e2e
 *   summary counts, so a full run shows which tests produce them before
 *   deciding whether they should fail too.
 * - A request to the test server that failed, other than one its page
 *   cancelled (ERR_ABORTED), is recorded as a `request-failed` annotation,
 *   `<UTC time> <error> <path>`, which the gate's summary groups by error and
 *   worker (B30 in docs/reviews/bug-followups.md). A test that makes a request
 *   fail on purpose calls `allowFailedRequest(pattern)` for its path, with a
 *   comment saying why; only that test's failures of matching paths are left out.
 *
 * And one check of the pages the test's own context still has open when a
 * test has passed: the canvas shows what the stage holds (`expectCanvasDrawn`
 * in `support/drawnCanvas.ts`). The stage draws a frame only when something
 * changed, so a change it is not told of would leave the old picture on the
 * screen; this fails the test that ends with one. It looks only where the
 * renderer draws one scene to the same pixels every time (a software
 * renderer, not a developer's GPU), and records what it did as the test's
 * `drawn-canvas` annotation.
 */
interface ErrorCheckFixtures {
  /** Lets uncaught page errors whose `Name: message` matches `pattern` pass. */
  allowPageErrors: (pattern: RegExp) => void;
  /** Leaves out of the `request-failed` annotations this test's failed requests whose path matches `pattern`. */
  allowFailedRequest: (pattern: RegExp) => void;
  /** Automatic: collects page and console errors; yields the allowed patterns of page errors and of failed requests' paths. */
  pageErrorCheck: { pageErrors: RegExp[]; failedRequests: RegExp[] };
  /** Automatic: the shared image decoder (`support/pixels.ts`) in every page. */
  imageDecoder: void;
  /** Automatic: after a test that passed, the canvas of every page still open shows what the stage holds. */
  drawnCanvasCheck: void;
}

/** At most this many console-error annotations per test, each at most this long. */
const MAX_CONSOLE_ERRORS = 20;
const MAX_MESSAGE_LENGTH = 300;
/** At most this many request-failed annotations per test; past it, one request-failed-dropped with the rest's count. */
const MAX_FAILED_REQUESTS = 20;
/** Stack lines listed per uncaught error. */
const STACK_LINES = 5;

interface PageError {
  /** `Name: message`, which allowed patterns are matched against. */
  summary: string;
  /** The summary with the top of the stack and the page's address. */
  detail: string;
}

/** `BB_E2E_NET_LOG=1` turns on Chromium's network log for B30; anything else, or nothing, leaves it off. */
const NET_LOG = process.env.BB_E2E_NET_LOG === '1';

// The fixtures' callback is named `run`, not Playwright's usual `use`, which
// lint would take for a React hook.
export const test = base.extend<ErrorCheckFixtures>({
  // B30 (docs/reviews/bug-followups.md), opt-in: each worker's browser writes
  // Chromium's network log, default capture mode (no cookies, no bodies), to
  // test-results/netlog/ (git-ignored, emptied by the next run). Never on in
  // gates. Nothing from a log is committed but what describes a failed
  // connection (error, port, time); the logs are deleted after use.
  launchOptions: [
    async ({ launchOptions }, run, workerInfo) => {
      if (!NET_LOG) {
        await run(launchOptions);
        return;
      }
      const dir = join(workerInfo.project.outputDir, 'netlog');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `worker-${workerInfo.parallelIndex}-${process.pid}.json`);
      const args = [...(launchOptions.args ?? []), `--log-net-log=${file}`, '--net-log-capture-mode=Default'];
      await run({ ...launchOptions, args });
    },
    { scope: 'worker' },
  ],
  pageErrorCheck: [
    async ({ browser, context, baseURL }, run, testInfo) => {
      const allowed = { pageErrors: [] as RegExp[], failedRequests: [] as RegExp[] };
      const pageErrors: PageError[] = [];
      const consoleErrors = new Set<string>();
      const failed: Array<{ path: string; description: string }> = [];
      const watch = (watched: BrowserContext) => {
        watched.on('requestfailed', (request) => {
          const error = request.failure()?.errorText ?? 'unknown';
          if (error === 'net::ERR_ABORTED' || !baseURL || !request.url().startsWith(baseURL)) return;
          const path = request.url().slice(baseURL.length);
          failed.push({ path, description: `${new Date().toISOString()} ${error} ${path}` });
        });
        watched.on('weberror', (webError) => {
          const error = webError.error();
          const summary = `${error.name}: ${error.message}`;
          const stack = (error.stack ?? '').split('\n').slice(1, 1 + STACK_LINES).join('\n');
          const url = webError.page()?.url();
          pageErrors.push({ summary, detail: [summary, stack, url ? `    in ${url}` : ''].filter(Boolean).join('\n') });
        });
        watched.on('console', (message) => {
          if (message.type() === 'error') consoleErrors.add(describeConsoleError(message));
        });
      };
      watch(context);
      // B34: a context the test opens itself (browser.newContext, or
      // browser.newPage, which opens one through it) is watched the same way.
      // Playwright tells nothing when a context is created, so the browser's
      // newContext is wrapped for this test and put back after it.
      const newContext = browser.newContext;
      browser.newContext = async (...options) => {
        const opened = await newContext.apply(browser, options);
        watch(opened);
        return opened;
      };

      try {
        await run(allowed);
      } finally {
        browser.newContext = newContext;
      }

      const failedRequests = failed
        .filter(({ path }) => !allowed.failedRequests.some((pattern) => path.search(pattern) >= 0))
        .map(({ description }) => description);
      for (const description of [...consoleErrors].slice(0, MAX_CONSOLE_ERRORS)) {
        testInfo.annotations.push({ type: 'console-error', description });
      }
      for (const description of failedRequests.slice(0, MAX_FAILED_REQUESTS)) {
        testInfo.annotations.push({ type: 'request-failed', description: description.slice(0, MAX_MESSAGE_LENGTH) });
      }
      if (failedRequests.length > MAX_FAILED_REQUESTS) {
        // The summary then counts this attempt's errors as "at least".
        const dropped = String(failedRequests.length - MAX_FAILED_REQUESTS);
        testInfo.annotations.push({ type: 'request-failed-dropped', description: dropped });
      }
      const unexpected = pageErrors.filter(({ summary }) => !allowed.pageErrors.some((pattern) => summary.search(pattern) >= 0));
      if (unexpected.length > 0) {
        throw new Error(
          `${unexpected.length} uncaught page error${unexpected.length === 1 ? '' : 's'} during the test ` +
            '(allowPageErrors(pattern) is only for input meant to make the app throw):\n\n' +
            unexpected.map(({ detail }) => detail).join('\n\n'),
        );
      }
    },
    { auto: true },
  ],
  imageDecoder: [
    async ({ context }, run) => {
      await context.addInitScript(installImageDecoder);
      await run();
    },
    { auto: true },
  ],
  drawnCanvasCheck: [
    async ({ context }, run, testInfo) => {
      await run();
      if (testInfo.status !== 'passed') return;
      for (const page of context.pages()) await expectCanvasDrawn(page, testInfo);
    },
    { auto: true },
  ],
  allowPageErrors: async ({ pageErrorCheck }, run) => {
    await run((pattern) => {
      pageErrorCheck.pageErrors.push(pattern);
    });
  },
  allowFailedRequest: async ({ pageErrorCheck }, run) => {
    await run((pattern) => {
      pageErrorCheck.failedRequests.push(pattern);
    });
  },
});

/** The message, and where it came from without the run's own origin, shortened. */
function describeConsoleError(message: ConsoleMessage) {
  const { url, lineNumber } = message.location();
  const source = url ? ` (${url.replace(/^https?:\/\/[^/]+/, '')}:${lineNumber})` : '';
  const text = `${message.text()}${source}`;
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH - 3)}...` : text;
}
