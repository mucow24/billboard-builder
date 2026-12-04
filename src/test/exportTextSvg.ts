// Apart from svgExportFakes.ts, which a mock factory imports: this one imports
// the exporter, and with it the modules such tests mock.
import { createDefaultProjectDocument, createTextItem } from '../editor/document/documentDefaults';
import type { TextCanvasItem } from '../editor/document/documentTypes';
import { documentToSvg } from '../editor/io/svg/documentToSvg';
import type {
  FallbackOutline,
  OutlineFont,
  SyntheticFontStyle,
  TextMeasurer,
} from '../editor/io/svg/svgExportTypes';
import { fakeMeasurer, fakeOutlineFont, makeSvgDeps } from './svgExportFakes';

/** What `exportTextSvg` exports a text layer with; each is the fake one where left out. */
export interface TextExportOptions {
  /** The layer's own outline font. */
  font?: OutlineFont;
  synthetic?: SyntheticFontStyle;
  fallback?: FallbackOutline;
  measurer?: TextMeasurer;
}

/**
 * The SVG of a document holding one text layer, `item` over `createTextItem`'s
 * defaults, exported with the fakes of `svgExportFakes.ts` and the outline font
 * of `options`.
 */
export function exportTextSvg(item: Partial<TextCanvasItem>, options: TextExportOptions = {}): string {
  const { font = fakeOutlineFont, synthetic, fallback, measurer = fakeMeasurer } = options;
  return documentToSvg(
    { ...createDefaultProjectDocument(), nodes: [createTextItem(item)] },
    makeSvgDeps({
      measurer,
      fontOutlines: {
        getOutlineFont: () => ({
          ok: true,
          font,
          ...(synthetic ? { synthetic } : {}),
          ...(fallback ? { fallback } : {}),
        }),
      },
    }),
  ).svg;
}
