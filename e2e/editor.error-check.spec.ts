import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './support/test';

// The error check of e2e/support/test.ts itself, on pages that open no editor
// (no request reaches the test server). Each test here must be failed by the
// check when it ends; test.fail() turns that failure into the pass, and
// reports a test the check let through as a failure.

/** Makes `page` throw an uncaught error, and waits until its context has reported it. */
async function throwIn(context: BrowserContext, page: Page, message: string) {
  await page.setContent('<p>A page of its own</p>');
  const reported = context.waitForEvent('weberror');
  await page.evaluate((text) => {
    setTimeout(() => {
      throw new Error(text);
    });
  }, message);
  expect((await reported).error().message).toBe(message);
}

test.describe('the uncaught page error check', () => {
  // test.fail() would also pass on a broken throwIn (no `weberror`, or the
  // wrong message). This one must pass, so a broken helper fails it.
  test('the helper: an allowed error thrown in a context the test opened passes', async ({ browser, allowPageErrors }) => {
    allowPageErrors(/helper check: thrown and allowed/);
    const context = await browser.newContext();
    try {
      await throwIn(context, await context.newPage(), 'helper check: thrown and allowed');
    } finally {
      await context.close();
    }
  });

  test('the control: fails a test when its own page threw', async ({ context, page }) => {
    test.fail();
    await throwIn(context, page, 'thrown in the page the test was given');
  });

  // B34 (docs/reviews/bug-followups.md): the check watched only the context
  // of the `page` it hands each test.
  test('fails a test when a page of a context the test opened threw', async ({ browser }) => {
    test.fail();
    const context = await browser.newContext();
    try {
      await throwIn(context, await context.newPage(), 'B34: thrown in a context the test opened');
    } finally {
      await context.close();
    }
  });

  test('fails a test when a page the test opened with browser.newPage threw', async ({ browser }) => {
    test.fail();
    const page = await browser.newPage();
    try {
      await throwIn(page.context(), page, 'B34: thrown in a page the test opened');
    } finally {
      await page.close();
    }
  });
});
