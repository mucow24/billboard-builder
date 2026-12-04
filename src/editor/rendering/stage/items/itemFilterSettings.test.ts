import { describe, expect, it } from 'vitest';

import { createRecorder } from '../../../../test/recorder';
import {
  applyBlurSettings,
  applyShadowSettings,
  blurSettings,
  shadowSettings,
  visibleShadowPaint,
} from './itemFilterSettings';

const shadow = { color: '#112233', blur: 8, offsetX: 3, offsetY: -4, opacity: 0.5 };

describe('blurSettings', () => {
  it('scales the strength by the zoom and pads six strengths, on screen and in a file', () => {
    const input = { blurRadius: 10, itemMaxDim: 200, zoom: 2, baseResolution: 1, maxTextureSize: 16384 };
    expect(blurSettings({ ...input, target: 'screen' })).toEqual({ strength: 20, padding: 120, resolution: 1, clipToViewport: true });
    expect(blurSettings({ ...input, target: 'export' })).toEqual({ strength: 20, padding: 120, resolution: 1, clipToViewport: false });
  });

  it('blurs a wide blur on a smaller texture on screen only', () => {
    const input = { blurRadius: 100, itemMaxDim: 200, zoom: 2, baseResolution: 2, maxTextureSize: 16384 };
    // 400 texels across the strength of 200 px: halved twice, keeping 100.
    expect(blurSettings({ ...input, target: 'screen' }).resolution).toBe(0.5);
    expect(blurSettings({ ...input, target: 'export' }).resolution).toBe(2);
  });

  it('keeps the blurred area within the largest texture, its padding counted at the zoom twice', () => {
    // (1000 + 2 * 240) * 4 = 5920 px wide; 4096 less a margin of 256 holds 3840.
    const settings = blurSettings({
      blurRadius: 10,
      itemMaxDim: 1000,
      zoom: 4,
      baseResolution: 1,
      target: 'export',
      maxTextureSize: 4096,
    });
    expect(settings.padding).toBe(240);
    expect(settings.resolution).toBeCloseTo(3840 / 5920, 12);
  });
});

describe('shadowSettings', () => {
  it("halves the blur, turns the offset with the item and pads past the offset's reach", () => {
    const input = { shadow, rotation: 90, itemMaxDim: 100, zoom: 2, baseResolution: 1, maxTextureSize: 4096 };
    const settings = shadowSettings({ ...input, target: 'screen' });
    expect(settings.blur).toBe(8);
    expect(settings.offset.x).toBeCloseTo(8, 12);
    expect(settings.offset.y).toBeCloseTo(6, 12);
    // The larger offset, six blurs and a margin of 32 px.
    expect(settings.padding).toBeCloseTo(8 + 48 + 32, 12);
    expect(settings.resolution).toBe(1);
    expect(settings.clipToViewport).toBe(true);
    expect(settings.downsampleBlur).toBe(true);
    const exported = shadowSettings({ ...input, target: 'export' });
    expect(exported.clipToViewport).toBe(false);
    expect(exported.downsampleBlur).toBe(false);
  });

  it('keeps the shadowed area within the largest texture', () => {
    const settings = shadowSettings({
      shadow: { blur: 40, offsetX: 0, offsetY: 0 },
      rotation: 0,
      itemMaxDim: 1000,
      zoom: 4,
      baseResolution: 2,
      target: 'export',
      maxTextureSize: 4096,
    });
    // Blur 80, padding 80 * 6 + 32 = 512, area (1000 + 1024) * 4 = 8096 px.
    expect(settings.padding).toBe(512);
    expect(settings.resolution).toBeCloseTo(3840 / 8096, 12);
  });
});

describe('visibleShadowPaint', () => {
  it('folds the colour alpha into the shadow alpha', () => {
    const paint = visibleShadowPaint({ ...shadow, color: '#11223380' });
    expect(paint?.color).toBe('#112233');
    expect(paint?.alpha).toBeCloseTo((0x80 / 255) * 0.5, 12);
  });

  it.each([
    ['no shadow', undefined],
    ['no blur and no offset', { ...shadow, blur: 0, offsetX: 0, offsetY: 0 }],
    ['no opacity', { ...shadow, opacity: 0 }],
    ['a transparent colour', { ...shadow, color: '#11223300' }],
  ])('is null for %s', (_case, value) => {
    expect(visibleShadowPaint(value)).toBeNull();
  });

  it('shows a shadow that is only offset, or only blurred', () => {
    expect(visibleShadowPaint({ ...shadow, blur: 0 })).not.toBeNull();
    expect(visibleShadowPaint({ ...shadow, offsetX: 0, offsetY: 0 })).not.toBeNull();
  });
});

describe('applying the settings', () => {
  it('writes a blur filter strength first, then its padding', () => {
    const { target, calls } = createRecorder({ strength: 0, padding: 0, resolution: 1 as number | 'inherit', clipToViewport: false });
    applyBlurSettings(target, { strength: 20, padding: 120, resolution: 0.5, clipToViewport: true });
    expect(calls).toEqual([
      ['strength', 20],
      ['padding', 120],
      ['resolution', 0.5],
      ['clipToViewport', true],
    ]);
  });

  it('writes a shadow filter padding after its blur and offset, whose setters reset it', () => {
    const { target, calls } = createRecorder({
      blur: 0,
      offset: { x: 0, y: 0 },
      padding: 0,
      resolution: 1 as number | 'inherit',
      clipToViewport: false,
      downsampleBlur: false,
    });
    const offset = { x: 8, y: 6 };
    applyShadowSettings(target, { blur: 8, offset, padding: 88, resolution: 1, clipToViewport: true, downsampleBlur: true });
    expect(calls).toEqual([
      ['blur', 8],
      ['offset', offset],
      ['padding', 88],
      ['resolution', 1],
      ['clipToViewport', true],
      ['downsampleBlur', true],
    ]);
  });
});
