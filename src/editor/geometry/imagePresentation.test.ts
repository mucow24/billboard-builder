import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../document/documentDefaults';
import type { ImageCanvasItem, ImageSourceTransform } from '../document/documentTypes';
import {
  buildImageMirrorChange,
  buildVisibleImageCropFromSourceTransform,
  getImageNodePresentation,
  resizeItemTo,
  scaleImageSourceTransform,
} from './imagePresentation';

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
function pictureBounds(st: ImageSourceTransform, mirror: boolean) {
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
      expect(pictureBounds(st, true)).toEqual(pictureBounds(st, false));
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

describe('scaleImageSourceTransform', () => {
  it('scales an unturned picture in the frame axes', () => {
    expect(
      scaleImageSourceTransform({ x: -50, y: -20, width: 300, height: 150, rotation: 0 }, 2, 0.5),
    ).toEqual({ x: -100, y: -10, width: 600, height: 75, rotation: 0 });
  });

  // Bug #22: a picture turned a quarter inside its frame was stretched along
  // the frame's axes in its own, so it no longer filled the frame.
  it.each([
    // A 200x100 picture turned to fill a 100x200 frame, the frame made 200x200.
    { rotation: 90, st: { x: 100, y: 0, width: 200, height: 100 }, frame: { w: 100, h: 200 } },
    { rotation: -90, st: { x: 0, y: 200, width: 200, height: 100 }, frame: { w: 100, h: 200 } },
    { rotation: 270, st: { x: 0, y: 200, width: 200, height: 100 }, frame: { w: 100, h: 200 } },
    { rotation: 180, st: { x: 200, y: 100, width: 200, height: 100 }, frame: { w: 200, h: 100 } },
  ])('keeps a picture turned $rotation degrees filling its frame', ({ rotation, st, frame }) => {
    const before: ImageSourceTransform = { ...st, rotation };
    expect(pictureBounds(before, false)).toEqual({ left: 0, top: 0, right: frame.w, bottom: frame.h });

    for (const [ratioX, ratioY] of [
      [2, 1],
      [1, 3],
      [0.5, 1.5],
    ]) {
      const after = scaleImageSourceTransform(before, ratioX, ratioY);
      expect(after.rotation).toBe(rotation);
      expect(pictureBounds(after, false)).toEqual({
        left: 0,
        top: 0,
        right: round(frame.w * ratioX),
        bottom: round(frame.h * ratioY),
      });
    }
  });

  it('scales a picture turned by any other angle evenly, about where its centre goes', () => {
    const before: ImageSourceTransform = { x: 20, y: -30, width: 200, height: 100, rotation: 30 };
    const after = scaleImageSourceTransform(before, 2, 1);
    // Even: the picture keeps its proportions, by the larger of the two ratios.
    expect(after.width).toBeCloseTo(400, 6);
    expect(after.height).toBeCloseTo(200, 6);
    expect(after.rotation).toBe(30);
    // Its centre goes where the frame's stretch takes the old centre.
    const centre = (st: ImageSourceTransform) => pictureToFrame(st, false, { x: st.width / 2, y: st.height / 2 });
    const oldCentre = centre(before);
    const newCentre = centre(after);
    expect(newCentre.x).toBeCloseTo(oldCentre.x * 2, 2);
    expect(newCentre.y).toBeCloseTo(oldCentre.y, 2);
  });

  it('scales a turned picture exactly when both ratios are the same', () => {
    const before: ImageSourceTransform = { x: 20, y: -30, width: 200, height: 100, rotation: 30 };
    expect(scaleImageSourceTransform(before, 1.5, 1.5)).toEqual({
      x: 30,
      y: -45,
      width: 300,
      height: 150,
      rotation: 30,
    });
  });
});

describe('resizeItemTo', () => {
  const rectangle = createRectangleItem({ width: 400, height: 200, scaleX: 1.5, scaleY: 0.5 });
  const image = {
    ...createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    }),
    scaleX: 0.5,
  };

  it('puts a drawn size into the box at scale 1 and leaves the other axis alone', () => {
    expect(resizeItemTo(rectangle, { mode: 'size', width: 300, height: null })).toEqual({ width: 300, scaleX: 1 });
    expect(resizeItemTo(rectangle, { mode: 'size', width: 300, height: 50 })).toEqual({
      width: 300,
      height: 50,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('sets a scale and keeps the box', () => {
    expect(resizeItemTo(rectangle, { mode: 'scale', width: null, height: 2 })).toEqual({ scaleY: 2 });
  });

  it("stretches an image's picture by as much as its drawn size grows", () => {
    // Drawn 200 by 300: a width of 100 halves it, a scale of 1 doubles it.
    expect(resizeItemTo(image, { mode: 'size', width: 100, height: null })).toMatchObject({
      sourceTransform: { ...image.sourceTransform, width: 200 },
    });
    expect(resizeItemTo(image, { mode: 'scale', width: 1, height: 0.5 })).toMatchObject({
      sourceTransform: { ...image.sourceTransform, width: 800, height: 150 },
    });
  });

  it('leaves the picture as it is along an axis drawn at no size', () => {
    const flat = { ...image, width: 0 };
    expect(resizeItemTo(flat, { mode: 'size', width: 100, height: null })).toMatchObject({ sourceTransform: image.sourceTransform });
  });
});

describe('buildImageMirrorChange', () => {
  function imageItem(overrides: Partial<ImageCanvasItem>): ImageCanvasItem {
    return {
      ...createImageItem({
        src: 'data:image/png;base64,AAAA',
        mimeType: 'image/png',
        originalWidth: 200,
        originalHeight: 100,
        width: 100,
        height: 100,
      }),
      ...overrides,
    };
  }

  // Bug #24: Mirror flipped the picture inside its own footprint, so a
  // cropped image showed the opposite part of the picture instead of what
  // was visible, flipped.
  it.each([
    { name: 'the left half of a picture', st: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, mirror: false },
    { name: 'a mirrored picture', st: { x: -40, y: -10, width: 200, height: 100, rotation: 0 }, mirror: true },
    { name: 'a picture turned a quarter', st: { x: 100, y: -20, width: 200, height: 100, rotation: 90 }, mirror: false },
    { name: 'a mirrored picture turned 30 degrees', st: { x: 10, y: -60, width: 200, height: 100, rotation: 30 }, mirror: true },
  ])('flips what the frame shows of $name across the frame', ({ st, mirror }) => {
    // A 100x100 frame, drawn at 150% across.
    const item = imageItem({ scaleX: 1.5, sourceTransform: st, mirrorHorizontal: mirror });
    const frameWidth = 150;
    const change = buildImageMirrorChange(item, !mirror);
    expect(change.mirrorHorizontal).toBe(!mirror);
    const after = change.sourceTransform ?? st;
    for (const point of [
      { x: 0, y: 0 },
      { x: 30, y: 70 },
      { x: 200, y: 100 },
    ]) {
      const before = pictureToFrame(st, mirror, point);
      expect(pictureToFrame(after, !mirror, point)).toEqual({ x: round(frameWidth - before.x), y: before.y });
    }
  });

  it('keeps the part of the picture that is shown', () => {
    const item = imageItem({
      crop: { x: 0, y: 0, width: 100, height: 100 },
      sourceTransform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    const change = buildImageMirrorChange(item, true);
    const mirrored = { ...item, ...change };
    expect(buildVisibleImageCropFromSourceTransform(mirrored, mirrored.sourceTransform)).toEqual(
      buildVisibleImageCropFromSourceTransform(item, item.sourceTransform),
    );
  });

  it('changes nothing but the flag when the image is already that way', () => {
    const item = imageItem({ mirrorHorizontal: true });
    expect(buildImageMirrorChange(item, true)).toEqual({ mirrorHorizontal: true });
  });
});
