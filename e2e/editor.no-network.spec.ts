import { expect, test } from './support/test';

// The browser under test resolves no host name but this machine's own
// (`--host-resolver-rules` in playwright.config.ts), so a request that no spec
// answers for cannot leave the machine: no test depends on the network, and
// none reaches Google ("Google Fonts" in CLAUDE.md). A spec's stand-in
// (`mockGoogleFonts`, or any `page.route`) answers before a name is resolved,
// so the rule does not touch it; every spec that uses one proves that.

// What the editor asks Google when a canvas is missing a font, without a key.
const GOOGLE_FONT_LIST = 'https://www.googleapis.com/webfonts/v1/webfonts';

test('a request to Google that no spec answers for fails before it leaves the machine', async ({ page }) => {
  await page.setContent('<p>A page of its own</p>');
  const failures: string[] = [];
  page.on('requestfailed', (request) => failures.push(`${request.failure()?.errorText} ${request.url()}`));

  // no-cors: an answer of any status resolves the fetch, so only a request
  // that got no answer at all rejects it.
  const answered = await page.evaluate(
    (url) =>
      fetch(url, { mode: 'no-cors' }).then(
        () => true,
        () => false,
      ),
    GOOGLE_FONT_LIST,
  );

  expect(answered, 'Google answered, so the request left the machine').toBe(false);
  await expect.poll(() => failures).toEqual([`net::ERR_NAME_NOT_RESOLVED ${GOOGLE_FONT_LIST}`]);
});
