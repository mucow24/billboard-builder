/**
 * The largest count a generator's count field accepts (bands, rays, shapes,
 * zigzag lines, grid lines). Typing a count far past the slider is how the
 * generators are used, and counts in the thousands are normal, so the limit
 * sits well above any count typed on purpose. It is there only for a slip
 * such as 1e8: every generator draws synchronously on the main thread, one
 * pass per counted thing, so that count would freeze the tab, and the
 * autosaved canvas would freeze it again on every reload. A count near the
 * limit can still take seconds to draw.
 */
export const MAX_GENERATOR_COUNT = 1_000_000;
