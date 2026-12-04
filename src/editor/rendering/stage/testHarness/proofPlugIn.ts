/**
 * The plug-in rasteriser of the proof kit's text-cells command
 * (`npm run proof:text-cells -- --ours <module>`, see docs/proof-kit.md).
 *
 * In every build this module exports nothing usable, and `exportCapture`
 * falls back to Pixi's generator. The text-cells command builds the page with
 * `BB_PROOF_OURS_MODULE` set to the plug-in's path, and then the build loads
 * this module as a re-export of the plug-in (`proofPlugIn` in
 * vite.config.ts). The plug-in is so bundled with the page, not beside it:
 * whatever it imports from `src/` (the font registry, Pixi, the text layout)
 * is the page's one copy, in the state the page left it.
 */
import type { TextCellRasteriser } from './textCellRaster';

/** The plug-in's `rasteriseTextCell`; undefined when the build has none. */
export const rasteriseTextCell: TextCellRasteriser | undefined = undefined;

/** The plug-in's path from the checkout's root, for the report. */
export const plugInName: string | undefined = undefined;
