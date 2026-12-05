// @vitest-environment node
import { describe, expect, it } from "vitest";

import { STALL_MARGIN_MS, VSYNC_MS, stallMs } from "../e2e/proof/frameStalls.ts";

describe("the performance probe's whole wait", () => {
  it("counts nothing for ordinary frames, a little late ones included", () => {
    expect(stallMs([16.7, 17.4, 18.1, 19.6, VSYNC_MS + STALL_MARGIN_MS])).toBe(0);
  });

  it("counts what each longer gap adds beyond one frame, added up", () => {
    expect(stallMs([17, 100, 18, 50])).toBeCloseTo(100 - VSYNC_MS + (50 - VSYNC_MS), 9);
  });

  it("counts nothing for no frames", () => {
    expect(stallMs([])).toBe(0);
  });
});
