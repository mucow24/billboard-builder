/**
 * The proof kit's comparison, as pure functions over decoded pictures and
 * manifests (CLAUDE.md "Proof kit"). scripts/proof.mjs does the file work.
 *
 * Pictures are compared premultiplied: an export writes straight alpha, which
 * turns a difference of one level at low alpha into a large difference of
 * colour, so each channel is first multiplied by alpha (and rounded), as the
 * GPU holds it. Alpha itself is compared as it is.
 */
import { PNG } from "pngjs";

/** A decoded picture: RGBA bytes, straight alpha, row by row. */
/** @typedef {{ width: number, height: number, data: Uint8Array | Buffer }} Picture */
/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/** A straight-alpha channel value multiplied by alpha, rounded to a level. */
export function premultiply(value, alpha) {
  return Math.round((value * alpha) / 255);
}

/**
 * How two pictures of one size differ inside `rect` (pixels; the whole
 * picture when left out): the pixels that differ in any premultiplied channel,
 * and the largest such difference in levels.
 */
export function comparePictures(before, after, rect = null) {
  if (before.width !== after.width || before.height !== after.height) {
    return { differing: null, maxDelta: null, sizeMismatch: `${before.width}x${before.height} vs ${after.width}x${after.height}` };
  }
  const area = clampRect(rect ?? { x: 0, y: 0, width: before.width, height: before.height }, before);
  let differing = 0;
  let maxDelta = 0;
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      const delta = pixelDelta(before.data, after.data, (y * before.width + x) * 4);
      if (delta > 0) {
        differing += 1;
        if (delta > maxDelta) maxDelta = delta;
      }
    }
  }
  return { differing, maxDelta, sizeMismatch: null };
}

/** The largest premultiplied channel difference of the pixel at byte `i`. */
export function pixelDelta(a, b, i) {
  const alphaA = a[i + 3];
  const alphaB = b[i + 3];
  let delta = Math.abs(alphaA - alphaB);
  for (let c = 0; c < 3; c += 1) {
    delta = Math.max(delta, Math.abs(premultiply(a[i + c], alphaA) - premultiply(b[i + c], alphaB)));
  }
  return delta;
}

/** `rect` cut to the picture, in whole pixels. */
export function clampRect(rect, picture) {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const right = Math.min(picture.width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(picture.height, Math.ceil(rect.y + rect.height));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** A canvas rectangle in a capture's pixels: from canvas px at `pixelRatio`, relative to `origin`. */
export function rectInCapture(rect, origin, pixelRatio) {
  return {
    x: (rect.x - origin.x) * pixelRatio,
    y: (rect.y - origin.y) * pixelRatio,
    width: rect.width * pixelRatio,
    height: rect.height * pixelRatio,
  };
}

/**
 * A picture of the difference: the after picture greyed out and faded, with
 * every differing pixel in red, brighter the larger the difference.
 */
export function differenceImage(before, after) {
  const png = new PNG({ width: after.width, height: after.height });
  for (let i = 0; i < after.data.length; i += 4) {
    const delta = pixelDelta(before.data, after.data, i);
    if (delta > 0) {
      png.data[i] = 255;
      png.data[i + 1] = 0;
      png.data[i + 2] = 0;
      png.data[i + 3] = Math.min(255, 128 + delta * 8);
    } else {
      const alpha = after.data[i + 3];
      const grey = Math.round((after.data[i] + after.data[i + 1] + after.data[i + 2]) / 3);
      png.data[i] = grey;
      png.data[i + 1] = grey;
      png.data[i + 2] = grey;
      png.data[i + 3] = Math.round(alpha * 0.25);
    }
  }
  return png;
}

/** The key that pairs a capture of one run with the same capture of another. */
export function captureKey(capture) {
  const key = [capture.document, `dpr${capture.dpr}`, `zoom${capture.zoom}`, `pr${capture.pixelRatio}`, capture.cell ?? "*"];
  if (capture.view) key.push(`screen ${capture.view}`);
  return key.join("|");
}

/**
 * The regions of a whole capture, each as a rectangle of its pixels: those of
 * `regions` (canvas rectangles) that the capture shows at least in part. A
 * capture of the screen shows `scale` pixels per canvas px; an export,
 * `pixelRatio`.
 */
export function regionsInCapture(capture, regions) {
  if (capture.cell) return [];
  const scale = capture.scale ?? capture.pixelRatio;
  return regions
    .map((region) => ({ id: region.id, rect: rectInCapture(region.rect, capture.rect, scale) }))
    .filter(({ rect }) => {
      const width = Math.min(rect.x + rect.width, capture.rect.width * scale) - Math.max(rect.x, 0);
      const height = Math.min(rect.y + rect.height, capture.rect.height * scale) - Math.max(rect.y, 0);
      return width > 0 && height > 0;
    });
}

/**
 * Reasons two runs cannot be compared at all, and notes worth printing.
 * Glyph and filter pixels depend on the Chrome build and the GPU, so runs from
 * different ones would differ for reasons no commit caused.
 */
export function checkManifests(before, after) {
  const refusals = [];
  const notes = [];
  if (before.chrome !== after.chrome) refusals.push(`Chrome differs: ${before.chrome} vs ${after.chrome}`);
  if (before.gpu !== after.gpu) refusals.push(`GPU differs: ${before.gpu} vs ${after.gpu}`);
  if (before.kind !== after.kind) refusals.push(`kinds of run differ: ${before.kind} vs ${after.kind}`);
  const beforeFonts = JSON.stringify(before.fonts ?? []);
  const afterFonts = JSON.stringify(after.fonts ?? []);
  // A face missing from one run (a font file that failed to load) draws its
  // text in another face of the family: a difference no commit caused.
  if (beforeFonts !== afterFonts) refusals.push(`the fonts loaded differ: ${fontDifference(before.fonts ?? [], after.fonts ?? [])}`);
  for (const [name, hash] of Object.entries(after.documents ?? {})) {
    if ((before.documents ?? {})[name] !== hash) notes.push(`${name} is not the same document in both runs`);
  }
  for (const [label, manifest] of [["before", before], ["after", after]]) {
    if (manifest.dirty) notes.push(`${label} (${manifest.label}) was captured from a tree with uncommitted changes`);
  }
  return { refusals, notes };
}

/** Which faces one list of loaded fonts has and the other lacks. */
export function fontDifference(before, after) {
  const onlyBefore = before.filter((face) => !after.includes(face));
  const onlyAfter = after.filter((face) => !before.includes(face));
  return [
    onlyBefore.length ? `only before: ${onlyBefore.join(", ")}` : null,
    onlyAfter.length ? `only after: ${onlyAfter.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("; ") || "in their order";
}

/**
 * The parts a run's tests wrote (`part-*.json`), joined into one manifest's
 * worth. Their environments must agree: Chrome, GPU and the fonts loaded.
 * Throws when they do not, or when there are none.
 */
export function joinParts(parts) {
  if (parts.length === 0) throw new Error("no results");
  const [first] = parts;
  for (const part of parts) {
    for (const key of ["chrome", "gpu"]) {
      if (part.environment[key] !== first.environment[key]) throw new Error(`the run's tests disagree on ${key}`);
    }
    const fonts = part.environment.fonts ?? [];
    const firstFonts = first.environment.fonts ?? [];
    if (JSON.stringify(fonts) !== JSON.stringify(firstFonts)) {
      throw new Error(`the run's tests disagree on the fonts loaded: ${fontDifference(firstFonts, fonts)}`);
    }
  }
  return {
    chrome: first.environment.chrome,
    gpu: first.environment.gpu,
    maxTextureSize: first.environment.maxTextureSize,
    fonts: first.environment.fonts,
    documents: Object.assign({}, ...parts.map((part) => part.documents)),
    regions: Object.assign({}, ...parts.map((part) => part.regions ?? {})),
    settleMs: parts.map((part) => part.settleMs).filter(Boolean),
    captures: parts.flatMap((part) => part.captures ?? []),
    cells: parts.flatMap((part) => part.cells ?? []),
  };
}

/** Whether two PNG files are the same bytes: then no pixel can differ. */
export function sameBytes(a, b) {
  return a.length === b.length && a.equals(b);
}

/**
 * Every number in `measures`, by its path ("drag.frameMs"); arrays (the raw
 * samples behind a median) are left out.
 */
export function numericLeaves(measures, prefix = "") {
  const leaves = {};
  for (const [key, value] of Object.entries(measures ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "number") leaves[path] = value;
    else if (value && typeof value === "object" && !Array.isArray(value)) Object.assign(leaves, numericLeaves(value, path));
  }
  return leaves;
}

/**
 * Whether several runs of the performance probe agree: for each measure, its
 * values, and their spread (largest less smallest) as a fraction of their
 * median. A measure agrees when its spread is at most `tolerance` and every
 * run has it.
 */
export function perfAgreement(runs, tolerance = perfTolerance) {
  const leaves = runs.map((measures) => numericLeaves(measures));
  const paths = [...new Set(leaves.flatMap((run) => Object.keys(run)))];
  return paths.map((path) => {
    const values = leaves.map((run) => (path in run ? run[path] : null));
    const present = values.filter((value) => value !== null);
    if (present.length < values.length) return { path, values, spread: null, agrees: false };
    const sorted = [...present].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const range = sorted[sorted.length - 1] - sorted[0];
    const spread = range === 0 ? 0 : median === 0 ? Infinity : range / Math.abs(median);
    const allowed = typeof tolerance === "function" ? tolerance(path, median) : tolerance;
    return { path, values, spread, tolerance: allowed, agrees: spread <= allowed };
  });
}

/** A time under this, in ms, is near the integrated GPU's floor: see `perfTolerance`. */
export const SHORT_MS = 12;

/**
 * How far a measure of the performance probe may spread across runs (the
 * rule docs/spikes/0.12-text-perf-baseline.md states): 15%, but 25% for a
 * time (a path ending in "Ms") under SHORT_MS, which the probe reports as
 * the best of its repeats.
 */
export function perfTolerance(path, median) {
  return /Ms$/.test(path) && Math.abs(median) < SHORT_MS ? 0.25 : 0.15;
}
