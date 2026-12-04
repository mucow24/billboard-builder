// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  captureKey,
  checkManifests,
  clampRect,
  comparePictures,
  differenceImage,
  premultiply,
  rectInCapture,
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

  it("notes a changed document, different fonts and uncommitted changes", () => {
    const { refusals, notes } = checkManifests(manifest, {
      ...manifest,
      label: "c",
      fonts: [],
      documents: { "text-matrix": "def" },
      dirty: true,
    });
    expect(refusals).toEqual([]);
    expect(notes).toEqual([
      "the fonts loaded differ",
      "text-matrix is not the same document in both runs",
      "after (c) was captured from a tree with uncommitted changes",
    ]);
  });
});

describe("sameBytes", () => {
  it("tells equal files from different ones", () => {
    expect(sameBytes(Buffer.from([1, 2]), Buffer.from([1, 2]))).toBe(true);
    expect(sameBytes(Buffer.from([1, 2]), Buffer.from([1, 3]))).toBe(false);
  });
});
