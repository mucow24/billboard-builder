import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { getRenderBox } from '../geometry/renderBox';
import { fakeMeasurer, fakeOutlineProvider } from '../../test/svgExportFakes';
import { createCanvasTextMeasurer } from './canvasTextMeasurer';
import { graphemePenOffsets } from './graphemes';
import { layoutText } from './layoutText';
import { outlineShapes } from './outlineText';
import { textLinePen, textRunFrame } from './textRasterGeometry';
import { FONT_METRICS_TEXT, textRasterColor, textRasterInput } from './textRasterInput';
import type { TextRasterContent, TextRasterOutline } from './textRasterTypes';
import type { TextMeasure, TextOutlineShape } from './types';

const BROWSER: TextRasterOutline = { kind: 'browser' };

/** The content of `item`, laid out in its own box with `measure`. */
function contentOf(item: TextCanvasItem, measure: TextMeasure = fakeMeasurer, outline = BROWSER): TextRasterContent {
  return textRasterInput(item, layoutText(item, getRenderBox(item), measure), measure, outline);
}

const box = { x: 0, y: 0, width: 400, height: 200 };

/**
 * Recorded from step 0.11's prototype (`docs/spikes/0.11-text-spike/ourTextCellRaster.ts`,
 * `layOutPiece`) run on the texts the stage built for each item before step
 * A7, in the unit tests' canvas (`fakeCanvasContext`), on 2026-12-04. Per
 * text (a run here): where its texture
 * starts in texels of the item, its padding in px, and the pen of each line in
 * px of the texture. The rasteriser must reproduce the textures and the pens
 * across to the last bit. Down, the pens have moved since by the remainder of
 * the texture's whole-texel baseline shift (decision 10), onto the layout's
 * baselines.
 */
const PROTOTYPE: Array<{
  name: string;
  item: Partial<TextCanvasItem>;
  resolution: number;
  pieces: Array<{ role: 'fill' | 'stroke'; left: number; top: number; padding: number; pens: [number, number][] }>;
}> = [
  { name: 'plain left 48 at 1', item: { ...box, text: 'Hello world', fontSize: 48 }, resolution: 1, pieces: [{ role: 'fill', left: 0, top: 5, padding: 0, pens: [[0, 38.4]] }] },
  {
    name: 'centred wrap 24 at 1.875',
    item: { ...box, text: 'The quick brown fox jumps over the lazy dog', fontSize: 24, align: 'center' },
    resolution: 1.875,
    pieces: [{ role: 'fill', left: 0, top: 5, padding: 0, pens: [[20, 19.2], [77.60000000000001, 45.60000000000001]] }],
  },
  {
    name: 'right, spaced 3, at 2.5',
    item: { ...box, text: 'Spaced out\nlines', fontSize: 30, align: 'right', letterSpacing: 3 },
    resolution: 2.5,
    pieces: [{ role: 'fill', left: 0, top: 8, padding: 0, pens: [[193, 24], [298, 57]] }],
  },
  {
    name: 'outline 6 at 1.25',
    item: { ...box, text: 'Outline', fontSize: 48, stroke: '#ff0000', strokeWidth: 6 },
    resolution: 1.25,
    pieces: [
      { role: 'stroke', left: -16, top: -10, padding: 9.8, pens: [[12.8, 51.2]] },
      { role: 'fill', left: 0, top: 6, padding: 0, pens: [[0, 38.4]] },
    ],
  },
  {
    name: 'shadow at 3',
    item: { ...box, text: 'Shadow', fontSize: 24, shadow: { color: '#000000', opacity: 0.5, blur: 4, offsetX: 3, offsetY: 5 } },
    resolution: 3,
    pieces: [{ role: 'fill', left: -32, top: -24.999999999999996, padding: 10.666666666666666, pens: [[10.666666666666666, 29.866666666666667]] }],
  },
  {
    name: 'line height 0.6, padding, 100 at 1.5',
    item: { ...box, width: 900, height: 400, text: 'Big\ntext', fontSize: 100, lineHeight: 0.6, padding: { top: 10, right: 20, bottom: 10, left: 30 } },
    resolution: 1.5,
    pieces: [{ role: 'fill', left: 45, top: 8, padding: 0, pens: [[0, 70], [0, 130]] }],
  },
  {
    name: 'spaced -2 centred at 6',
    item: { ...box, text: 'Tight letters wrap here', fontSize: 24, letterSpacing: -2, align: 'center' },
    resolution: 6,
    pieces: [{ role: 'fill', left: 0, top: 14, padding: 0, pens: [[56.400000000000006, 19.2]] }],
  },
  {
    name: 'line height 0 at 1.25',
    item: { ...box, text: 'Zero\nheight', fontSize: 24, lineHeight: 0 },
    resolution: 1.25,
    pieces: [{ role: 'fill', left: 0, top: -10, padding: 0, pens: [[0, 16.799999999999997], [0, 16.799999999999997]] }],
  },
  {
    name: 'tagged bold at 1.875',
    item: { ...box, text: 'a <b>bold</b> word', fontSize: 48 },
    resolution: 1.875,
    pieces: [
      { role: 'fill', left: 0, top: 9, padding: 0, pens: [[0, 38.4]] },
      { role: 'fill', left: 108, top: 9, padding: 0, pens: [[0, 38.4]] },
      { role: 'fill', left: 324, top: 9, padding: 0, pens: [[0, 38.4]] },
    ],
  },
];

describe('textRasterInput', () => {
  describe("places every run's texture and pens as step 0.11's prototype does, less the baseline remainder", () => {
    for (const { name, item: overrides, resolution, pieces } of PROTOTYPE) {
      it(name, () => {
        const item = createTextItem(overrides);
        const content = contentOf(item, createCanvasTextMeasurer());
        const strokeWidth = content.stroke?.width ?? null;
        const ours = [
          ...(strokeWidth === null ? [] : content.runs.map((run) => ({ run, frame: textRunFrame(run, resolution, strokeWidth), role: 'stroke' }))),
          ...content.runs.map((run) => ({ run, frame: textRunFrame(run, resolution, null), role: 'fill' })),
        ];
        const placed = ours.map(({ run, frame, role }) => ({
          role,
          left: frame.x * resolution,
          top: frame.y * resolution,
          padding: frame.padding,
          pens: run.lines.map((line) => {
            const pen = textLinePen(run, line, frame);
            return [pen.x, pen.y];
          }),
        }));
        expect(placed.map((piece) => ({ ...piece, pens: piece.pens.map(([x]) => x) }))).toEqual(
          pieces.map((piece) => ({ ...piece, pens: piece.pens.map(([x]) => x) })),
        );
        placed.forEach((piece, index) => {
          const { run, frame } = ours[index];
          const remainder = frame.shift - run.baselineShift;
          piece.pens.forEach(([, y], line) => expect(y).toBeCloseTo(pieces[index].pens[line][1] - remainder, 9));
        });
      });
    }
  });

  it("steps a letter-spaced line one grapheme at a time, from the rest of the line's width", () => {
    const kerned: TextMeasure = {
      ...fakeMeasurer,
      // "AV" kerns 3 px tighter.
      measureWidth: (_item, text) => text.length * 10 - 3 * (text.split('AV').length - 1),
    };
    const [run] = contentOf(createTextItem({ ...box, text: 'AVA', letterSpacing: 2 }), kerned).runs;
    // Whole line 27; "VA" 20, "A" 10, "" 0.
    expect(run.lines[0].draws).toEqual([
      { text: 'A', advance: 27 - 20 + 2 },
      { text: 'V', advance: 20 - 10 + 2 },
      { text: 'A', advance: 10 - 0 + 2 },
    ]);
  });

  it("starts every grapheme where the SVG export starts the glyph of its first code point", () => {
    const item = createTextItem({ ...box, text: `ab${String.fromCodePoint(0x301)}c de`, letterSpacing: 3, stroke: '#000000', strokeWidth: 2, align: 'center' });
    const layout = layoutText(item, getRenderBox(item), fakeMeasurer);
    const [run] = textRasterInput(item, layout, fakeMeasurer, BROWSER).runs;
    // The fake outline font writes each glyph as `M<penX> <baseline>...`.
    const shapes = outlineShapes(item, layout, fakeOutlineProvider, fakeMeasurer) ?? [];
    const svgPens = [...shapes[0].unsmearedD.matchAll(/M(-?[\d.]+) /g)].map((match) => Number(match[1]));
    const line = run.lines[0];
    let pen = run.left + line.offset;
    const canvasPens: number[] = [];
    for (const draw of line.draws) {
      if (draw.text.trim()) canvasPens.push(pen);
      pen += draw.advance;
    }
    // The SVG has a glyph per code point: the combining accent lands on the b.
    expect(canvasPens).toEqual(svgPens.filter((_, index) => index !== 2));
  });

  it('keeps the alpha of gradient stops, for glyphs and decorations alike (decision 14)', () => {
    const item = createTextItem({
      ...box,
      text: 'Gradient',
      underline: true,
      fill: '#ff000080',
      secondaryFill: '#0000ff40',
      gradientEnabled: true,
      gradientAngle: 90,
    });
    const content = contentOf(item);
    expect(content.runs[0].paint).toMatchObject({
      kind: 'linear',
      start: { rgb: '#ff0000', alpha: 128 / 255 },
      end: { rgb: '#0000ff', alpha: 64 / 255 },
    });
    // Opaque stops stay opaque.
    const opaque = contentOf({ ...item, fill: '#ff0000', secondaryFill: '#0000ffff' });
    expect(opaque.runs[0].paint).toMatchObject({ start: { rgb: '#ff0000', alpha: 1 }, end: { rgb: '#0000ff', alpha: 1 } });
    expect(content.decorations[0].paint).toMatchObject({
      kind: 'linear',
      start: { rgb: '#ff0000', alpha: 128 / 255 },
      end: { rgb: '#0000ff', alpha: 64 / 255 },
    });
  });

  it("paints a solid fill with its colour's alpha, and a tagged run's colour and gradient across its line box", () => {
    const item = createTextItem({ ...box, text: 'a <color=#00ff0080>b</color> <gradient start=#ffff00 end=#00ffff angle=0>c</gradient>', fill: '#11223380' });
    const content = contentOf(item);
    expect(content.runs.map((run) => run.paint.kind)).toEqual(['solid', 'solid', 'solid', 'linear']);
    expect(content.runs[0].paint).toEqual({ kind: 'solid', color: { rgb: '#112233', alpha: 128 / 255 } });
    expect(content.runs[1].paint).toEqual({ kind: 'solid', color: { rgb: '#00ff00', alpha: 128 / 255 } });
    // Angle 0 runs from the top of the fragment's line box to its bottom.
    const last = content.runs[3];
    expect(last.paint).toMatchObject({ kind: 'linear', from: { y: last.top }, to: { y: last.top + item.fontSize * item.lineHeight } });
  });

  it('reads colours as data', () => {
    expect(textRasterColor('#AABBCC')).toEqual({ rgb: '#aabbcc', alpha: 1 });
    expect(textRasterColor('#aabbcc80')).toEqual({ rgb: '#aabbcc', alpha: 128 / 255 });
    expect(textRasterColor('red')).toEqual({ rgb: 'red', alpha: 1 });
  });

  it("takes the shadow's colour opaque with one alpha, and has none where the text has none", () => {
    const shadow = { color: '#11223380', opacity: 0.5, blur: 4, offsetX: 3, offsetY: -2 };
    expect(contentOf(createTextItem({ ...box, text: 'S', shadow })).shadow).toEqual({
      color: { rgb: '#112233', alpha: (128 / 255) * 0.5 },
      offsetX: 3,
      offsetY: -2,
      blur: 4,
    });
    expect(contentOf(createTextItem({ ...box, text: 'S', shadow: { ...shadow, opacity: 0 } })).shadow).toBeNull();
    expect(contentOf(createTextItem({ ...box, text: 'S', shadow: { ...shadow, blur: 0, offsetX: 0, offsetY: 0 } })).shadow).toBeNull();
  });

  it('takes the outline opaque with its alpha apart, and where its glyph part comes from', () => {
    const shape: TextOutlineShape = { d: 'M0 0L10 0L10 10Z', unsmearedD: 'M0 0L10 0L10 10Z', bold: null, area: { x: 0, y: 0, width: 400, height: 200 } };
    const outline: TextRasterOutline = { kind: 'contours', shapes: [shape] };
    const item = createTextItem({ ...box, text: 'S', stroke: '#ff000080', strokeWidth: 4 });
    expect(contentOf(item, fakeMeasurer, outline).stroke).toEqual({ width: 4, rgb: '#ff0000', alpha: 128 / 255, outline });
    expect(contentOf({ ...item, strokeWidth: 0 }, fakeMeasurer, outline).stroke).toBeNull();
  });

  it("holds all of the ink: every draw's measured ink, half the browser's outline, decorations, and the ink margin", () => {
    // fakeMeasurer: ink from the pen to the advance, 8 px up and 2 px down; first baseline 8.
    const item = createTextItem({ ...box, text: 'ab', fontSize: 50, lineHeight: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    const content = contentOf(item);
    const [run] = content.runs;
    const baseline = run.top + run.baseline;
    const margin = 3 + 0.02 * 50;
    expect(content.ink).toEqual({ x: -margin, y: baseline - 8 - margin, width: 20 + 2 * margin, height: 10 + 2 * margin });

    const outlined = contentOf({ ...item, stroke: '#000000', strokeWidth: 4 });
    expect(outlined.ink).toEqual({ x: -margin - 2, y: baseline - 8 - margin - 2, width: 24 + 2 * margin, height: 14 + 2 * margin });
  });

  it('measures the baseline shift: the cap-centred first baseline, less the texture baseline from the ink of "|ÉqÅM"', () => {
    const asked: string[] = [];
    const measure: TextMeasure = {
      ...fakeMeasurer,
      measureInk: (item, text) => {
        asked.push(text);
        return text === FONT_METRICS_TEXT ? { left: 0, right: 50, ascent: 40, descent: 12 } : { left: 0, right: 10, ascent: 30, descent: 0 };
      },
    };
    const item = createTextItem({ ...box, text: 'H', fontSize: 50, lineHeight: 1.2 });
    const [run] = contentOf(item, measure).runs;
    // Line 60: cap 30 centred at (60 + 30) / 2 = 45; the texture's at 40 + (60 - 52) / 2 = 44.
    expect(run.baseline).toBe(45);
    expect(run.baselineShift).toBe(1);
    expect(asked).toContain(FONT_METRICS_TEXT);
    expect(asked).toContain('H');
  });

  it("keeps the texture of plain text in the content, and none for tagged text", () => {
    expect(contentOf(createTextItem({ ...box, text: 'ab' })).texture).not.toBeNull();
    expect(contentOf(createTextItem({ ...box, text: 'a<b>b</b>' })).texture).toBeNull();
  });

  it("leaves out a blank last paragraph, which no line is drawn for, from the texture", () => {
    const one = contentOf(createTextItem({ ...box, text: 'ab' }));
    const withBreak = contentOf(createTextItem({ ...box, text: 'ab\n' }));
    expect(withBreak.texture).toEqual(one.texture);
    expect(withBreak.runs[0].lines).toEqual(one.runs[0].lines);
  });

  it('has nothing to draw for empty text', () => {
    const content = contentOf(createTextItem({ ...box, text: '' }));
    expect(content.runs).toEqual([]);
    expect(content.ink).toBeNull();
  });

  it("holds the contour outline's boxes in the ink", () => {
    const shape: TextOutlineShape = { d: 'M-50 -40L10 0L10 10Z', unsmearedD: '', bold: null, area: { x: -100, y: -100, width: 600, height: 400 } };
    const content = contentOf(createTextItem({ ...box, text: 'S', stroke: '#000000', strokeWidth: 4 }), fakeMeasurer, {
      kind: 'contours',
      shapes: [shape],
    });
    // The contours' box grown by half the outline and a px (`outlineBox`), then the margin.
    expect(content.ink?.x).toBeCloseTo(-50 - 3 - (3 + 0.02 * 42));
    expect(content.ink?.y).toBeCloseTo(-40 - 3 - (3 + 0.02 * 42));
  });

  it("measures ink with the canvas's measureText", () => {
    // The unit tests' canvas: ink from the pen to the advance, 0.7 em up and 0.2 em down.
    const ink = createCanvasTextMeasurer().measureInk(createTextItem({ fontSize: 20 }), 'ab');
    expect(ink).toEqual({ left: 0, right: 24, ascent: 14, descent: 4 });
  });
});

describe('graphemePenOffsets', () => {
  it('steps over whole graphemes, the last one by its own width plus the spacing', () => {
    const width = (text: string) => [...text].length * 10;
    // An e with a combining accent is one grapheme of two code points.
    const accented = `e${String.fromCodePoint(0x301)}`;
    expect(graphemePenOffsets(`${accented}x`, 2, width)).toEqual([
      { text: accented, advance: 30 - 10 + 2 },
      { text: 'x', advance: 10 - 0 + 2 },
    ]);
  });
});
