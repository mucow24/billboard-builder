/**
 * The largest count a generator's count field accepts (bands, rays, shapes,
 * zigzag lines, grid lines). Every generator draws synchronously on the main
 * thread, one pass per counted thing, so an unbounded typed count, such as
 * 1e8, would freeze the tab, and the autosaved canvas would freeze it again
 * on every reload.
 */
export const MAX_GENERATOR_COUNT = 1000;
