import { describe, expect, it } from 'vitest';

import type { ImageSourceTransform } from '../document/documentTypes';
import { getImageNodePresentation } from './imagePresentation';

interface Pt {
  x: number;
  y: number;
}

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/**
 * Where a point of the picture (in its own pixels as drawn, `u` across and `v`
 * down) lands in the item's frame, the way PixiImageContent draws it: the
 * wrapper scales by `scaleX`, then turns, then moves.
 */
function pictureToFrame(st: ImageSourceTransform, mirror: boolean, point: Pt): Pt {
  const p = getImageNodePresentation(st, mirror);
  const angle = (p.rotation * Math.PI) / 180;
  const u = point.x * p.scaleX;
  const v = point.y;
  return {
    x: round(p.x + u * Math.cos(angle) - v * Math.sin(angle)),
    y: round(p.y + u * Math.sin(angle) + v * Math.cos(angle)),
  };
}

/** The picture's footprint in the frame, unmirrored: turned about its own top-left (st.x, st.y). */
function pictureBounds(st: ImageSourceTransform, mirror = false) {
  const corners = [
    { x: 0, y: 0 },
    { x: st.width, y: 0 },
    { x: st.width, y: st.height },
    { x: 0, y: st.height },
  ].map((corner) => pictureToFrame(st, mirror, corner));
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return {
    left: round(Math.min(...xs)),
    top: round(Math.min(...ys)),
    right: round(Math.max(...xs)),
    bottom: round(Math.max(...ys)),
  };
}

describe('getImageNodePresentation', () => {
  // Bug #20: the mirrored wrapper was moved by the picture's width along the
  // frame's x axis whatever the picture's turn, so a turned picture swung
  // about a corner, at 90 degrees right out of its frame.
  it.each([0, 30, 90, 180, -45])(
    'mirrors a picture turned %s degrees in place, about its own vertical axis',
    (rotation) => {
      const st: ImageSourceTransform = { x: 100, y: 10, width: 200, height: 100, rotation };
      expect(pictureBounds(st, true)).toEqual(pictureBounds(st));
      // Each point of the mirrored picture is where the unmirrored picture has
      // the point across its own width.
      for (const point of [
        { x: 0, y: 0 },
        { x: 30, y: 70 },
        { x: 200, y: 100 },
      ]) {
        expect(pictureToFrame(st, true, point)).toEqual(
          pictureToFrame(st, false, { x: st.width - point.x, y: point.y }),
        );
      }
    },
  );

  it('keeps a quarter-turned mirrored picture filling its portrait frame', () => {
    // A 200x100 picture turned 90 degrees fills a 100x200 frame exactly.
    const st: ImageSourceTransform = { x: 100, y: 0, width: 200, height: 100, rotation: 90 };
    expect(pictureBounds(st, true)).toEqual({ left: 0, top: 0, right: 100, bottom: 200 });
  });
});
