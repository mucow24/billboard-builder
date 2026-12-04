import type { UploadedFont } from '../editor/document/documentTypes';
import { addRegisteredFont } from '../editor/fonts/fontRegistry';

/**
 * Register a file of `family` with the font registry, as the font loader does
 * once its face has joined `document.fonts`: a bundled regular file unless
 * `overrides` say otherwise. Returns the registered entry. `src/test/setup.ts`
 * empties the registry after every test.
 */
export function registerTestFont(family: string, overrides: Partial<UploadedFont> = {}): UploadedFont {
  const font: UploadedFont = {
    family,
    sourceName: `${family}.ttf`,
    weight: '400',
    style: 'normal',
    kind: 'bundled',
    ...overrides,
  };
  addRegisteredFont(font);
  return font;
}
