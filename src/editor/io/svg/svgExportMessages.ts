import type { OutlineUnavailableReason } from '../../text/types';
import type { SvgExportWarning } from './svgExportTypes';

/** How many layers a sentence names before it counts the rest. */
const MAX_NAMED_LAYERS = 4;

/**
 * Why an SVG export was refused, for the error banner: one sentence per reason
 * among `warnings`, naming the layers it applies to and what to do about it.
 * The PNG export draws what the canvas draws, so it is offered as the way out.
 */
export function formatSvgExportWarnings(warnings: readonly SvgExportWarning[]): string {
  const byReason = new Map<OutlineUnavailableReason, TextWarning[]>();
  const generators: string[] = [];
  for (const warning of warnings) {
    if (warning.kind === 'unrasterizable-generator') {
      generators.push(`“${warning.itemName}”`);
      continue;
    }
    const group = byReason.get(warning.reason) ?? [];
    if (!group.some((other) => other.itemId === warning.itemId && other.fontFamily === warning.fontFamily)) {
      group.push(warning);
    }
    byReason.set(warning.reason, group);
  }
  const sentences = [...byReason].map(([reason, group]) => reasonSentence(reason, group));
  if (generators.length > 0) sentences.push(generatorSentence(generators));
  return `Can't export to SVG. ${sentences.join(' ')} You can still export as PNG.`;
}

type TextWarning = Extract<SvgExportWarning, { kind: 'unvectorizable-text' }>;

/** For the generator layers whose picture the browser could not draw (B87). */
function generatorSentence(names: readonly string[]): string {
  return names.length === 1
    ? `The picture of ${nameList(names)} could not be drawn: the browser may be short of memory, so close other tabs and export again.`
    : `The pictures of ${nameList(names)} could not be drawn: the browser may be short of memory, so close other tabs and export again.`;
}

function reasonSentence(reason: OutlineUnavailableReason, warnings: readonly TextWarning[]): string {
  const layers = layerList(warnings);
  const one = warnings.length === 1;
  switch (reason) {
    case 'system-font':
      return one
        ? `${layers} uses a system font, which cannot be put into an SVG: switch it to a bundled or uploaded font.`
        : `${layers} use system fonts, which cannot be put into an SVG: switch them to bundled or uploaded fonts.`;
    case 'no-bytes':
      return one
        ? `The font file of ${layers} could not be loaded: export again to try once more, or switch to another font.`
        : `The font files of ${layers} could not be loaded: export again to try once more, or switch to other fonts.`;
    case 'parse-failed':
      return one
        ? `The font file of ${layers} could not be read: switch it to another font.`
        : `The font files of ${layers} could not be read: switch them to other fonts.`;
    case 'font-missing':
      return one
        ? `The font of ${layers} did not load in this session: reload the page or upload the font again, or switch to another font.`
        : `The fonts of ${layers} did not load in this session: reload the page or upload the fonts again, or switch to other fonts.`;
    case 'fallback-unavailable':
      return one
        ? `${layers} has characters only the emoji font can draw, and it did not load: reload the page, or take those characters out.`
        : `${layers} have characters only the emoji font can draw, and it did not load: reload the page, or take those characters out.`;
    case 'right-to-left':
      return one
        ? `${layers} has right-to-left text, which SVG export cannot lay out yet: take it out of the layer.`
        : `${layers} have right-to-left text, which SVG export cannot lay out yet: take it out of the layers.`;
    case 'cursive-attachment':
      return one
        ? `${layers} is set in a font that joins its characters, which SVG export cannot draw yet: switch it to another font.`
        : `${layers} are set in fonts that join their characters, which SVG export cannot draw yet: switch them to other fonts.`;
    case 'missing-glyphs':
      return one
        ? `${layers} has characters its font has no glyph for: switch to a font that has them, or take them out.`
        : `${layers} have characters their fonts have no glyph for: switch to fonts that have them, or take them out.`;
    // It is one download for every text, so the layers are not named.
    case 'shaper-unavailable':
      return 'The text shaper SVG export needs could not be loaded: check your connection and export again.';
    case 'shaper-needs-reload':
      return 'The text shaper SVG export needs could not be loaded: check your connection and reload the page.';
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

/** “Headline” (Arial), “Tagline” (Impact) and 2 more layers. */
function layerList(warnings: readonly TextWarning[]): string {
  return nameList(warnings.map((warning) => `“${warning.itemName}” (${warning.fontFamily})`));
}

/** “A”, “B” and 2 more layers. */
function nameList(names: readonly string[]): string {
  if (names.length > MAX_NAMED_LAYERS) {
    const rest = names.length - (MAX_NAMED_LAYERS - 1);
    return `${names.slice(0, MAX_NAMED_LAYERS - 1).join(', ')} and ${rest} more layers`;
  }
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
