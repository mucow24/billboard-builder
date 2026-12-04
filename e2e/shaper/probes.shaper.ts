import { mkdirSync, writeFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { expect, test } from '../support/test';
import { openFreshEditor, waitForBundledFonts } from '../support/startup';

// Two questions of the planning session, answered in each installed browser
// (playwright.shaper.config.ts). Each test writes what it found to
// tmp/shaper/<question>-<browser>.json; neither fails on the answer.

function record(name: string, browserName: string, result: unknown): void {
  mkdirSync('tmp/shaper', { recursive: true });
  writeFileSync(`tmp/shaper/${name}-${browserName}.json`, JSON.stringify(result, null, 2));
}

/**
 * Draws Cyrillic in Poiret One, which has Serbian forms, on 2D canvases set up
 * four ways, and returns a fingerprint of each drawing: which language decides
 * the forms the canvas draws.
 */
async function serbianForms(page: Page) {
  return page.evaluate(async () => {
    const face = [...document.fonts].find((candidate) => /poiret/i.test(candidate.family));
    if (!face) return { error: 'Poiret One is not among the page fonts' };
    await face.load();
    const family = face.family;
    const text = String.fromCodePoint(0x431, 0x433, 0x434, 0x43f, 0x442);
    const fingerprint = (canvas: HTMLCanvasElement, setUp?: (context: CanvasRenderingContext2D) => void) => {
      canvas.width = 700;
      canvas.height = 160;
      const context = canvas.getContext('2d')!;
      setUp?.(context);
      context.font = `120px ${family}`;
      context.fillText(text, 10, 130);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let hash = 0;
      for (let index = 3; index < data.length; index += 4) hash = (hash * 31 + data[index] * (index % 9973)) % 2_147_483_647;
      return hash;
    };
    const detached = fingerprint(document.createElement('canvas'));
    const withContextLang = fingerprint(document.createElement('canvas'), (context) => {
      (context as unknown as { lang?: string }).lang = 'sr';
    });
    const holder = document.createElement('div');
    holder.lang = 'sr';
    const attached = document.createElement('canvas');
    holder.append(attached);
    document.body.append(holder);
    const attachedInSerbian = fingerprint(attached);
    holder.remove();
    const pageLang = document.documentElement.lang;
    document.documentElement.lang = 'sr';
    const detachedInSerbianPage = fingerprint(document.createElement('canvas'));
    document.documentElement.lang = pageLang;
    return {
      navigatorLanguage: navigator.language,
      pageLang,
      contextLangSupported: 'lang' in CanvasRenderingContext2D.prototype,
      detached,
      withContextLang,
      attachedInSerbian,
      detachedInSerbianPage,
    };
  });
}

test.describe('the language the canvas shapes in, browser locale en-US', () => {
  test.use({ locale: 'en-US' });
  test('records the Serbian forms question', async ({ page, browserName }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    const result = await serbianForms(page);
    record('language-en-US', browserName, result);
    expect(result).not.toHaveProperty('error');
  });
});

test.describe('the language the canvas shapes in, browser locale sr', () => {
  test.use({ locale: 'sr' });
  test('records the Serbian forms question', async ({ page, browserName }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    const result = await serbianForms(page);
    record('language-sr', browserName, result);
    expect(result).not.toHaveProperty('error');
  });
});

// The premise of PR 6b's tab rule, of the safety net's tab class and of
// drawnAsSpace.ts: the canvas turns a tab, a line tabulation (U+000B, which
// the HTML rule does not name) and a form feed into a space before it shapes,
// so in Libre Barcode 128 Text, which substitutes every space, each draws the
// barcode space too.
test('the canvas draws a tab, U+000B and U+000C as the shaped space (Libre Barcode 128 Text)', async ({ page, browserName }) => {
  await openFreshEditor(page);
  await waitForBundledFonts(page);
  const result = await page.evaluate(async () => {
    const face = [...document.fonts].find((candidate) => /libre ?barcode ?128 ?text/i.test(candidate.family));
    if (!face) return { error: 'Libre Barcode 128 Text is not among the page fonts' };
    await face.load();
    // Some browsers give the family with its quotes.
    const family = face.family.replace(/^["']|["']$/g, '');
    const drawing = (text: string, perGrapheme: boolean) => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 140;
      const context = canvas.getContext('2d')!;
      context.font = `100px "${family}"`;
      let x = 10;
      for (const piece of perGrapheme ? [...text] : [text]) {
        context.fillText(piece, x, 110);
        x += context.measureText(piece).width;
      }
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let alpha = 0;
      let hash = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        alpha += pixels[index];
        hash = (hash * 31 + pixels[index] * (index % 9973)) % 2_147_483_647;
      }
      return { width: context.measureText(text).width, end: x, alpha, hash };
    };
    const between = (code: number, perGrapheme: boolean) => drawing(`a${String.fromCharCode(code)}b`, perGrapheme);
    return {
      whole: { tab: between(9, false), lineTab: between(11, false), formFeed: between(12, false), space: drawing('a b', false) },
      perGrapheme: { tab: between(9, true), lineTab: between(11, true), formFeed: between(12, true), space: drawing('a b', true) },
    };
  });
  record('tab-as-space', browserName, result);
  expect(result).not.toHaveProperty('error');
  // Drawn in Libre Barcode itself: three glyphs of 330 units at 100 px.
  expect(result.whole?.space.width).toBeCloseTo(99, 0);
  // The tab, U+000B and U+000C: the characters drawnAsSpace.ts maps to a space.
  for (const drawn of ['tab', 'lineTab', 'formFeed'] as const) {
    expect(result.whole?.[drawn], drawn).toEqual(result.whole?.space);
    expect(result.perGrapheme?.[drawn], drawn).toEqual(result.perGrapheme?.space);
  }
});

test('records whether a dynamic import that failed can be imported again', async ({ page, browserName, baseURL }) => {
  await openFreshEditor(page);
  const url = `${baseURL}/probe-retry-module.js`;
  let requests = 0;
  await page.route('**/probe-retry-module.js*', async (route) => {
    requests += 1;
    if (requests === 1) await route.abort('failed');
    else await route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export const answer = 42;' });
  });
  const result = await page.evaluate(async (moduleUrl) => {
    const attempt = async () => {
      try {
        const module = (await import(/* @vite-ignore */ moduleUrl)) as { answer: number };
        return `loaded ${module.answer}`;
      } catch (error) {
        return `failed: ${String(error).slice(0, 120)}`;
      }
    };
    return { first: await attempt(), second: await attempt(), withQuery: await (async () => {
      try {
        const module = (await import(/* @vite-ignore */ `${moduleUrl}?retry=1`)) as { answer: number };
        return `loaded ${module.answer}`;
      } catch (error) {
        return `failed: ${String(error).slice(0, 120)}`;
      }
    })() };
  }, url);
  record('import-retry', browserName, { ...result, requests });
  expect(result.first).toMatch(/^failed/);
});
