#!/usr/bin/env node
/**
 * Writes the proof kit's two reference documents (docs/proof-kit.md):
 *
 *   e2e/proof/documents/text-matrix.json         one text item per cell
 *   e2e/proof/documents/render-reference.json    every other kind of thing drawn
 *
 * each with a `*.cells.json` beside it that names the cells: an id, a
 * rectangle of the canvas, and for text the class that will set its tolerance.
 * The documents are project files: Open in the app opens them too.
 *
 * Every cell's origin and size, every text item's box and padding and the
 * canvas size are multiples of 8 px, so that at resolutions such as 1.25,
 * 1.875 and 3.75 a cell starts on a whole texel (8 x 1.25 = 10). The one
 * exception is the cell whose item is placed at fractional px on purpose.
 *
 * Fonts: bundled families only, and Arial as the one system font. The output
 * is ASCII: other characters are written as JSON escapes.
 *
 * Usage:  node scripts/proof-documents.mjs
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PNG } from "pngjs";

// PROOF_DOCUMENTS_DIR: another folder, for the test that the committed files are this script's output.
const outDir = process.env.PROOF_DOCUMENTS_DIR ?? resolve(import.meta.dirname, "..", "e2e", "proof", "documents");
const GRID = 8;
const ceil8 = (value) => Math.ceil(value / GRID) * GRID;

const SHADOW_NONE = { color: "#000000", blur: 0, offsetX: 0, offsetY: 0, opacity: 0 };

function baseItem(kind, id, overrides = {}) {
  return {
    id,
    kind,
    name: id,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: SHADOW_NONE,
    blurRadius: 0,
    ...overrides,
  };
}

/** JSON with every UTF-16 unit outside ASCII written as an escape, and a final newline. */
function asciiJson(value) {
  const json = JSON.stringify(value, null, 2);
  let text = "";
  for (let i = 0; i < json.length; i += 1) {
    const code = json.charCodeAt(i);
    text += code > 126 ? `${String.fromCharCode(92)}u${code.toString(16).padStart(4, "0")}` : json[i];
  }
  return `${text}\n`;
}

function write(name, value) {
  writeFileSync(resolve(outDir, name), asciiJson(value));
}

// ---------------------------------------------------------------------------
// Text matrix
// ---------------------------------------------------------------------------

const FONTS = {
  barlow: { family: "Barlow", sourceName: "Barlow-Regular.ttf", kind: "bundled" },
  albertus: { family: "Albertus MT Std", sourceName: "Albertus MT Std Regular.otf", kind: "bundled" },
  instrument: { family: "Instrument Serif", sourceName: "InstrumentSerif-Regular.ttf", kind: "bundled" },
  poiret: { family: "Poiret One", sourceName: "PoiretOne-Regular.ttf", kind: "bundled" },
  arizonia: { family: "Arizonia", sourceName: "Arizonia-Regular.ttf", kind: "bundled" },
  arial: { family: "Arial", sourceName: "Arial", kind: "system" },
};
const SIZES = [9, 14, 24, 48, 100, 220];
const INK = "#1f2937";
const RED = "#dc2626";
const BLUE = "#2563eb";
const AMBER = "#f59e0b";
const PANGRAM = "The quick brown fox jumps over the lazy dog";
const EMOJI = `Hi ${String.fromCodePoint(0x1f600)} 1${String.fromCodePoint(0xfe0f, 0x20e3)} #${String.fromCodePoint(0xfe0f, 0x20e3)}`;

function textItem(id, overrides) {
  return baseItem("text", id, {
    text: "Hamburgefonstiv",
    fontFamily: FONTS.barlow.family,
    fontSize: 24,
    fontStyle: "normal",
    fontWeight: "normal",
    underline: false,
    strikethrough: false,
    fill: INK,
    secondaryFill: INK,
    gradientEnabled: false,
    gradientAngle: 0,
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.1,
    letterSpacing: 0,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    stroke: "#000000ff",
    strokeWidth: 0,
    ...overrides,
  });
}

/** A box wide and tall enough for `text` on its own lines, with no wrapping. */
function fitBox(text, size, { letterSpacing = 0, lineHeight = 1.1, widthFactor = 0.62 } = {}) {
  const lines = text.split("\n");
  const longest = Math.max(1, ...lines.map((line) => [...line].length));
  return {
    width: ceil8(longest * (size * widthFactor + Math.max(0, letterSpacing)) + size * 0.5),
    height: ceil8(Math.max(1, lines.length) * size * Math.max(lineHeight, 1.1) + size * 0.5),
  };
}

const cells = [];

/**
 * One cell: `item` gets its box from `box` (or fitBox), and the cell is that
 * box with room around it for overhang, outlines, shadows and rotation.
 */
function cell(id, cellClass, size, overrides = {}, box = null) {
  const text = overrides.text ?? (size >= 100 ? "Hxgy" : "Hamburgefonstiv");
  const fitted = box ?? fitBox(text, size, overrides);
  const room = ceil8(Math.max(16, size * 0.4) + 16 + (overrides.strokeWidth ?? 0));
  cells.push({ id, class: cellClass, size, room, item: textItem(id, { text, fontSize: size, ...fitted, ...overrides }) });
}

const sample = (size) => (size >= 100 ? "Hxgy" : "Hamburgefonstiv 0123");

// Every font at every size.
for (const [key, font] of Object.entries(FONTS)) {
  if (key === "arizonia") continue;
  for (const size of SIZES) {
    cell(`font-${key}-${size}`, "fill", size, { fontFamily: font.family, text: sample(size) });
  }
}

const wrapBox = (size, lines = 3) => ({ width: ceil8(size * 9), height: ceil8(lines * size * 1.1 + size * 0.5) });

/** Features at two sizes; `sizes` widens or narrows that. */
const features = [
  ["wrap", "fill", (s) => [{ text: PANGRAM }, wrapBox(s)]],
  ["align-center", "fill", (s) => [{ text: PANGRAM, align: "center" }, wrapBox(s)]],
  ["align-right", "fill", (s) => [{ text: PANGRAM, align: "right" }, wrapBox(s)]],
  ["valign-middle", "fill", (s) => [{ text: "Middle", verticalAlign: "middle" }, wrapBox(s, 3)]],
  ["valign-bottom", "fill", (s) => [{ text: "Bottom", verticalAlign: "bottom" }, wrapBox(s, 3)]],
  ["spacing-wide", "fill", (s) => [{ letterSpacing: Math.round(s / 4) }]],
  ["spacing-tight", "fill", (s) => [{ letterSpacing: -Math.round(s / 12) }]],
  ["line-height-0", "fill", (s) => [{ text: "Line one\nLine two\nLine three", lineHeight: 0 }, wrapBox(s)]],
  ["line-height-0.6", "fill", (s) => [{ text: "Line one\nLine two\nLine three", lineHeight: 0.6 }, wrapBox(s)]],
  ["line-height-1.37", "fill", (s) => [{ text: "Line one\nLine two\nLine three", lineHeight: 1.37 }, wrapBox(s, 4)]],
  ["italic-real", "fill", () => [{ text: "fff yfff", fontStyle: "italic" }]],
  ["italic-serif", "fill", () => [{ text: "Jeff fjord", fontFamily: FONTS.instrument.family, fontStyle: "italic" }]],
  ["italic-faked", "fill", () => [{ text: "Hamburg fff", fontFamily: FONTS.albertus.family, fontStyle: "italic" }]],
  ["script-tails", "fill", () => [{ text: "jfy Script gyq", fontFamily: FONTS.arizonia.family }]],
  ["bold-real", "fill", () => [{ fontWeight: "bold" }]],
  ["bold-faked", "fill", () => [{ fontFamily: FONTS.albertus.family, fontWeight: "bold" }]],
  ["item-padding", "fill", (s) => [{ padding: { top: 8, right: 16, bottom: 24, left: 8 } }, { width: ceil8(s * 11 + 24), height: ceil8(s * 1.6 + 32) }]],
  ["see-through-fill", "fill", () => [{ fill: `${RED}80`, secondaryFill: `${RED}80` }]],
  ["trailing-newline", "fill", (s) => [{ text: "Ends here\n" }, wrapBox(s, 2)]],
  ["gradient-0", "gradient", () => [{ fill: BLUE, secondaryFill: AMBER, gradientEnabled: true, gradientAngle: 0 }]],
  ["gradient-45", "gradient", () => [{ fill: BLUE, secondaryFill: AMBER, gradientEnabled: true, gradientAngle: 45 }]],
  ["gradient-90", "gradient", () => [{ fill: BLUE, secondaryFill: AMBER, gradientEnabled: true, gradientAngle: 90 }]],
  ["gradient-135", "gradient", () => [{ fill: BLUE, secondaryFill: AMBER, gradientEnabled: true, gradientAngle: 135 }]],
  ["gradient-see-through-45", "gradient", () => [{ fill: `${BLUE}80`, secondaryFill: `${AMBER}00`, gradientEnabled: true, gradientAngle: 45 }]],
  ["gradient-see-through-135", "gradient", () => [{ fill: `${RED}c0`, secondaryFill: `${BLUE}40`, gradientEnabled: true, gradientAngle: 135 }]],
  ["outline-thin", "outline", () => [{ stroke: `${BLUE}ff`, strokeWidth: 1 }]],
  ["outline-thick", "outline", (s) => [{ stroke: `${BLUE}ff`, strokeWidth: Math.max(2, Math.round(s / 6)) }]],
  ["outline-see-through", "outline", () => [{ fill: `${AMBER}`, stroke: `${BLUE}80`, strokeWidth: 4 }]],
  ["shadow-offset", "shadow", () => [{ shadow: { color: "#000000", blur: 0, offsetX: 4, offsetY: 4, opacity: 1 } }]],
  ["shadow-blur", "shadow", () => [{ shadow: { color: "#000000", blur: 6, offsetX: 3, offsetY: 3, opacity: 0.8 } }]],
  ["shadow-see-through", "shadow", () => [{ shadow: { color: RED, blur: 2, offsetX: 3, offsetY: 3, opacity: 0.4 } }]],
  ["shadow-up-left", "shadow", () => [{ shadow: { color: "#000000", blur: 2, offsetX: -6, offsetY: -6, opacity: 1 } }]],
  ["outline-shadow", "outline-shadow", () => [{ stroke: `${BLUE}ff`, strokeWidth: 3, shadow: { color: "#000000", blur: 4, offsetX: 4, offsetY: 4, opacity: 0.7 } }]],
  ["faked-bold-see-through", "faked-bold", () => [{ fontFamily: FONTS.albertus.family, fontWeight: "bold", fill: `${RED}80` }]],
  ["faked-bold-outline", "faked-bold", () => [{ fontFamily: FONTS.albertus.family, fontWeight: "bold", fill: `${RED}80`, stroke: `${BLUE}ff`, strokeWidth: 2 }]],
  ["opacity", "effect", () => [{ opacity: 0.5 }]],
  ["item-blur", "effect", () => [{ blurRadius: 3 }]],
  ["tag-bold-italic", "rich", () => [{ text: "<b>Bold</b> and <i>italic</i> words" }]],
  ["tag-color", "rich", () => [{ text: `A <color=${RED}>red</color> word` }]],
  ["tag-gradient", "rich", () => [{ text: `A <gradient start=${BLUE} end=${AMBER} angle=90>gradient</gradient> tag` }]],
  ["tag-decorations", "rich", () => [{ text: "<u>under</u> and <s>struck</s> text" }]],
  ["underline", "rich", () => [{ text: "Underlined line", underline: true }]],
  ["strikethrough", "rich", () => [{ text: "Struck through", strikethrough: true }]],
  ["emoji", "emoji", () => [{ text: EMOJI, fontFamily: FONTS.barlow.family }]],
  ["empty", "empty", (s) => [{ text: "" }, { width: ceil8(s * 4), height: ceil8(s * 1.6) }]],
];
for (const [name, cellClass, make] of features) {
  for (const size of [24, 48]) {
    const [overrides, box] = make(size);
    cell(`${name}-${size}`, cellClass, size, overrides, box ?? null);
  }
}

// A few features at the small and large ends.
for (const size of [9, 14, 100]) {
  for (const name of ["wrap", "outline-thick", "shadow-blur", "gradient-45", "tag-bold-italic", "bold-faked"]) {
    if (size === 9 && name !== "wrap" && name !== "outline-thick") continue;
    const [, cellClass, make] = features.find(([candidate]) => candidate === name);
    const [overrides, box] = make(size);
    cell(`${name}-${size}`, cellClass, size, overrides, box ?? null);
  }
}

// Outline and shadow in other families.
for (const key of ["albertus", "instrument"]) {
  cell(`outline-thick-${key}-48`, "outline", 48, { fontFamily: FONTS[key].family, stroke: `${BLUE}ff`, strokeWidth: 8 });
  cell(`shadow-blur-${key}-48`, "shadow", 48, { fontFamily: FONTS[key].family, shadow: { color: "#000000", blur: 6, offsetX: 3, offsetY: 3, opacity: 0.8 } });
}

// Rotation (the item turns about its top left corner).
for (const rotation of [15, 90, -30]) {
  cell(`rotation-${rotation}-48`, "effect", 48, { rotation });
}

// Fractional position and size: the one item off the 8 px grid.
cell("fractional-24", "fill", 24, {}, null);
cells.at(-1).fractional = { x: 0.37, y: 0.61, width: 0.29, height: 0.53 };

// A headline big enough to meet the resolution clamp at the highest
// resolution captured (6) on a GPU that takes 16384 texels: the clamp keeps
// 256 of them spare, and 2696 x 6 is more than 16128. With 8 px of room each
// side the cell, 2712 x 6 = 16272 texels wide, still fits one export.
cell("clamp-headline-220", "clamp", 220, { text: "CLAMP" }, { width: 2696, height: ceil8(220 * 1.1 + 40) });
cells.at(-1).room = 8;

// Tagged lines centred and right-aligned: such a line is
// aligned by the larger of its advance and its ink, and how far the ink
// reaches past the advance depends on the font, so each family has a class
// of its own and the diff reports a limit for each. Barlow moves by up to
// 2 px, Instrument Serif italic by up to about 9 px and the Arizonia script
// by up to about 37 px at 48 px.
const alignProbes = [
  ["tagged-align-barlow-italic", "tagged-align-barlow", { text: `<color=${RED}>fff</color> yfff`, fontStyle: "italic" }],
  ["tagged-align-barlow-pangram", "tagged-align-barlow", { text: `The <color=${RED}>quick brown</color> fox jumps over the <b>lazy</b> dog` }],
  ["tagged-align-serif", "tagged-align-serif", { text: "<u>Jeff fjord</u>", fontFamily: FONTS.instrument.family, fontStyle: "italic" }],
  ["tagged-align-script", "tagged-align-script", { text: `jfy <color=${RED}>Script</color> gyqf`, fontFamily: FONTS.arizonia.family }],
];
for (const [name, cellClass, overrides] of alignProbes) {
  for (const align of ["center", "right"]) {
    for (const size of [24, 48]) {
      cell(`${name}-${align}-${size}`, cellClass, size, { ...overrides, align }, wrapBox(size));
    }
  }
}

// Shadows. A blurred cast that overlaps another (neighbouring lines, letters
// spaced so the casts meet, a script's touching glyphs) is "shadow-overlap",
// and a shadow of tagged text "tagged-shadow": both may take limits of their
// own beside the plain blurred shadows.
const blurShadow = (offset, opacity, color = "#000000") => ({ color, blur: 2, offsetX: offset, offsetY: offset, opacity });
// Boxed by the words alone: fitBox would count the tags as letters.
const taggedShadowBox = fitBox("A red and bold word", 48);
const shadowCells = [
  ["shadow-blur2-offset6", "shadow", { shadow: blurShadow(6, 1) }],
  ["shadow-blur2-offset3", "shadow", { shadow: blurShadow(3, 1) }],
  ["shadow-blur2-see-through-up-left", "shadow", { shadow: blurShadow(-6, 0.4) }],
  ["shadow-overlap-lines", "shadow-overlap", { text: "Line one\nLine two\nLine three", lineHeight: 0.8, shadow: { color: "#000000", blur: 4, offsetX: 3, offsetY: 6, opacity: 0.5 } }, wrapBox(48)],
  ["shadow-spaced", "shadow", { letterSpacing: 12, shadow: { color: "#000000", blur: 6, offsetX: 3, offsetY: 3, opacity: 1 } }],
  ["shadow-overlap-spaced", "shadow-overlap", { letterSpacing: 12, shadow: { color: "#000000", blur: 6, offsetX: 3, offsetY: 3, opacity: 0.5 } }],
  ["shadow-overlap-script", "shadow-overlap", { text: "jfy Script gyq", fontFamily: FONTS.arizonia.family, shadow: { color: "#000000", blur: 4, offsetX: 3, offsetY: 3, opacity: 0.5 } }],
  ["tagged-shadow-opaque", "tagged-shadow", { text: `A <color=${RED}>red</color> and <b>bold</b> word`, shadow: { color: "#000000", blur: 4, offsetX: 3, offsetY: 3, opacity: 1 } }, taggedShadowBox],
  ["tagged-shadow-see-through", "tagged-shadow", { text: `A <color=${RED}>red</color> and <b>bold</b> word`, shadow: { color: "#000000", blur: 4, offsetX: 3, offsetY: 3, opacity: 0.5 } }, taggedShadowBox],
];
for (const [name, cellClass, overrides, box] of shadowCells) {
  cell(`${name}-48`, cellClass, 48, overrides, box ?? null);
}

// A faked-bold outline around a zero-width joiner, which draws nothing: its
// contour outline once drew the font's .notdef box there. A class of its own.
cell("faked-bold-outline-joiner-48", "faked-bold-joiner", 48, {
  text: `Ham${String.fromCodePoint(0x200d)}burg`,
  fontFamily: FONTS.albertus.family,
  fontWeight: "bold",
  fill: `${RED}80`,
  stroke: `${BLUE}ff`,
  strokeWidth: 2,
});

// A tagged gradient that fades to transparent: its stops' alpha shows on the
// canvas, in PNG and in SVG alike.
cell("tag-gradient-see-through-48", "gradient", 48, {
  text: `A <gradient start=${BLUE}ff end=${AMBER}00 angle=90>fading</gradient> tag`,
});

function rotatedBounds(width, height, degrees) {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const xs = [0, width * cos, -height * sin, width * cos - height * sin];
  const ys = [0, width * sin, height * cos, width * sin + height * cos];
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

const MATRIX_WIDTH = 2816;
function layOutTextMatrix() {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  const nodes = [];
  const listed = [];
  for (const entry of cells) {
    const { item, room } = entry;
    const bounds = rotatedBounds(item.width, item.height, item.rotation);
    const offsetX = ceil8(room - bounds.minX);
    const offsetY = ceil8(room - bounds.minY);
    const width = ceil8(offsetX + bounds.maxX + room);
    const height = ceil8(offsetY + bounds.maxY + room);
    if (x + width > MATRIX_WIDTH) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const fractional = entry.fractional ?? { x: 0, y: 0, width: 0, height: 0 };
    nodes.push({
      ...item,
      x: x + offsetX + fractional.x,
      y: y + offsetY + fractional.y,
      width: item.width + fractional.width,
      height: item.height + fractional.height,
    });
    listed.push({ id: item.id, class: entry.class, fontSize: entry.size, rect: { x, y, width, height } });
    x += width;
    rowHeight = Math.max(rowHeight, height);
  }
  const height = ceil8(y + rowHeight);
  return { nodes, listed, height };
}

const matrix = layOutTextMatrix();
const usedFamilies = new Set(matrix.nodes.map((node) => node.fontFamily));
write("text-matrix.json", {
  version: 2,
  name: "Proof kit: text matrix",
  canvas: { width: MATRIX_WIDTH, height: matrix.height },
  background: "#ffffff00",
  fonts: Object.values(FONTS).filter((font) => usedFamilies.has(font.family)),
  nodes: matrix.nodes,
});
write("text-matrix.cells.json", { document: "text-matrix.json", cells: matrix.listed });

// ---------------------------------------------------------------------------
// Render reference
// ---------------------------------------------------------------------------

const REGION = 256;
const COLUMNS = 6;
const regions = [];
const nodes = [];

/** A small RGBA picture with see-through corners, as a PNG data URL. */
function rasterDataUrl() {
  const png = new PNG({ width: 64, height: 48 });
  for (let y = 0; y < 48; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const i = (y * 64 + x) * 4;
      png.data[i] = x * 4;
      png.data[i + 1] = y * 5;
      png.data[i + 2] = ((x >> 3) + (y >> 3)) % 2 ? 220 : 40;
      png.data[i + 3] = x < 8 || y < 6 ? 96 : 255;
    }
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString("base64")}`;
}

const SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">',
  '<rect width="160" height="90" fill="#111827"/>',
  '<circle cx="45" cy="45" r="24" fill="#22d3ee"/>',
  '<rect x="82" y="20" width="42" height="50" rx="8" fill="#f97316"/>',
  "<path d=\"M10 80 L60 10 L110 80 Z\" fill=\"none\" stroke=\"#a3e635\" stroke-width=\"3\"/>",
  "</svg>",
].join("");
const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(SVG, "utf8").toString("base64")}`;

function imageItem(id, source, overrides = {}) {
  const { src, mimeType, width: originalWidth, height: originalHeight } = source;
  const crop = overrides.crop ?? { x: 0, y: 0, width: originalWidth, height: originalHeight };
  const item = baseItem("image", id, {
    src,
    mimeType,
    originalWidth,
    originalHeight,
    crop,
    mirrorHorizontal: false,
    preserveAspectRatio: true,
    adjustments: { brightness: 100, contrast: 50, tintColor: "#ffffff", tintStrength: 0 },
    ...overrides,
  });
  const scaleX = item.width / crop.width;
  const scaleY = item.height / crop.height;
  return {
    ...item,
    sourceTransform: {
      x: item.mirrorHorizontal ? -(originalWidth - crop.x - crop.width) * scaleX : -crop.x * scaleX,
      y: -crop.y * scaleY,
      width: originalWidth * scaleX,
      height: originalHeight * scaleY,
      rotation: 0,
    },
  };
}

const RASTER = { src: rasterDataUrl(), mimeType: "image/png", width: 64, height: 48 };
const VECTOR = { src: svgDataUrl, mimeType: "image/svg+xml", width: 160, height: 90 };
// Not an image: the canvas draws it with the broken-image marker. Its own
// region would add a row and grow the canvas, moving every generator pixel, so
// it sits in the free corner of group-opacity's region instead.
const BROKEN = { src: "data:image/png;base64,AAAA", mimeType: "image/png", width: 64, height: 48 };

const shape = (kind, id, overrides) =>
  baseItem(kind, id, {
    fill: "#f97316",
    secondaryFill: "#0ea5e9",
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: "#111827ff",
    strokeWidth: 0,
    ...(kind === "rectangle" ? { cornerRadius: 0 } : {}),
    ...overrides,
  });

const offsetVertices = (points, dx, dy) => points.map(([x, y]) => ({ x: x + dx, y: y + dy }));
function polygon(id, points, overrides, dx, dy) {
  const vertices = offsetVertices(points, dx, dy);
  const xs = vertices.map((v) => v.x);
  const ys = vertices.map((v) => v.y);
  return shape("polygon", id, {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(1, Math.max(...xs) - Math.min(...xs)),
    height: Math.max(1, Math.max(...ys) - Math.min(...ys)),
    vertices,
    closed: true,
    curveRadius: 0,
    ...overrides,
  });
}

const STAR = [[96, 16], [118, 76], [180, 78], [130, 116], [148, 176], [96, 140], [44, 176], [62, 116], [12, 78], [74, 76]];
const SHADOW = { color: "#000000", blur: 8, offsetX: 10, offsetY: 12, opacity: 0.6 };

/**
 * The regions, row by row; each makes the nodes for a region whose top left
 * corner is (x, y), sized REGION. Items keep 32 px of room for shadows.
 */
const regionMakers = [
  ["rectangle", (x, y) => [shape("rectangle", "rectangle", { x: x + 32, y: y + 48, width: 192, height: 128, cornerRadius: 0 })]],
  ["rectangle-rounded-stroke", (x, y) => [shape("rectangle", "rectangle-rounded-stroke", { x: x + 32, y: y + 48, width: 192, height: 128, cornerRadius: 24, strokeWidth: 6 })]],
  ["rectangle-gradient", (x, y) => [shape("rectangle", "rectangle-gradient", { x: x + 32, y: y + 48, width: 192, height: 160, gradientEnabled: true, gradientAngle: 45 })]],
  ["ellipse-stroke", (x, y) => [shape("ellipse", "ellipse-stroke", { x: x + 32, y: y + 48, width: 192, height: 144, strokeWidth: 5, fill: "#0ea5e9" })]],
  ["ellipse-gradient-see-through", (x, y) => [shape("ellipse", "ellipse-gradient-see-through", { x: x + 48, y: y + 32, width: 160, height: 192, fill: "#a855f7cc", secondaryFill: "#22c55e40", gradientEnabled: true, gradientAngle: 90 })]],
  ["ngon-3", (x, y) => [shape("ngon", "ngon-3", { x: x + 32, y: y + 32, width: 192, height: 192, sides: 3, fill: "#eab308" })]],
  ["ngon-5-stroke", (x, y) => [shape("ngon", "ngon-5-stroke", { x: x + 32, y: y + 32, width: 192, height: 192, sides: 5, strokeWidth: 4 })]],
  ["ngon-8-gradient", (x, y) => [shape("ngon", "ngon-8-gradient", { x: x + 32, y: y + 32, width: 192, height: 192, sides: 8, gradientEnabled: true, gradientAngle: 135 })]],
  ["polygon-star", (x, y) => [polygon("polygon-star", STAR, { fill: "#ef4444", strokeWidth: 3 }, x + 32, y + 32)]],
  ["polygon-curved", (x, y) => [polygon("polygon-curved", STAR, { fill: "#14b8a6", curveRadius: 18 }, x + 32, y + 32)]],
  ["line", (x, y) => [polygon("line", [[16, 32], [176, 160]], { closed: false, strokeWidth: 8, stroke: "#111827ff" }, x + 32, y + 32)]],
  ["polyline-curved", (x, y) => [polygon("polyline-curved", [[0, 160], [64, 16], [128, 160], [192, 16]], { closed: false, strokeWidth: 6, stroke: "#be185dff", curveRadius: 24 }, x + 32, y + 32)]],
  ["image-svg", (x, y) => [imageItem("image-svg", VECTOR, { x: x + 32, y: y + 80, width: 192, height: 108 })]],
  ["image-png", (x, y) => [imageItem("image-png", RASTER, { x: x + 32, y: y + 56, width: 192, height: 144 })]],
  ["image-cropped", (x, y) => [imageItem("image-cropped", VECTOR, { x: x + 48, y: y + 48, width: 160, height: 160, crop: { x: 40, y: 10, width: 70, height: 70 } })]],
  ["image-mirrored", (x, y) => [imageItem("image-mirrored", RASTER, { x: x + 32, y: y + 56, width: 192, height: 144, mirrorHorizontal: true })]],
  ["image-adjusted", (x, y) => [
    imageItem("image-adjusted", RASTER, { x: x + 32, y: y + 56, width: 192, height: 144, adjustments: { brightness: 130, contrast: 70, tintColor: "#ff0044", tintStrength: 40 } }),
    // Saturation 0 and 200, a raster with a see-through strip and an SVG, in
    // the free strip under it: a region of their own would add a row and grow
    // the canvas, so the whole-document captures would differ in size.
    ...[["raster-grey", RASTER, 0, 40], ["raster-boosted", RASTER, 200, 40], ["svg-grey", VECTOR, 0, 32], ["svg-boosted", VECTOR, 200, 32]].map(
      ([name, source, saturation, height], index) =>
        imageItem(`image-saturation-${name}`, source, { x: x + 24 + index * 56, y: y + 208, width: 48, height, adjustments: { brightness: 100, contrast: 50, tintColor: "#ffffff", tintStrength: 0, saturation } }),
    ),
  ]],
  ["image-rotated", (x, y) => [imageItem("image-rotated", VECTOR, { x: x + 96, y: y + 32, width: 144, height: 81, rotation: 30 })]],
  ["blur", (x, y) => [shape("rectangle", "blur", { x: x + 48, y: y + 48, width: 160, height: 160, fill: "#2563eb", blurRadius: 6 })]],
  ["shadow-rectangle", (x, y) => [shape("rectangle", "shadow-rectangle", { x: x + 32, y: y + 32, width: 160, height: 144, fill: "#facc15", shadow: SHADOW })]],
  ["shadow-ellipse-see-through", (x, y) => [shape("ellipse", "shadow-ellipse-see-through", { x: x + 32, y: y + 32, width: 160, height: 160, fill: "#22c55e99", shadow: { color: "#7c3aed", blur: 16, offsetX: -8, offsetY: 14, opacity: 0.8 } })]],
  ["rotation", (x, y) => [shape("rectangle", "rotation", { x: x + 112, y: y + 24, width: 128, height: 96, rotation: 30, fill: "#0891b2", strokeWidth: 4 })]],
  ["rotation-ngon", (x, y) => [shape("ngon", "rotation-ngon", { x: x + 48, y: y + 160, width: 144, height: 144, rotation: -60, sides: 6, fill: "#db2777" })]],
  ["scale", (x, y) => [shape("ellipse", "scale", { x: x + 32, y: y + 64, width: 128, height: 128, scaleX: 1.5, scaleY: 0.75, fill: "#65a30d", strokeWidth: 4 })]],
  ["opacity", (x, y) => [shape("rectangle", "opacity", { x: x + 32, y: y + 48, width: 192, height: 160, fill: "#111827", opacity: 0.5 })]],
  ["group-opacity", (x, y) => [{
    id: "group-opacity", kind: "group", name: "group-opacity", locked: false, hidden: false, opacity: 0.6,
    children: [
      shape("rectangle", "group-opacity-a", { x: x + 32, y: y + 32, width: 128, height: 128, fill: "#dc2626" }),
      shape("ellipse", "group-opacity-b", { x: x + 96, y: y + 96, width: 128, height: 128, fill: "#2563eb" }),
    ],
  },
    imageItem("image-broken", BROKEN, { x: x + 32, y: y + 176, width: 48, height: 48 }),
  ]],
  ["group-nested", (x, y) => [{
    id: "group-nested", kind: "group", name: "group-nested", locked: false, hidden: false, opacity: 1,
    children: [
      shape("rectangle", "group-nested-a", { x: x + 32, y: y + 32, width: 192, height: 64, fill: "#0f766e" }),
      {
        id: "group-nested-inner", kind: "group", name: "group-nested-inner", locked: false, hidden: false, opacity: 0.5,
        children: [shape("ngon", "group-nested-b", { x: x + 64, y: y + 96, width: 128, height: 128, sides: 4, fill: "#f43f5e", rotation: 10 })],
      },
    ],
  }]],
  ["text-plain", (x, y) => [textItem("text-plain", { x: x + 24, y: y + 48, width: 208, height: 160, text: "Plain text that wraps on two lines", fontSize: 32 })]],
  ["text-gradient-outline", (x, y) => [textItem("text-gradient-outline", { x: x + 24, y: y + 64, width: 208, height: 128, text: "Bold!", fontSize: 72, fontWeight: "bold", fill: BLUE, secondaryFill: AMBER, gradientEnabled: true, gradientAngle: 90, stroke: "#111827ff", strokeWidth: 4 })]],
  ["text-shadow-rotated", (x, y) => [textItem("text-shadow-rotated", { x: x + 48, y: y + 32, width: 192, height: 64, text: "Tilted", fontSize: 48, fontFamily: FONTS.albertus.family, rotation: 20, shadow: SHADOW })]],
  ["image-opacity", (x, y) => [imageItem("image-opacity", RASTER, { x: x + 32, y: y + 56, width: 192, height: 144, opacity: 0.4 })]],
  ["blur-rotation", (x, y) => [shape("rectangle", "blur-rotation", { x: x + 112, y: y + 32, width: 112, height: 112, rotation: 45, fill: "#9333ea", blurRadius: 4 })]],
  ["shadow-rotation", (x, y) => [shape("ngon", "shadow-rotation", { x: x + 64, y: y + 48, width: 128, height: 128, rotation: 25, sides: 3, fill: "#f97316", shadow: SHADOW })]],
  ["image-shadow", (x, y) => [imageItem("image-shadow", VECTOR, { x: x + 32, y: y + 64, width: 176, height: 99, shadow: SHADOW })]],
  ["ellipse-blur-stroke", (x, y) => [shape("ellipse", "ellipse-blur-stroke", { x: x + 48, y: y + 48, width: 160, height: 160, fill: "#fde047", strokeWidth: 6, blurRadius: 2 })]],
  ["rectangle-stroke-see-through", (x, y) => [shape("rectangle", "rectangle-stroke-see-through", { x: x + 40, y: y + 40, width: 176, height: 176, fill: "#ffffff00", stroke: "#0f172a80", strokeWidth: 12, cornerRadius: 8 })]],
];

const GENERATORS = [
  { generatorType: "bands", bandColorA: "#8d1fff", bandColorB: "#30f2ff", shadowColor: "#000000", stripeCount: 24, stripeAngle: -20, stripeThickness: 56, stripeSpacingJitter: 0.32, stripeOffset: 0, stripeSkew: 0.28, stripeContrast: 0.92, stripeGlow: 0.14, seedOverride: null, stripeCentered: true },
  { generatorType: "burst", accentColor: "#ff2d95", bandColorB: "#30f2ff", burstRays: 20, burstScale: 0.9, opacity: 0.5, offsetX: 0, offsetY: 0, rotation: 0 },
  { generatorType: "zigzags", accentColor: "#ff2d95", bandColorA: "#8d1fff", count: 9, zigzagAmplitude: 48, thickness: 8, opacity: 0.85, seedOverride: null },
  { generatorType: "flatGrid", accentColor: "#30f2ff", gridSpacingX: 40, gridSpacingY: 40, thickness: 2, offsetX: 0, offsetY: 0, rotation: 0 },
  { generatorType: "perspectiveGrid", bandColorB: "#30f2ff", perspectiveHorizon: 0.62, perspectiveDepth: 14, perspectiveNear: 0, perspectiveExtent: 0.5, thickness: 2, perspectiveThicknessFalloff: 0.5, perspectiveRows: 16 },
  { generatorType: "scanlines", scanlineColor: "#000000", opacity: 0.3, scanlineHeight: 5, scanlineSpacing: 5 },
  { generatorType: "noise", intensity: 0.08, seedOverride: null },
  { generatorType: "vignette", intensity: 0.3 },
  { generatorType: "shapes", accentColor: "#ff2d95", bandColorA: "#8d1fff", bandColorB: "#30f2ff", shapeTypes: { rect: true, diamond: true, triangle: true, circle: true, bar: true }, count: 12, shapeMinSize: 40, shapeMaxSize: 180, rotation: 0.5, opacity: 0.85, shapeOutline: 6, shapeMix: 0.7, seedOverride: null },
];

const REFERENCE_SIZE = REGION * COLUMNS;
// The generators fill the canvas under everything: the bands opaque, the
// others half see-through, so that each of the nine shows in every region.
GENERATORS.forEach((generatorParams, index) => {
  nodes.push(
    baseItem("generator", `generator-${generatorParams.generatorType}`, {
      width: REFERENCE_SIZE,
      height: REFERENCE_SIZE,
      opacity: index === 0 ? 1 : 0.55,
      seed: 1000 + index * 7919,
      generatorParams,
    }),
  );
});
regionMakers.forEach(([id, make], index) => {
  const x = (index % COLUMNS) * REGION;
  const y = Math.floor(index / COLUMNS) * REGION;
  regions.push({ id, rect: { x, y, width: REGION, height: REGION } });
  nodes.push(...make(x, y));
});

write("render-reference.json", {
  version: 2,
  name: "Proof kit: render reference",
  canvas: { width: REFERENCE_SIZE, height: REFERENCE_SIZE },
  background: "#ffffff00",
  fonts: [FONTS.barlow, FONTS.albertus],
  nodes,
});
write("render-reference.cells.json", { document: "render-reference.json", cells: regions });

console.log(`text matrix: ${cells.length} cells, ${MATRIX_WIDTH} x ${matrix.height}`);
console.log(`render reference: ${regions.length} regions, ${REFERENCE_SIZE} x ${REFERENCE_SIZE}`);
