import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect } from './test';

/** The path of a bundled font file in the repository. */
export function bundledFontPath(fontFile: string): string {
  return path.join(process.cwd(), 'src/assets/fonts', fontFile);
}

/** Matches the request for a bundled font file, with or without the build's content hash. */
export function fontRequestPattern(fontFile: string): RegExp {
  const { name, ext } = path.parse(fontFile);
  const urlName = encodeURIComponent(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`/${urlName}(-[\\w-]+)?\\${ext}$`);
}

/** The family new text is set in (`DEFAULT_FONT_FAMILY`). */
export const DEFAULT_FONT_FAMILY = 'Barlow';

/**
 * The bundled files of the default family. Startup loads them before the editor
 * appears, with the fonts of the saved canvas, at every start: holding them back
 * keeps the editor from appearing.
 */
export const DEFAULT_FONT_FILES = [
  'Barlow-Regular.ttf',
  'Barlow-Italic.ttf',
  'Barlow-Bold.ttf',
  'Barlow-BoldItalic.ttf',
] as const;

const DEFAULT_FONT_REQUESTS = DEFAULT_FONT_FILES.map(fontRequestPattern);

/** Whether a font request, by URL or served file name, is for a file of the default family. */
export function isDefaultFontRequest(urlOrFileName: string): boolean {
  const { pathname } = new URL(urlOrFileName, 'http://localhost/');
  return DEFAULT_FONT_REQUESTS.some((pattern) => pattern.test(pathname));
}

/** Whether the browser has a loaded face for the family, which is what canvas text needs to be drawn with it. */
export function hasFontFamily(page: Page, family: string): Promise<boolean> {
  return page.evaluate(
    (wanted) =>
      [...document.fonts].some(
        // Chrome reports a family with spaces in quotes.
        (face) => face.family.replace(/^["']|["']$/g, '') === wanted && face.status === 'loaded',
      ),
    family,
  );
}

export async function waitForFontFamily(page: Page, family: string) {
  await expect
    .poll(() => hasFontFamily(page, family), {
      message: `waiting for the font family "${family}" to be registered with the browser`,
      timeout: 30_000,
    })
    .toBe(true);
}
