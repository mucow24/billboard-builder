import type { Graphics } from 'pixi.js';

/**
 * What an image item shows in place of its picture: a faint box while it
 * loads, and a red box with a cross through it once it has failed to load (or
 * has fired nothing within the image store's deadline), so a broken image no
 * longer looks like one still loading. An export draws the same.
 */
export function drawImagePlaceholder(g: Graphics, status: 'loading' | 'error', width: number, height: number): void {
  g.clear();
  g.rect(0, 0, width, height);
  if (status === 'loading') {
    g.fill({ color: 0x334455, alpha: 0.3 });
    g.stroke({ color: 0x5588aa, alpha: 0.5, width: 1 });
    return;
  }
  g.fill({ color: 0x663333, alpha: 0.3 });
  g.stroke({ color: 0xcc5555, alpha: 0.8, width: 1 });
  g.moveTo(0, 0).lineTo(width, height).moveTo(width, 0).lineTo(0, height);
  g.stroke({ color: 0xcc5555, alpha: 0.8, width: 1 });
}
