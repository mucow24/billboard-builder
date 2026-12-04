// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  captureKey,
  checkManifests,
  clampRect,
  comparePictures,
  differenceImage,
  fontDifference,
  joinParts,
  numericLeaves,
  perfAgreement,
  perfTolerance,
  premultiply,
  rectInCapture,
  regionsInCapture,
  sameBytes,
} from "./proofCompare.mjs";

/** A picture filled with one RGBA value. */
function picture(width, height, rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function setPixel(pic, x, y, rgba) {
  pic.data.set(rgba, (y * pic.width + x) * 4);
}

describe("premultiply", () => {
  it("multiplies by alpha and rounds to a level", () => {
    expect(premultiply(255, 255)).toBe(255);
    expect(premultiply(200, 0)).toBe(0);
    expect(premultiply(255, 128)).toBe(128);
    expect(premultiply(100, 3)).toBe(1);
  });
});

describe("comparePictures", () => {
  it("finds no difference between equal pictures", () => {
    expect(comparePictures(picture(3, 2, [1, 2, 3, 4]), picture(3, 2, [1, 2, 3, 4]))).toEqual({
      differing: 0,
      maxDelta: 0,
      sizeMismatch: null,
    });
  });

  it("counts differing pixels and the largest premultiplied difference", () => {
    const after = picture(4, 4, [10, 20, 30, 255]);
    setPixel(after, 1, 1, [13, 20, 30, 255]);
    setPixel(after, 2, 3, [10, 20, 30, 250]);
    expect(comparePictures(picture(4, 4, [10, 20, 30, 255]), after)).toEqual({
      differing: 2,
      maxDelta: 5,
      sizeMismatch: null,
    });
  });

  it("ignores colour differences that premultiplication erases", () => {
    // At alpha 1 the straight colours 0 and 200 are both level 0 or 1.
    const before = picture(1, 1, [0, 0, 0, 1]);
    const after = picture(1, 1, [100, 0, 0, 1]);
    expect(comparePictures(before, after).differing).toBe(0);
    expect(comparePictures(before, picture(1, 1, [200, 0, 0, 1]))).toMatchObject({ differing: 1, maxDelta: 1 });
  });

  it("reads only the rectangle it is given", () => {
    const after = picture(4, 4, [0, 0, 0, 255]);
    setPixel(after, 3, 3, [255, 0, 0, 255]);
    expect(comparePictures(picture(4, 4, [0, 0, 0, 255]), after, { x: 0, y: 0, width: 2, height: 2 }).differing).toBe(0);
    expect(comparePictures(picture(4, 4, [0, 0, 0, 255]), after, { x: 2, y: 2, width: 9, height: 9 }).differing).toBe(1);
  });

  it("reports pictures of different sizes instead of comparing them", () => {
    expect(comparePictures(picture(2, 2, [0, 0, 0, 0]), picture(2, 3, [0, 0, 0, 0]))).toEqual({
      differing: null,
      maxDelta: null,
      sizeMismatch: "2x2 vs 2x3",
    });
  });
});

describe("rectangles", () => {
  it("cuts a rectangle to the picture in whole pixels", () => {
    expect(clampRect({ x: -2, y: 1.5, width: 10, height: 2 }, { width: 5, height: 3 })).toEqual({ x: 0, y: 1, width: 5, height: 2 });
  });

  it("finds a canvas rectangle in a capture made at a pixel ratio", () => {
    expect(rectInCapture({ x: 264, y: 16, width: 80, height: 40 }, { x: 256, y: 0 }, 1.25)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });
  });
});

describe("differenceImage", () => {
  it("marks differing pixels red and fades the rest", () => {
    const before = picture(2, 1, [0, 0, 0, 255]);
    const after = picture(2, 1, [0, 0, 0, 255]);
    setPixel(after, 1, 0, [30, 30, 30, 255]);
    const image = differenceImage(before, after);
    expect([...image.data.subarray(0, 4)]).toEqual([0, 0, 0, 64]);
    expect([...image.data.subarray(4, 8)]).toEqual([255, 0, 0, 255]);
  });
});

describe("captureKey", () => {
  it("pairs captures by document, ratios, zoom and cell", () => {
    const capture = { document: "text-matrix", dpr: 1.25, zoom: 1.5, pixelRatio: 1.875, cell: "wrap-24" };
    expect(captureKey(capture)).toBe("text-matrix|dpr1.25|zoom1.5|pr1.875|wrap-24");
    expect(captureKey({ ...capture, cell: undefined })).toBe("text-matrix|dpr1.25|zoom1.5|pr1.875|*");
  });

  it("tells a capture of the screen from an export by its view", () => {
    const capture = { document: "render-reference", dpr: 1, zoom: 2, pixelRatio: 1, cell: null, view: "zoom2" };
    expect(captureKey(capture)).toBe("render-reference|dpr1|zoom2|pr1|*|screen zoom2");
  });
});

describe("regionsInCapture", () => {
  const regions = [
    { id: "inside", rect: { x: 0, y: 0, width: 256, height: 256 } },
    { id: "cut", rect: { x: 256, y: 0, width: 256, height: 256 } },
    { id: "outside", rect: { x: 1024, y: 0, width: 256, height: 256 } },
  ];

  it("places the regions of a whole export at its pixel ratio", () => {
    const capture = { cell: null, pixelRatio: 0.25, rect: { x: 0, y: 0, width: 1536, height: 1536 } };
    expect(regionsInCapture(capture, regions).map(({ id, rect }) => [id, rect.x, rect.width])).toEqual([
      ["inside", 0, 64],
      ["cut", 64, 64],
      ["outside", 256, 64],
    ]);
  });

  it("places them on the screen by zoom and pan, and leaves out those off it", () => {
    // Zoom 2 at device pixel ratio 1.25, the canvas point (128, -64) at the top left.
    const capture = { cell: null, pixelRatio: 1.25, scale: 2.5, rect: { x: 128, y: -64, width: 300, height: 200 } };
    expect(regionsInCapture(capture, regions)).toEqual([
      { id: "inside", rect: { x: -320, y: 160, width: 640, height: 640 } },
      { id: "cut", rect: { x: 320, y: 160, width: 640, height: 640 } },
    ]);
  });

  it("gives a capture of one cell no regions", () => {
    expect(regionsInCapture({ cell: "inside", pixelRatio: 1, rect: regions[0].rect }, regions)).toEqual([]);
  });
});

describe("checkManifests", () => {
  const manifest = {
    label: "a",
    kind: "capture",
    chrome: "145.0",
    gpu: "ANGLE (NVIDIA)",
    fonts: ["Barlow 400 normal"],
    documents: { "text-matrix": "abc" },
    dirty: false,
  };

  it("accepts two runs from one browser and GPU", () => {
    expect(checkManifests(manifest, { ...manifest, label: "b" })).toEqual({ refusals: [], notes: [] });
  });

  it("refuses runs from different Chrome builds, GPUs or kinds of run", () => {
    const { refusals } = checkManifests(manifest, { ...manifest, chrome: "146.0", gpu: "ANGLE (Intel)", kind: "text-cells" });
    expect(refusals).toEqual([
      "Chrome differs: 145.0 vs 146.0",
      "GPU differs: ANGLE (NVIDIA) vs ANGLE (Intel)",
      "kinds of run differ: capture vs text-cells",
    ]);
  });

  it("notes a changed document and uncommitted changes", () => {
    const { refusals, notes } = checkManifests(manifest, {
      ...manifest,
      label: "c",
      documents: { "text-matrix": "def" },
      dirty: true,
    });
    expect(refusals).toEqual([]);
    expect(notes).toEqual([
      "text-matrix is not the same document in both runs",
      "after (c) was captured from a tree with uncommitted changes",
    ]);
  });

  it("refuses runs whose loaded fonts differ, naming the faces", () => {
    const { refusals } = checkManifests(manifest, { ...manifest, label: "c", fonts: ["Barlow 700 normal"] });
    expect(refusals).toEqual(["the fonts loaded differ: only before: Barlow 400 normal; only after: Barlow 700 normal"]);
  });
});

describe("joinParts", () => {
  const environment = { chrome: "145.0", gpu: "ANGLE (NVIDIA)", maxTextureSize: 16384, fonts: ["Barlow 400 normal", "Barlow 700 normal"] };
  const part = (extra = {}) => ({
    environment,
    documents: { "render-reference": "abc" },
    captures: [{ file: "a.png" }],
    ...extra,
  });

  it("joins the parts of one run", () => {
    const joined = joinParts([part(), part({ documents: { "text-matrix": "def" }, regions: { "text-matrix": [] } })]);
    expect(joined).toMatchObject({
      chrome: "145.0",
      gpu: "ANGLE (NVIDIA)",
      fonts: environment.fonts,
      documents: { "render-reference": "abc", "text-matrix": "def" },
      regions: { "text-matrix": [] },
    });
    expect(joined.captures).toHaveLength(2);
  });

  it("refuses parts whose browser, GPU or loaded fonts differ", () => {
    expect(() => joinParts([part(), part({ environment: { ...environment, gpu: "ANGLE (Intel)" } })])).toThrow("disagree on gpu");
    expect(() => joinParts([part(), part({ environment: { ...environment, fonts: ["Barlow 700 normal"] } })])).toThrow(
      "disagree on the fonts loaded: only before: Barlow 400 normal",
    );
    expect(() => joinParts([])).toThrow("no results");
  });
});

describe("fontDifference", () => {
  it("names the faces each side lacks", () => {
    expect(fontDifference(["A 400 normal", "B 400 normal"], ["B 400 normal", "C 700 italic"])).toBe(
      "only before: A 400 normal; only after: C 700 italic",
    );
    expect(fontDifference(["A", "B"], ["B", "A"])).toBe("in their order");
  });
});

describe("sameBytes", () => {
  it("tells equal files from different ones", () => {
    expect(sameBytes(Buffer.from([1, 2]), Buffer.from([1, 2]))).toBe(true);
    expect(sameBytes(Buffer.from([1, 2]), Buffer.from([1, 3]))).toBe(false);
  });
});

describe("perfAgreement", () => {
  it("lists every number by its path and leaves out the samples", () => {
    expect(numericLeaves({ drag: { frameMs: 3, samples: [1, 2] }, largest: null, shows: true, count: 0 })).toEqual({
      "drag.frameMs": 3,
      count: 0,
    });
  });

  it("measures the spread of each against its median", () => {
    const rows = perfAgreement([{ a: 100, b: 0 }, { a: 110, b: 0 }, { a: 120, b: 0 }], 0.15);
    expect(rows).toEqual([
      { path: "a", values: [100, 110, 120], spread: 20 / 110, tolerance: 0.15, agrees: false },
      { path: "b", values: [0, 0, 0], spread: 0, tolerance: 0.15, agrees: true },
    ]);
    expect(perfAgreement([{ a: 100 }, { a: 110 }], 0.15)[0].agrees).toBe(true);
  });

  it("fails a measure that a run lacks, or that moves about zero", () => {
    expect(perfAgreement([{ a: 1, b: 0 }, { b: 0 }, { b: 1 }], 0.15)).toEqual([
      { path: "a", values: [1, null, null], spread: null, agrees: false },
      { path: "b", values: [0, 0, 1], spread: Infinity, tolerance: 0.15, agrees: false },
    ]);
  });

  it("allows a time under 12 ms 25%, and anything else 15%", () => {
    expect(perfTolerance("drag.frameMs", 8)).toBe(0.25);
    expect(perfTolerance("drag.frameMs", 12)).toBe(0.15);
    expect(perfTolerance("textAtFit.textures.count", 8)).toBe(0.15);
    const rows = perfAgreement([{ dragMs: 8, keyMs: 80 }, { dragMs: 9.6, keyMs: 92 }, { dragMs: 9, keyMs: 86 }]);
    expect(rows.map(({ path, tolerance, agrees }) => [path, tolerance, agrees])).toEqual([
      ["dragMs", 0.25, true],
      ["keyMs", 0.15, true],
    ]);
  });
});
