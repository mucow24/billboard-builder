import { describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import { normalizeProjectDocument } from '../../document/documentNormalizer';
import type { CanvasNode, ImageCanvasItem, ProjectDocument, TextCanvasItem } from '../../document/documentTypes';
import { fakeMeasurer, fakeOutlineFont, makeSvgDeps, nullOutlineProvider } from '../../../test/svgExportFakes';
import type { FontOutlineProvider, TextMeasure } from '../../text/types';
import { documentToSvg } from './documentToSvg';

/** Pull the pen-X start of every glyph out of the emitted `<path d>` (fake glyph encodes it as `M{penX} {baselineY}`). */
function glyphPositions(svg: string): { penX: number; baselineY: number }[] {
  const d = svg.match(/<path d="([^"]+)"/)?.[1] ?? '';
  return [...d.matchAll(/M(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => ({
    penX: Number(m[1]),
    baselineY: Number(m[2]),
  }));
}

function docWith(overrides: Partial<ProjectDocument>): ProjectDocument {
  return { ...createDefaultProjectDocument(), ...overrides };
}

function svgOf(nodes: CanvasNode[]): string {
  return documentToSvg(docWith({ nodes }), makeSvgDeps()).svg;
}

describe('documentToSvg — document scaffold', () => {
  it('emits an <svg> root with xmlns, viewBox and pixel size matching the canvas', () => {
    const doc = docWith({ canvas: { width: 2048, height: 1024 }, nodes: [] });
    const { svg } = documentToSvg(doc, makeSvgDeps());

    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 2048 1024"');
    expect(svg).toContain('width="2048"');
    expect(svg).toContain('height="1024"');
  });

  it('paints an opaque background as a full-canvas rect', () => {
    const doc = docWith({ canvas: { width: 800, height: 600 }, background: '#ff0000', nodes: [] });
    const { svg } = documentToSvg(doc, makeSvgDeps());

    expect(svg).toMatch(/<rect[^>]*width="800"[^>]*height="600"[^>]*fill="#ff0000"/);
  });

  it('omits the background rect when the background is fully transparent', () => {
    const doc = docWith({ canvas: { width: 800, height: 600 }, background: '#ffffff00', nodes: [] });
    const { svg } = documentToSvg(doc, makeSvgDeps());

    expect(svg).not.toContain('<rect');
  });

  it('returns no warnings for an empty document', () => {
    const { warnings } = documentToSvg(docWith({ nodes: [] }), makeSvgDeps());
    expect(warnings).toEqual([]);
  });
});

describe('documentToSvg — scaled items', () => {
  it('draws an item width * scaleX by height * scaleY, as the canvas does', () => {
    const scale = { scaleX: 0.5, scaleY: 2 };
    const svg = svgOf([
      createRectangleItem({ x: 10, y: 20, width: 100, height: 50, fill: '#abcdef', strokeWidth: 0, ...scale }),
      createEllipseItem({ x: 0, y: 0, width: 100, height: 50, strokeWidth: 0, ...scale }),
    ]);

    expect(svg).toContain('<rect x="0" y="0" width="50" height="100" fill="#abcdef"/>');
    expect(svg).toMatch(/<ellipse cx="25" cy="50" rx="25" ry="50"/);
  });
});

describe('documentToSvg — rectangle', () => {
  it('wraps the item in a translate group and draws the rect in local space', () => {
    const svg = svgOf([
      createRectangleItem({ x: 10, y: 20, width: 100, height: 50, fill: '#abcdef', strokeWidth: 0 }),
    ]);
    expect(svg).toContain('transform="translate(10 20)"');
    expect(svg).toContain('<rect x="0" y="0" width="100" height="50" fill="#abcdef"/>');
  });

  it('emits rx for a rounded rectangle', () => {
    const svg = svgOf([createRectangleItem({ width: 100, height: 50, cornerRadius: 8 })]);
    expect(svg).toMatch(/<rect[^>]*rx="8"/);
  });

  it('emits stroke + stroke-width when strokeWidth > 0 and omits it otherwise', () => {
    const stroked = svgOf([createRectangleItem({ strokeWidth: 4, stroke: '#112233ff' })]);
    expect(stroked).toContain('stroke="#112233"');
    expect(stroked).toContain('stroke-width="4"');

    const plain = svgOf([createRectangleItem({ strokeWidth: 0 })]);
    expect(plain).not.toContain('stroke-width');
  });
});

describe('documentToSvg — ellipse', () => {
  it('emits an <ellipse> centred in its box', () => {
    const svg = svgOf([createEllipseItem({ x: 0, y: 0, width: 100, height: 60, strokeWidth: 0 })]);
    expect(svg).toContain('<ellipse cx="50" cy="30" rx="50" ry="30"');
  });

  it('emits a wedge as a closed <path> with round joins, as the canvas draws it', () => {
    const svg = svgOf([
      createEllipseItem({ x: 0, y: 0, width: 100, height: 60, fill: '#ff0000', stroke: '#0000ff', strokeWidth: 4, arcLength: 90 }),
    ]);
    expect(svg).toContain('<path d="M50 30 L50 0 A50 30 0 0 1 100 30 Z" fill="#ff0000"');
    expect(svg).toContain('stroke-linejoin="round"');
    expect(svg).not.toContain('<ellipse');
  });

  it('emits an open arc as the curve alone, unfilled, and an open whole ellipse as an unfilled ring', () => {
    const arc = svgOf([
      createEllipseItem({ x: 0, y: 0, width: 100, height: 100, stroke: '#0000ff', strokeWidth: 4, arcLength: 90, arcClosed: false }),
    ]);
    expect(arc).toContain('<path d="M50 0 A50 50 0 0 1 100 50" fill="none"');
    expect(arc).not.toContain('stroke-linejoin');

    const ring = svgOf([createEllipseItem({ x: 0, y: 0, width: 100, height: 100, arcClosed: false })]);
    expect(ring).toContain('<ellipse cx="50" cy="50" rx="50" ry="50" fill="none"');
  });

  it('writes no gradient for an open ellipse, which is never filled', () => {
    const gradient = { gradientEnabled: true, secondaryFill: '#0000ff', strokeWidth: 4 };
    expect(svgOf([createEllipseItem({ ...gradient, arcLength: 90, arcClosed: false })])).not.toContain('<linearGradient');
    expect(svgOf([createEllipseItem({ ...gradient, arcLength: 90 })])).toContain('<linearGradient');
  });
});

describe('documentToSvg — ngon', () => {
  it('emits a <polygon> with exactly `sides` vertices', () => {
    const svg = svgOf([createNgonItem({ width: 100, height: 100, sides: 6, strokeWidth: 0 })]);
    const match = svg.match(/<polygon points="([^"]+)"/);
    expect(match).not.toBeNull();
    expect(match![1].trim().split(/\s+/)).toHaveLength(6);
  });
});

describe('documentToSvg — polygon', () => {
  const vertices = [
    { x: 10, y: 20 },
    { x: 110, y: 20 },
    { x: 60, y: 120 },
  ];

  it('emits a closed <path> in local space inside a translate group', () => {
    const svg = svgOf([
      createPolygonItem({ vertices, fill: '#abcdef', strokeWidth: 0 }),
    ]);
    expect(svg).toContain('transform="translate(10 20)"');
    const d = svg.match(/<path d="([^"]+)"/)?.[1];
    expect(d).toBe('M 0 0 L 100 0 L 50 100 Z');
    expect(svg).toContain('fill="#abcdef"');
  });

  it('emits an open stroke-only path with square-cut ends when closed is false', () => {
    const svg = svgOf([
      createPolygonItem({ vertices, closed: false, stroke: '#112233ff', strokeWidth: 4 }),
    ]);
    const d = svg.match(/<path d="([^"]+)"/)?.[1];
    expect(d).toBe('M 0 0 L 100 0 L 50 100');
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke-linejoin="round"');
    expect(svg).not.toContain('stroke-linecap');
    expect(svg).toContain('stroke-width="4"');
  });

  it('rounds corners with quadratic curves when curveRadius > 0', () => {
    const svg = svgOf([
      createPolygonItem({ vertices, curveRadius: 10, strokeWidth: 0 }),
    ]);
    const d = svg.match(/<path d="([^"]+)"/)?.[1] ?? '';
    expect(d.match(/Q /g)).toHaveLength(3);
    expect(d.endsWith('Z')).toBe(true);
  });
});

describe('documentToSvg — line', () => {
  it('emits a line as an open two-point path inside its translate group', () => {
    const svg = svgOf([
      createLineItem({ vertices: [{ x: 5, y: 5 }, { x: 50, y: 80 }], strokeWidth: 6, stroke: '#ffffffff' }),
    ]);
    expect(svg).not.toContain('<line');
    expect(svg).toContain('translate(5 5)');
    expect(svg.match(/<path d="([^"]+)"/)?.[1]).toBe('M 0 0 L 45 75');
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke-linejoin="round"');
    expect(svg).not.toContain('stroke-linecap');
    expect(svg).toContain('stroke="#ffffff"');
    expect(svg).toContain('stroke-width="6"');
  });
});

describe('documentToSvg — image', () => {
  it('emits an <image> referencing the source data URL inside its translate group', () => {
    const svg = svgOf([
      createImageItem({
        src: 'data:image/png;base64,IMG',
        mimeType: 'image/png',
        originalWidth: 40,
        originalHeight: 40,
        x: 1,
        y: 2,
      }),
    ]);
    expect(svg).toContain('transform="translate(1 2)"');
    expect(svg).toContain('href="data:image/png;base64,IMG"');
  });

  // Bug #82: the export drew one <image> stretching the whole picture over
  // the frame, whatever the crop, source transform, mirror and adjustments.
  function imageWith(overrides: Partial<ImageCanvasItem>): ImageCanvasItem {
    return {
      ...createImageItem({
        src: 'data:image/png;base64,IMG',
        mimeType: 'image/png',
        originalWidth: 400,
        originalHeight: 200,
        width: 100,
        height: 100,
      }),
      id: 'img',
      ...overrides,
    };
  }

  /** The image's frame and the picture's placement in it. */
  function framedImage(svg: string) {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const frame = doc.querySelector('g > svg');
    const picture = frame?.querySelector('image');
    return {
      frame: frame && {
        width: frame.getAttribute('width'),
        height: frame.getAttribute('height'),
        overflow: frame.getAttribute('overflow'),
      },
      picture: picture && {
        transform: picture.getAttribute('transform'),
        width: picture.getAttribute('width'),
        height: picture.getAttribute('height'),
        filter: picture.getAttribute('filter'),
      },
    };
  }

  it('shows a cropped picture through its frame, placed by its source transform', () => {
    // The second quarter of a 400x200 picture drawn at 1:1 in a 100x100 frame.
    const svg = svgOf([imageWith({ sourceTransform: { x: -100, y: 0, width: 400, height: 200, rotation: 0 } })]);
    expect(framedImage(svg)).toEqual({
      frame: { width: '100', height: '100', overflow: 'hidden' },
      picture: { transform: 'translate(-100 0)', width: '400', height: '200', filter: null },
    });
  });

  it('mirrors and turns the picture as the canvas does', () => {
    const mirrored = svgOf([
      imageWith({ mirrorHorizontal: true, sourceTransform: { x: -200, y: 0, width: 400, height: 200, rotation: 0 } }),
    ]);
    // Flipped in place: drawn from its right edge leftwards.
    expect(framedImage(mirrored).picture?.transform).toBe('translate(200 0) scale(-1 1)');

    const turned = svgOf([
      imageWith({ height: 400, sourceTransform: { x: 100, y: 0, width: 400, height: 100, rotation: 90 } }),
    ]);
    // Turned a quarter about its own top-left corner.
    expect(framedImage(turned)).toMatchObject({
      frame: { width: '100', height: '400' },
      picture: { transform: 'translate(100 0) rotate(90)', width: '400', height: '100' },
    });
  });

  it('frames the image at the size it is drawn, Width % and Height % included', () => {
    const svg = svgOf([
      imageWith({ scaleX: 2, scaleY: 0.5, sourceTransform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 } }),
    ]);
    expect(framedImage(svg).frame).toMatchObject({ width: '200', height: '50' });
  });

  it('applies the colour adjustments to the picture with the canvas matrices', () => {
    const svg = svgOf([
      imageWith({ adjustments: { brightness: 120, contrast: 50, tintColor: '#ff0000', tintStrength: 50, saturation: 100 } }),
    ]);
    const filterId = framedImage(svg).picture?.filter?.match(/^url\(#(adj-\d+)\)$/)?.[1];
    const filter = new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector(`filter#${filterId}`);
    expect(filter?.getAttribute('color-interpolation-filters')).toBe('sRGB');
    const matrices = Array.from(filter?.querySelectorAll('feColorMatrix') ?? [], (m) => m.getAttribute('values'));
    // Brightness +0.2, then half way to red.
    expect(matrices).toEqual([
      '1 0 0 0 0.2 0 1 0 0 0.2 0 0 1 0 0.2 0 0 0 1 0',
      '0.5 0 0 0 0.5 0 0.5 0 0 0 0 0 0.5 0 0 0 0 0 1 0',
    ]);
  });

  it('saturates between brightness/contrast and tint, with the canvas matrix', () => {
    const svg = svgOf([
      imageWith({ adjustments: { brightness: 120, contrast: 50, tintColor: '#ff0000', tintStrength: 50, saturation: 0 } }),
    ]);
    const filterId = framedImage(svg).picture?.filter?.match(/^url\(#(adj-\d+)\)$/)?.[1];
    const filter = new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector(`filter#${filterId}`);
    const matrices = Array.from(filter?.querySelectorAll('feColorMatrix') ?? [], (m) => m.getAttribute('values'));
    expect(matrices).toEqual([
      '1 0 0 0 0.2 0 1 0 0 0.2 0 0 1 0 0.2 0 0 0 1 0',
      '0.213 0.715 0.072 0 0 0.213 0.715 0.072 0 0 0.213 0.715 0.072 0 0 0 0 0 1 0',
      '0.5 0 0 0 0.5 0 0.5 0 0 0 0 0 0.5 0 0 0 0 0 1 0',
    ]);
  });

  it('adds a filter for Saturation alone, and none at 100', () => {
    const saturated = svgOf([imageWith({ adjustments: { brightness: 100, contrast: 50, tintColor: '#ffffff', tintStrength: 0, saturation: 200 } })]);
    expect(saturated.match(/<feColorMatrix /g)).toHaveLength(1);
    expect(saturated).toContain('values="1.787 -0.715 -0.072 0 0 -0.213 1.285 -0.072 0 0 -0.213 -0.715 1.928 0 0 0 0 0 1 0"');
    const neutral = svgOf([imageWith({ adjustments: { brightness: 100, contrast: 50, tintColor: '#ffffff', tintStrength: 0, saturation: 100 } })]);
    expect(neutral).not.toContain('<filter');
  });

  it('adds no filter for an image without adjustments', () => {
    const svg = svgOf([imageWith({})]);
    expect(svg).not.toContain('<filter');
    expect(framedImage(svg).picture?.filter).toBeNull();
  });
});

describe('documentToSvg — gradient fills', () => {
  it('emits a userSpaceOnUse <linearGradient> referenced by fill=url(#id)', () => {
    const svg = svgOf([
      createRectangleItem({
        id: 'g1',
        width: 100,
        height: 40,
        gradientEnabled: true,
        gradientAngle: 90,
        fill: '#000000',
        secondaryFill: '#ffffff',
        strokeWidth: 0,
      }),
    ]);
    const id = svg.match(/fill="url\(#(grad-\d+)\)"/)?.[1];
    expect(svg).toContain(`<linearGradient id="${id}"`);
    expect(svg).toContain('gradientUnits="userSpaceOnUse"');
    expect(svg).toContain('<stop offset="0" stop-color="#000000"');
    expect(svg).toContain('<stop offset="1" stop-color="#ffffff"');
  });

  it('places gradient endpoints from the shared angle formula (90° → horizontal)', () => {
    const svg = svgOf([
      createRectangleItem({
        id: 'g2',
        width: 100,
        height: 40,
        gradientEnabled: true,
        gradientAngle: 90,
        strokeWidth: 0,
      }),
    ]);
    expect(svg).toMatch(/x1="0" y1="20" x2="100" y2="20"/);
  });
});

describe('documentToSvg — shadow / blur filters', () => {
  it('emits a feDropShadow filter when the shadow is visible', () => {
    const svg = svgOf([
      createRectangleItem({
        id: 's1',
        shadow: { color: '#000000', blur: 4, offsetX: 2, offsetY: 3, opacity: 0.5 },
      }),
    ]);
    const id = svg.match(/filter="url\(#(fx-\d+)\)"/)?.[1];
    expect(svg).toContain(`<filter id="${id}"`);
    expect(svg).toMatch(/<feDropShadow[^>]*dx="2"[^>]*dy="3"/);
    // As soft as the canvas draws it: 0.905 times the blur, plus 1.5.
    expect(svg).toMatch(/<feDropShadow[^>]*stdDeviation="5.12"/);
    expect(svg).toContain('flood-opacity="0.5"');
  });

  it('leaves a shadow without blur sharp', () => {
    const svg = svgOf([
      createRectangleItem({ shadow: { color: '#000000', blur: 0, offsetX: 2, offsetY: 3, opacity: 0.5 } }),
    ]);
    expect(svg).toMatch(/<feDropShadow[^>]*stdDeviation="0"/);
  });

  it('omits the shadow filter when shadow opacity is 0', () => {
    expect(svgOf([createRectangleItem({})])).not.toContain('feDropShadow');
  });

  // B93: the canvas draws no shadow of a colour whose own alpha is 0; the SVG
  // tested Opacity alone and wrote a drop shadow that drew nothing.
  it('omits the shadow filter when the shadow colour is fully transparent, as the canvas does', () => {
    const svg = svgOf([
      createRectangleItem({ shadow: { color: '#00000000', blur: 4, offsetX: 2, offsetY: 3, opacity: 0.5 } }),
    ]);
    expect(svg).not.toContain('feDropShadow');
    expect(svg).not.toContain('<filter');
  });

  it('emits a feGaussianBlur filter for blurRadius', () => {
    const svg = svgOf([createRectangleItem({ id: 'b1', blurRadius: 6 })]);
    // As far as the canvas blurs: a standard deviation of 1.355 times the radius.
    expect(svg).toMatch(/<feGaussianBlur[^>]*stdDeviation="8.13"/);
    const id = svg.match(/filter="url\(#(fx-\d+)\)"/)?.[1];
    expect(svg).toContain(`<filter id="${id}"`);
  });
});

describe('documentToSvg — filter region of shapes, lines, images and generators', () => {
  const SHADOW = { color: '#000000', blur: 0, offsetX: 0, offsetY: 0, opacity: 1 };

  /** The region of the one filter in `svg`, in the coordinates of the item's group. */
  function filterRegion(svg: string) {
    const tag = svg.match(/<filter [^>]*>/)?.[0] ?? '';
    const attr = (name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1]);
    expect(tag).toContain('filterUnits="userSpaceOnUse"');
    const [x, y, width, height] = [attr('x'), attr('y'), attr('width'), attr('height')];
    const round = (value: number) => Math.round(value * 1000) / 1000;
    return { left: x, top: y, right: round(x + width), bottom: round(y + height) };
  }

  it('reaches down to a shadow that falls further than half the item', () => {
    const svg = svgOf([
      createRectangleItem({ width: 200, height: 20, strokeWidth: 0, shadow: { ...SHADOW, offsetY: 40 } }),
    ]);
    expect(filterRegion(svg)).toEqual({ left: 0, top: 0, right: 200, bottom: 60 });
  });

  it('holds the box, half the stroke, and the shadow with its blur', () => {
    const svg = svgOf([
      createRectangleItem({
        width: 200,
        height: 10,
        stroke: '#ff0000',
        strokeWidth: 30,
        // A blur of 8 is a standard deviation of 8.74, which shows 26.22 px out:
        // further than the shadow is moved to the right, so it shows on the left too.
        shadow: { ...SHADOW, blur: 8, offsetX: 25, offsetY: -40 },
      }),
    ]);
    expect(filterRegion(svg)).toEqual({
      left: -15 - 1.22,
      top: -15 - 40 - 26.22,
      right: 200 + 15 + 25 + 26.22,
      bottom: 10 + 15,
    });
  });

  it('leaves the stroke out of the region when it is not drawn', () => {
    const svg = svgOf([
      createRectangleItem({
        width: 200,
        height: 10,
        stroke: 'transparent',
        strokeWidth: 30,
        shadow: { ...SHADOW, offsetX: 5 },
      }),
    ]);
    expect(filterRegion(svg)).toEqual({ left: 0, top: 0, right: 205, bottom: 10 });
  });

  it('holds the blur on every side', () => {
    // A blur radius of 6 is a standard deviation of 8.13, which shows 24.39 px out.
    const svg = svgOf([createRectangleItem({ width: 200, height: 8, strokeWidth: 0, blurRadius: 6 })]);
    expect(filterRegion(svg)).toEqual({ left: -24.39, top: -24.39, right: 224.39, bottom: 32.39 });
  });

  it('gives a horizontal line a region as tall as its stroke', () => {
    const svg = svgOf([
      createLineItem({
        vertices: [{ x: 10, y: 50 }, { x: 210, y: 50 }],
        strokeWidth: 16,
        shadow: { ...SHADOW, offsetX: 20, offsetY: 30 },
      }),
    ]);
    // The line's box is the least a box can be, 1 px tall: nearly all of the
    // region's height comes from the stroke.
    expect(filterRegion(svg)).toEqual({ left: -8, top: -8, right: 200 + 8 + 20, bottom: 1 + 8 + 30 });
  });

  it('holds half the stroke of an ellipse and of a freeform polygon', () => {
    const shadow = { ...SHADOW, offsetX: -30 };
    const ellipse = svgOf([
      createEllipseItem({ width: 200, height: 16, stroke: '#ff0000', strokeWidth: 24, shadow }),
    ]);
    expect(filterRegion(ellipse)).toEqual({ left: -42, top: -12, right: 212, bottom: 28 });

    const polygon = svgOf([
      createPolygonItem({
        vertices: [{ x: 50, y: 60 }, { x: 250, y: 60 }, { x: 250, y: 80 }],
        stroke: '#ff0000',
        strokeWidth: 24,
        shadow,
      }),
    ]);
    expect(filterRegion(polygon)).toEqual({ left: -42, top: -12, right: 212, bottom: 32 });
  });

  it('holds the mitred corners of an n-gon, up to the miter limit', () => {
    const svg = svgOf([
      createNgonItem({
        width: 120,
        height: 100,
        sides: 3,
        stroke: '#ff0000',
        strokeWidth: 20,
        shadow: { ...SHADOW, offsetX: 80 },
      }),
    ]);
    // Like the canvas, the SVG mitres a corner out to 10 half stroke widths, then bevels it.
    expect(svg).toContain('stroke-miterlimit="10"');
    expect(filterRegion(svg)).toEqual({ left: -100, top: -100, right: 120 + 100 + 80, bottom: 200 });
  });

  it('measures the region of an image and of a generator from their box', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAAA',
      mimeType: 'image/png',
      width: 200,
      height: 24,
      originalWidth: 200,
      originalHeight: 24,
    });
    expect(filterRegion(svgOf([{ ...image, shadow: { ...SHADOW, offsetY: 50 } }]))).toEqual({
      left: 0,
      top: 0,
      right: 200,
      bottom: 74,
    });

    const generator = createGeneratorItem('scanlines', 800, 600);
    // A blur radius of 4 shows 16.26 px out.
    expect(filterRegion(svgOf([{ ...generator, blurRadius: 4 }]))).toEqual({
      left: -16.26,
      top: -16.26,
      right: 816.26,
      bottom: 616.26,
    });
  });
});

describe('documentToSvg — opacity and colour alpha', () => {
  it('puts effective opacity on the group and omits it at full opacity', () => {
    expect(svgOf([createRectangleItem({ opacity: 0.4 })])).toContain('opacity="0.4"');
    expect(svgOf([createRectangleItem({ opacity: 1 })])).not.toMatch(/<g[^>]*opacity=/);
  });

  it('splits 8-digit hex into fill + fill-opacity', () => {
    const svg = svgOf([createRectangleItem({ fill: '#ff000080', strokeWidth: 0 })]);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('fill-opacity="0.502"');
  });
});

describe('documentToSvg — transforms, groups, order', () => {
  it('adds rotate() to the transform for a rotated item', () => {
    const svg = svgOf([createRectangleItem({ x: 10, y: 20, rotation: 30 })]);
    expect(svg).toContain('transform="translate(10 20) rotate(30)"');
  });

  it('composes the opacity of a group of one leaf down onto the leaf', () => {
    const rect = createRectangleItem({ opacity: 0.5 });
    const group = createGroupNode([rect]);
    group.opacity = 0.5;
    expect(svgOf([group])).toContain('opacity="0.25"');
  });

  it('fades a group of several leaves as one picture: one <g opacity> around them, nested as the groups are', () => {
    const inner = createGroupNode([
      createRectangleItem({ fill: '#000001' }),
      createRectangleItem({ fill: '#000002', opacity: 0.5 }),
    ]);
    inner.opacity = 0.8;
    const outer = createGroupNode([inner, createRectangleItem({ fill: '#000003' })]);
    outer.opacity = 0.5;
    const svg = svgOf([outer, createRectangleItem({ fill: '#000004' })]);
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    /** The opacities on the way from the root down to the shape filled with `fill`, outermost first. */
    const opacitiesAbove = (fill: string) => {
      const opacities: string[] = [];
      for (let node = parsed.querySelector(`[fill="${fill}"]`)?.parentElement; node; node = node.parentElement) {
        const opacity = node.getAttribute('opacity');
        if (opacity) opacities.unshift(opacity);
      }
      return opacities.join(' ');
    };
    expect(['#000001', '#000002', '#000003', '#000004'].map(opacitiesAbove)).toEqual([
      '0.5 0.8',
      '0.5 0.8 0.5',
      '0.5',
      '',
    ]);
    expect(parsed.querySelectorAll('svg > g[opacity]')).toHaveLength(1);
  });

  it('skips hidden items', () => {
    const svg = svgOf([
      createRectangleItem({ fill: '#abcdef' }),
      createRectangleItem({ fill: '#123456', hidden: true }),
    ]);
    expect(svg).toContain('#abcdef');
    expect(svg).not.toContain('#123456');
  });

  it('skips every descendant of a hidden group', () => {
    const group = createGroupNode([createRectangleItem({ fill: '#654321' })]);
    group.hidden = true;
    expect(svgOf([group])).not.toContain('#654321');
  });

  it('preserves back-to-front document order', () => {
    const svg = svgOf([
      createRectangleItem({ fill: '#aa0000' }),
      createRectangleItem({ fill: '#00bb00' }),
    ]);
    expect(svg.indexOf('#aa0000')).toBeLessThan(svg.indexOf('#00bb00'));
  });
});

describe('documentToSvg — text outlines (font available)', () => {
  it('emits <path> glyphs and no <text> element', () => {
    const svg = svgOf([createTextItem({ text: 'AB' })]);
    expect(svg).toContain('<path d="');
    expect(svg).not.toContain('<text');
    expect(glyphPositions(svg)).toHaveLength(2);
  });

  it('advances consecutive glyphs by the measured width', () => {
    const positions = glyphPositions(svgOf([createTextItem({ text: 'AB' })]));
    expect(positions.map((p) => p.penX)).toEqual([0, 10]);
  });

  it('places the first baseline where the measurer puts it below the line top', () => {
    const positions = glyphPositions(svgOf([createTextItem({ text: 'A' })]));
    expect(positions[0].baselineY).toBeCloseTo(8); // fake firstBaseline
  });

  it('adds letterSpacing to the glyph advance', () => {
    const positions = glyphPositions(svgOf([createTextItem({ text: 'AB', letterSpacing: 5 })]));
    expect(positions.map((p) => p.penX)).toEqual([0, 15]);
  });

  // Pixi adds letter spacing once per grapheme. An emoji with a skin tone is
  // two code points (four UTF-16 units, 40px to the fake measurer) but one
  // grapheme, so it gets one spacing and its parts no spacing between them.
  it('adds letterSpacing once per grapheme, an emoji with a skin tone being one', () => {
    const thumbsUpMediumSkin = String.fromCodePoint(0x1f44d, 0x1f3fd);
    const positions = glyphPositions(
      svgOf([
        createTextItem({
          text: `A${thumbsUpMediumSkin}B`,
          letterSpacing: 5,
          align: 'left',
          width: 320,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        }),
      ]),
    );
    // A at 0; the thumb 10px and one spacing on; its skin tone 20px further,
    // with no spacing of its own; B after the whole emoji and a second spacing.
    expect(positions.map((p) => p.penX)).toEqual([0, 15, 35, 60]);
  });

  it('centres a letter-spaced line on its width counted in graphemes, a family of joined emoji being one', () => {
    const family = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const positions = glyphPositions(
      svgOf([
        createTextItem({
          text: `${family}AB`,
          letterSpacing: 5,
          align: 'center',
          width: 320,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        }),
      ]),
    );
    // 100px of text (ten UTF-16 units) and two spacings between three
    // graphemes: 110px, centred in 320px, so it starts at 105.
    expect(positions[0].penX).toBe(105);
    // B, the last glyph, starts 10px before the line's end.
    expect(positions.at(-1)?.penX).toBe(105 + 110 - 10);
  });

  it('wraps to a new line at the content width', () => {
    const positions = glyphPositions(
      svgOf([
        createTextItem({
          text: 'AAAA BBBB',
          width: 60,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        }),
      ]),
    );
    const baselines = positions.map((p) => p.baselineY);
    expect(Math.min(...baselines)).toBeCloseTo(8);
    expect(Math.max(...baselines)).toBeCloseTo(8 + 42 * 1.1); // second line one lineHeight down
  });

  it('puts every line on the first at a line height of 0, and stacks them upwards below 0', () => {
    const baselinesAt = (lineHeight: number) =>
      glyphPositions(
        svgOf([
          createTextItem({
            text: 'AAAA BBBB',
            width: 60,
            lineHeight,
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          }),
        ]),
      ).map((p) => p.baselineY);

    const flat = baselinesAt(0);
    expect(flat).toHaveLength(8);
    expect(Math.max(...flat)).toBeCloseTo(Math.min(...flat));

    const upward = baselinesAt(-1);
    // The first line's glyphs come first; the second line is one line height up.
    expect(upward[4] - upward[0]).toBeCloseTo(-42);
  });

  it('shifts the line origin for centre and right alignment', () => {
    const left = glyphPositions(svgOf([createTextItem({ text: 'AB', align: 'left' })]))[0].penX;
    const centre = glyphPositions(svgOf([createTextItem({ text: 'AB', align: 'center' })]))[0].penX;
    const right = glyphPositions(svgOf([createTextItem({ text: 'AB', align: 'right' })]))[0].penX;
    expect(left).toBe(0);
    expect(centre).toBeCloseTo((320 - 20) / 2); // contentWidth 320, line width 20
    expect(right).toBeCloseTo(320 - 20);
  });
});

describe('documentToSvg — text kerning', () => {
  // A font that kerns the pair "AV" 3px tighter. Every character advances 10px
  // on its own, as in the default fake; a text that contains "AV" measures 3px
  // narrower per occurrence, which is how canvas `measureText` reports kerning.
  const kernedMeasurer: TextMeasure = {
    ...fakeMeasurer,
    measureWidth: (_item, text) => text.length * 10 - 3 * (text.split('AV').length - 1),
    firstBaseline: () => 8,
  };

  function kernedPositions(overrides: Partial<TextCanvasItem>) {
    const { svg } = documentToSvg(
      docWith({ nodes: [createTextItem(overrides)] }),
      makeSvgDeps({ measurer: kernedMeasurer }),
    );
    return glyphPositions(svg);
  }

  it('measures the kerned pair narrower than its two characters added up', () => {
    const item = createTextItem({});
    expect(kernedMeasurer.measureWidth(item, 'AV')).toBe(17);
    expect(kernedMeasurer.measureWidth(item, 'A') + kernedMeasurer.measureWidth(item, 'V')).toBe(20);
  });

  it('pulls the second glyph of a kerned pair in by the kerning, and every glyph after it', () => {
    const positions = kernedPositions({ text: 'BAVB' });
    // B and A are unkerned. V sits 3px closer to A, and the last B follows V at
    // V's own advance, so it stays 3px closer too.
    expect(positions.map((p) => p.penX)).toEqual([0, 10, 17, 27]);
  });

  it('adds up the kerning of every pair along the line', () => {
    const positions = kernedPositions({ text: 'AVAV AV' });
    // The space has no outline, so it leaves a gap but no glyph.
    expect(positions.map((p) => p.penX)).toEqual([0, 7, 17, 24, 44, 51]);
  });

  it.each([
    { letterSpacing: 5, expected: [0, 15, 27, 42] },
    { letterSpacing: -2, expected: [0, 8, 13, 21] },
  ])('keeps the kerning when letterSpacing is $letterSpacing', ({ letterSpacing, expected }) => {
    const positions = kernedPositions({ text: 'BAVB', letterSpacing });
    expect(positions.map((p) => p.penX)).toEqual(expected);
  });

  it('ends a right-aligned kerned line at the content edge', () => {
    const positions = kernedPositions({ text: 'BAVB', align: 'right' });
    // contentWidth 320, kerned line width 37: the last glyph (10px wide) ends at 320.
    expect(positions.map((p) => p.penX)).toEqual([283, 293, 300, 310]);
  });

  it('centres a kerned line with letter spacing on its kerned width', () => {
    const positions = kernedPositions({ text: 'BAVB', align: 'center', letterSpacing: 5 });
    // Line width 37 + 3 gaps of 5 = 52, so the line starts at (320 - 52) / 2.
    expect(positions.map((p) => p.penX)).toEqual([134, 149, 161, 176]);
  });

  it('kerns each line on its own', () => {
    const positions = kernedPositions({ text: 'AV\nBAV' });
    expect(positions.map((p) => p.penX)).toEqual([0, 7, 0, 10, 17]);
    expect(positions[2].baselineY - positions[0].baselineY).toBeCloseTo(42 * 1.1);
  });

  it('kerns every line of a wrapped paragraph', () => {
    const positions = kernedPositions({
      text: 'AVAV BAV',
      width: 60,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    // "AVAV " (44px) and "BAV" (27px) do not fit in 60px together.
    expect(positions.map((p) => p.penX)).toEqual([0, 7, 17, 24, 0, 10, 17]);
    expect(positions[4].baselineY - positions[0].baselineY).toBeCloseTo(42 * 1.1);
  });
});

describe('documentToSvg — text line alignment', () => {
  // Where the canvas (Pixi) puts a right-aligned or centred line: it takes the
  // spaces off the end of the line, measures what is left, and aligns that inside
  // the box. In the fake font every character advances 10px, spaces included, and
  // every glyph is 10px wide, so a line that ends at the box edge has its last
  // glyph 10px before it.
  const noPadding = { top: 0, right: 0, bottom: 0, left: 0 };

  /** Pen X of every glyph, one array per line from the top. */
  function pensByLine(overrides: Partial<TextCanvasItem>, measurer?: TextMeasure): number[][] {
    const { svg } = documentToSvg(
      docWith({ nodes: [createTextItem(overrides)] }),
      makeSvgDeps(measurer ? { measurer } : {}),
    );
    const lines = new Map<number, number[]>();
    for (const { penX, baselineY } of glyphPositions(svg)) {
      lines.set(baselineY, [...(lines.get(baselineY) ?? []), penX]);
    }
    return [...lines.entries()].sort(([a], [b]) => a - b).map(([, pens]) => pens);
  }

  describe('a wrapped paragraph', () => {
    // "AAAA BBBB" wraps after the space: the first line is "AAAA " as laid out and
    // "AAAA" as drawn. With letterSpacing 2 a four-letter line is 46px wide.
    const wrapped = [
      { letterSpacing: 0, width: 60 },
      { letterSpacing: 2, width: 70 },
    ];

    it.each([
      { ...wrapped[0], line: [20, 30, 40, 50] },
      { ...wrapped[1], line: [24, 36, 48, 60] },
    ])(
      'ends every right-aligned line on its last letter (letterSpacing $letterSpacing)',
      ({ letterSpacing, width, line }) => {
        const pens = pensByLine({
          text: 'AAAA BBBB',
          align: 'right',
          letterSpacing,
          width,
          padding: noPadding,
        });
        // Both lines have four letters, so both end at the box edge. Measured with
        // its trailing space, the first line would stop a space (and a letter
        // spacing) short of it.
        expect(pens).toEqual([line, line]);
        expect(line[3] + 10).toBe(width);
      },
    );

    it.each([
      { ...wrapped[0], line: [10, 20, 30, 40] },
      { ...wrapped[1], line: [12, 24, 36, 48] },
    ])(
      'centres every centred line on its letters (letterSpacing $letterSpacing)',
      ({ letterSpacing, width, line }) => {
        const pens = pensByLine({
          text: 'AAAA BBBB',
          align: 'center',
          letterSpacing,
          width,
          padding: noPadding,
        });
        expect(pens).toEqual([line, line]);
        expect((line[0] + line[3] + 10) / 2).toBe(width / 2);
      },
    );

    it.each([
      { ...wrapped[0], line: [0, 10, 20, 30] },
      { ...wrapped[1], line: [0, 12, 24, 36] },
    ])(
      'leaves left-aligned lines where they were (letterSpacing $letterSpacing)',
      ({ letterSpacing, width, line }) => {
        const pens = pensByLine({
          text: 'AAAA BBBB',
          align: 'left',
          letterSpacing,
          width,
          padding: noPadding,
        });
        expect(pens).toEqual([line, line]);
      },
    );

    // The canvas keeps "AAAA BBBB" on one line only where the box has room for
    // all of it as drawn: nine characters and eight letter spacings, 106px. The
    // export kept it on one line down to 102px.
    it('wraps a letter-spaced line where the canvas does', () => {
      const lineCount = (width: number) =>
        pensByLine({ text: 'AAAA BBBB', letterSpacing: 2, width, padding: noPadding }).length;
      expect(lineCount(106)).toBe(1);
      expect(lineCount(105)).toBe(2);
    });
  });

  describe('spaces at the ends of a line', () => {
    it('ignores spaces before a line break and at the end of the text', () => {
      // Box 320 wide; "AB" and "CD" are 20px wide.
      expect(pensByLine({ text: 'AB  \nCD   ', align: 'right' })).toEqual([
        [300, 310],
        [300, 310],
      ]);
      expect(pensByLine({ text: 'AB  \nCD   ', align: 'center' })).toEqual([
        [150, 160],
        [150, 160],
      ]);
    });

    // Pixi breaks a line at a carriage return as at a line feed, and at the two
    // together once. The export broke at line feeds only, so it ran "AB" and "CD"
    // into one line after a lone carriage return, and measured the carriage
    // return of a CRLF break as part of the line, which put "AB" 10px short of
    // the box edge here.
    it('breaks lines at carriage returns, and keeps them off the line', () => {
      const CR = String.fromCharCode(13);
      const LF = String.fromCharCode(10);
      const twoLines = [
        [300, 310],
        [300, 310],
      ];
      expect(pensByLine({ text: `AB${CR}CD`, align: 'right' })).toEqual(twoLines);
      expect(pensByLine({ text: `AB${CR}${LF}CD`, align: 'right' })).toEqual(twoLines);
    });

    // A line break at the end of the text leaves a blank line after it, which
    // the canvas places the text by too (through the measured height): the text
    // sits half a line higher when centred and a line higher at the bottom.
    it('places text that ends in a line break as if a blank line followed it', () => {
      const LF = String.fromCharCode(10);
      const CR = String.fromCharCode(13);
      const lineHeight = 42 * 1.1;
      const baseline = (text: string, verticalAlign: 'middle' | 'bottom') =>
        glyphPositions(svgOf([createTextItem({ text, verticalAlign, height: 300 })]))[0].baselineY;
      for (const ending of [LF, CR, `${CR}${LF}`]) {
        expect(baseline(`AB${ending}`, 'middle')).toBeCloseTo(baseline('AB', 'middle') - lineHeight / 2);
        expect(baseline(`AB${ending}`, 'bottom')).toBeCloseTo(baseline('AB', 'bottom') - lineHeight);
      }
    });

    it('keeps the spaces a line starts with as part of the line', () => {
      // "  AB" is 40px wide and its letters are the last two characters.
      expect(pensByLine({ text: '  AB', align: 'right' })).toEqual([[300, 310]]);
      expect(pensByLine({ text: '  AB', align: 'center' })).toEqual([[160, 170]]);
      expect(pensByLine({ text: '  AB  ', align: 'left' })).toEqual([[20, 30]]);
    });

    const named = (spaces: string[]) =>
      spaces.map((space) => ({
        space,
        name: `U+${space.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`,
      }));

    // Every character Pixi breaks lines at (BREAKING_SPACES in pixi.js
    // scene/text/canvas/utils/textTokenization), which are the ones it takes off
    // a line's end.
    it.each(
      named([
        '\t',
        ' ',
        '\u2000',
        '\u2001',
        '\u2002',
        '\u2003',
        '\u2004',
        '\u2005',
        '\u2006',
        '\u2008',
        '\u2009',
        '\u200a',
        '\u205f',
        '\u3000',
      ]),
    )('ignores a trailing $name', ({ space }) => {
      expect(pensByLine({ text: `AB${space}`, align: 'right' })).toEqual([[300, 310]]);
    });

    // No-break spaces are not line-break characters to Pixi. It leaves them on
    // the line, where they take up room like any other character.
    it.each(named(['\u00a0', '\u2007', '\u202f']))('keeps a trailing no-break $name', ({ space }) => {
      const [pens] = pensByLine({ text: `AB${space}`, align: 'right' });
      expect(pens.slice(0, 2)).toEqual([290, 300]);
    });
  });

  describe('a line wider than its box', () => {
    // "ABCDEFGH" (80px) cannot wrap and overflows the 50px box. Pixi then aligns
    // every line inside the widest line instead of the box: the long line starts
    // at the box's left edge and the short ones follow its right end.
    const overflowing = { text: 'AB ABCDEFGH CD', width: 50, padding: noPadding };
    const longLine = [0, 10, 20, 30, 40, 50, 60, 70];

    it('aligns right-aligned lines to the end of the widest line', () => {
      expect(pensByLine({ ...overflowing, align: 'right' })).toEqual([[60, 70], longLine, [60, 70]]);
    });

    it('centres centred lines on the widest line', () => {
      expect(pensByLine({ ...overflowing, align: 'center' })).toEqual([[30, 40], longLine, [30, 40]]);
    });

    it('leaves left-aligned lines at the left edge', () => {
      expect(pensByLine({ ...overflowing, align: 'left' })).toEqual([[0, 10], longLine, [0, 10]]);
    });
  });

  describe('glyphs that reach past their advance', () => {
    // An italic-like font: a line that ends in "f" has ink 4px wider than its
    // advance, because the f leans out over the next character's space. Any other
    // line's ink is 2px narrower than its advance (ordinary side bearings). Pixi
    // aligns a line by whichever of the two widths is larger.
    const leaningMeasurer: TextMeasure = {
      ...fakeMeasurer,
      measureWidth: (_item, text) => text.length * 10,
      measureInkWidth: (_item, text) => text.length * 10 + (text.endsWith('f') ? 4 : -2),
      firstBaseline: () => 8,
    };

    it('aligns a line by its ink width where that is wider than its advance', () => {
      // Advance 30, ink 34, box 320.
      expect(pensByLine({ text: 'ABf', align: 'right' }, leaningMeasurer)).toEqual([[286, 296, 306]]);
      expect(pensByLine({ text: 'ABf', align: 'center' }, leaningMeasurer)).toEqual([[143, 153, 163]]);
      expect(pensByLine({ text: 'ABf', align: 'left' }, leaningMeasurer)).toEqual([[0, 10, 20]]);
    });

    it('aligns a tagged line by its ink width as well, where the same text sits without tags', () => {
      // The first path only: "AB", before the tag.
      expect(pensByLine({ text: 'AB<color=#f00>f</color>', align: 'right' }, leaningMeasurer)).toEqual([[286, 296]]);
      expect(pensByLine({ text: 'ABf', align: 'center', underline: true }, leaningMeasurer)).toEqual([[143, 153, 163]]);
    });

    it('aligns a line by its advance where the ink is narrower', () => {
      expect(pensByLine({ text: 'AB', align: 'right' }, leaningMeasurer)).toEqual([[300, 310]]);
      expect(pensByLine({ text: 'AB', align: 'center' }, leaningMeasurer)).toEqual([[150, 160]]);
    });

    it('adds letter spacing to the ink width', () => {
      // Ink 34 plus two gaps of 5.
      expect(pensByLine({ text: 'ABf', align: 'right', letterSpacing: 5 }, leaningMeasurer)).toEqual([
        [276, 291, 306],
      ]);
    });

    // Pixi wraps by the same width: "ABf ABf" advances 70px, but each "ABf" has
    // 34px of ink, so the line is 78px wide to Pixi.
    it('wraps a line by the ink of its words where that is wider than their advance', () => {
      const lineCount = (width: number) =>
        pensByLine({ text: 'ABf ABf', width, padding: noPadding }, leaningMeasurer).length;
      expect(lineCount(78)).toBe(1);
      expect(lineCount(77)).toBe(2);
    });

    it('measures the ink of the line without its trailing spaces', () => {
      expect(pensByLine({ text: 'ABf  ', align: 'right' }, leaningMeasurer)).toEqual([[286, 296, 306]]);
    });

    it('counts ink width when it looks for the widest line', () => {
      // "ABf" has an advance of 30, exactly the box, and ink of 34: the lines are
      // aligned inside 34px, so "AB" (20px) starts at 14.
      const pens = pensByLine(
        { text: 'ABf\nAB', align: 'right', width: 30, padding: noPadding },
        leaningMeasurer,
      );
      expect(pens).toEqual([
        [0, 10, 20],
        [14, 24],
      ]);
    });
  });
});

describe('documentToSvg — text fallback (no outline)', () => {
  it('omits the text and records an unvectorizable-text warning with the reason', () => {
    const { svg, warnings } = documentToSvg(
      docWith({ nodes: [createTextItem({ id: 'sys', fontFamily: 'Arial', name: 'Headline' })] }),
      makeSvgDeps({ fontOutlines: nullOutlineProvider }),
    );
    expect(svg).not.toContain('<path');
    expect(svg).not.toContain('<text');
    expect(warnings).toEqual([
      {
        kind: 'unvectorizable-text',
        itemId: 'sys',
        itemName: 'Headline',
        fontFamily: 'Arial',
        reason: 'system-font',
      },
    ]);
  });

  it('falls back per item — outlineable text still renders alongside a system font', () => {
    const mixedProvider: FontOutlineProvider = {
      getOutlineFont: (item) =>
        item.fontFamily === 'Arial'
          ? { ok: false, reason: 'system-font' }
          : { ok: true, font: fakeOutlineFont },
    };
    const { svg, warnings } = documentToSvg(
      docWith({
        nodes: [
          createTextItem({ id: 'ok', text: 'A', fontFamily: 'Audiowide' }),
          createTextItem({ id: 'sys', text: 'B', fontFamily: 'Arial' }),
        ],
      }),
      makeSvgDeps({ fontOutlines: mixedProvider }),
    );
    expect(svg).toContain('<path');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].itemId).toBe('sys');
  });
});

describe('documentToSvg — generator', () => {
  it('embeds the rasterized bitmap as a full-frame <image>', () => {
    const svg = svgOf([createGeneratorItem('scanlines', 800, 600)]);
    expect(svg).toContain('href="data:image/png;base64,STUB"');
    expect(svg).toMatch(/<image[^>]*width="800"[^>]*height="600"/);
  });

  it('exports a generator opened from a file with a scale at its full frame, as the canvas draws it', () => {
    const rasterizer = { rasterizeGenerator: vi.fn(() => 'data:image/png;base64,STUB') };
    const generator = { ...createGeneratorItem('scanlines', 800, 600), scaleX: 2, scaleY: 0.5 };
    // As every document reaches the exporter: through the normalizer, which
    // drops a generator's scale.
    const doc = normalizeProjectDocument(
      docWith({ canvas: { width: 800, height: 600 }, nodes: [generator] }),
    );
    const { svg } = documentToSvg(doc, makeSvgDeps({ rasterizer }));

    expect(rasterizer.rasterizeGenerator).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'generator' }),
      800,
      600,
    );
    expect(svg).toMatch(/<image[^>]*width="800"[^>]*height="600"/);
  });

  it('exports a generator saved on a smaller canvas at the size of this one, as the canvas draws it', () => {
    const rasterizer = { rasterizeGenerator: vi.fn(() => 'data:image/png;base64,STUB') };
    // A favorite made on a 1024 x 512 canvas, in a 2048 x 1024 document.
    const generator = createGeneratorItem('scanlines', 1024, 512);
    const doc = normalizeProjectDocument(
      docWith({ canvas: { width: 2048, height: 1024 }, nodes: [generator] }),
    );
    const { svg } = documentToSvg(doc, makeSvgDeps({ rasterizer }));

    expect(rasterizer.rasterizeGenerator).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'generator' }),
      2048,
      1024,
    );
    expect(svg).toMatch(/<image[^>]*width="2048"[^>]*height="1024"/);
  });

  it('leaves out a generator whose picture could not be drawn, and says so (B87)', () => {
    const rasterizer = { rasterizeGenerator: vi.fn(() => '') };
    const generator = { ...createGeneratorItem('vignette', 800, 600), name: 'Glow' };

    const { svg, warnings } = documentToSvg(docWith({ nodes: [generator] }), makeSvgDeps({ rasterizer }));

    expect(svg).not.toContain('<image');
    expect(warnings).toEqual([{ kind: 'unrasterizable-generator', itemId: generator.id, itemName: 'Glow' }]);
  });

  it('calls the rasterizer once per generator and not for other kinds', () => {
    const rasterizer = { rasterizeGenerator: vi.fn(() => 'data:image/png;base64,STUB') };

    documentToSvg(
      docWith({ nodes: [createGeneratorItem('bands', 800, 600), createGeneratorItem('noise', 800, 600)] }),
      makeSvgDeps({ rasterizer }),
    );
    expect(rasterizer.rasterizeGenerator).toHaveBeenCalledTimes(2);

    rasterizer.rasterizeGenerator.mockClear();
    documentToSvg(
      docWith({ nodes: [createRectangleItem({}), createTextItem({ text: 'A' })] }),
      makeSvgDeps({ rasterizer }),
    );
    expect(rasterizer.rasterizeGenerator).not.toHaveBeenCalled();
  });

  // The canvas draws a generator over the whole canvas from the origin,
  // unrotated. A file, a favourite or an older Duplicate can give one a
  // position or a turn; the normalizer pins it back.
  it('draws the bitmap from the origin, unrotated, like the canvas, whatever x, y and rotation a file says', () => {
    const generator = { ...createGeneratorItem('scanlines', 800, 600), x: 37, y: -20, rotation: 15 };
    // As every document reaches the exporter: through the normalizer.
    const doc = normalizeProjectDocument(docWith({ canvas: { width: 800, height: 600 }, nodes: [generator] }));
    const group = documentToSvg(doc, makeSvgDeps()).svg.match(/<g transform="([^"]*)"[^>]*><image/);

    expect(group?.[1]).toBe('translate(0 0)');
  });
});

describe('documentToSvg — definition ids', () => {
  // An item id is any string, and two items can share one (a pasted file, a
  // hand-edited one): none of it may reach an attribute.
  const HOSTILE_ID = `a" onload="alert(1)" x='<&#)> b`;
  const SHADOW = { color: '#000000', blur: 4, offsetX: 2, offsetY: 2, opacity: 0.5 };
  const GRADIENT = { gradientEnabled: true, gradientAngle: 90, fill: '#ff000080', secondaryFill: '#0000ff' };
  const OUTLINE = { stroke: '#00ff00ff', strokeWidth: 4 };

  function hostileDocument(): ProjectDocument {
    return docWith({
      nodes: [
        createRectangleItem({ id: HOSTILE_ID, ...GRADIENT, shadow: SHADOW, blurRadius: 2 }),
        createRectangleItem({ id: HOSTILE_ID, ...GRADIENT, shadow: SHADOW }),
        {
          ...createImageItem({
            src: 'data:image/png;base64,IMG',
            mimeType: 'image/png',
            originalWidth: 40,
            originalHeight: 40,
          }),
          id: HOSTILE_ID,
          adjustments: { brightness: 120, contrast: 50, tintColor: '#ff0000', tintStrength: 50, saturation: 100 },
        },
        createTextItem({ id: HOSTILE_ID, text: 'AB', fontWeight: 'bold', ...GRADIENT, ...OUTLINE, shadow: SHADOW }),
        createTextItem({
          id: HOSTILE_ID,
          text: 'a<b>b</b> <gradient start=#f00 end=#00f angle=90>cd</gradient>',
          underline: true,
          ...GRADIENT,
          ...OUTLINE,
          shadow: SHADOW,
        }),
      ],
    });
  }

  function exportHostile() {
    return documentToSvg(
      hostileDocument(),
      makeSvgDeps({
        fontOutlines: {
          getOutlineFont: () => ({ ok: true, font: fakeOutlineFont, synthetic: { bold: true, italic: false } }),
        },
      }),
    ).svg;
  }

  it('numbers them, so an item id full of quotes and brackets reaches no attribute', () => {
    const svg = exportHostile();
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');

    expect(parsed.querySelector('parsererror')).toBeNull();
    expect(svg).not.toContain('onload');
    expect(svg).not.toContain('alert');
    const ids = Array.from(parsed.querySelectorAll('[id]'), (element) => element.id);
    // Gradients, filters, image adjustments, faked-bold and outline masks.
    expect(new Set(ids.map((id) => id.replace(/-\d+.*$/, '')))).toEqual(
      new Set(['grad', 'fx', 'adj', 'bold', 'outline']),
    );
    for (const id of ids) expect(id).toMatch(/^[a-z]+-\d+(-[a-z]+)?$/);
  });

  it('keeps them unique when items share an id, and every reference finds its definition', () => {
    const svg = exportHostile();
    const ids = [...svg.matchAll(/ id="([^"]*)"/g)].map((match) => match[1]);

    expect(new Set(ids).size).toBe(ids.length);
    const references = [...svg.matchAll(/url\(#([^)]*)\)/g)].map((match) => match[1]);
    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) expect(ids).toContain(reference);
  });

  it('starts again from 1 in every export', () => {
    expect(exportHostile()).toBe(exportHostile());
  });
});
