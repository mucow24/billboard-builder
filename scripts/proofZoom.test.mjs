// @vitest-environment node
import { describe, expect, it } from "vitest";

import { ZOOM_TOLERANCE, zoomsMatch } from "../e2e/proof/zoomMatch.ts";

describe("the proof kit's zoom wait", () => {
  it("takes a zoom a float's error away as the one asked for", () => {
    expect(zoomsMatch(0.24999999254941963, 0.25)).toBe(true);
    expect(zoomsMatch(0.25, 0.25)).toBe(true);
  });

  it("does not take another zoom", () => {
    expect(zoomsMatch(0.25 + 2 * ZOOM_TOLERANCE, 0.25)).toBe(false);
    expect(zoomsMatch(0.5, 0.25)).toBe(false);
  });
});
