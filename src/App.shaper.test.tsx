// The text shaper (HarfBuzz) through the App shell: its download starts as
// soon as the Export menu is reached for, before an SVG export asks for it.
// On the real stores and services, as in the other App tests (src/test/renderApp).
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const prefetchShaper = vi.hoisted(() => vi.fn());
vi.mock(import('./editor/text/shaper'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor/text/shaper')>()),
  prefetchShaper,
}));

import { renderApp, setUpAppTests } from './test/renderApp';

describe('App and the text shaper', () => {
  setUpAppTests();

  it('starts loading the shaper when the Export menu is hovered, and again when it opens', async () => {
    const { user } = await renderApp();
    prefetchShaper.mockClear();
    const exportButton = screen.getByRole('button', { name: /^Export/ });

    await user.hover(exportButton);
    expect(prefetchShaper).toHaveBeenCalled();

    prefetchShaper.mockClear();
    await user.unhover(exportButton);
    expect(prefetchShaper).not.toHaveBeenCalled();
    await user.click(exportButton);
    expect(prefetchShaper).toHaveBeenCalled();
  });

  it('does not load the shaper before the Export menu is reached for', async () => {
    await renderApp();
    expect(prefetchShaper).not.toHaveBeenCalled();
  });
});
