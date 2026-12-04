/**
 * The name of the emoji fallback's family (see src/editor/fonts/emojiFallback.ts),
 * in a file of its own so that the document's code can name it without
 * reaching the font registrations.
 */
export const EMOJI_FALLBACK_FAMILY = 'Noto Emoji';

/** Whether `family` names the emoji fallback. The browser matches family names without regard to case. */
export function isEmojiFallbackFamily(family: string): boolean {
  return family.trim().toLowerCase() === EMOJI_FALLBACK_FAMILY.toLowerCase();
}
