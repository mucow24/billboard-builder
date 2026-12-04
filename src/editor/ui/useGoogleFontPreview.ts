import { useEffect, useState } from 'react';

import { loadGoogleFontPreview } from '../fonts/googleFonts/googleFontPreview';
import type { GoogleFontFamily } from '../fonts/googleFonts/googleFontsApi';
import type { GoogleFontVariant } from '../fonts/googleFonts/googleFontVariants';

/**
 * The CSS font family that previews `family`, once it has loaded; null until
 * then, and for good when it cannot be had. `text` is what will be shown in it.
 * Nothing is asked for until `delayMs` have passed, nor at all if the preview is
 * no longer wanted by then.
 */
export function useGoogleFontPreview(
  id: string,
  family: GoogleFontFamily,
  variants: readonly GoogleFontVariant[],
  text: string,
  asRegular: boolean,
  delayMs: number,
) {
  const [loaded, setLoaded] = useState<{ id: string; cssFamily: string } | null>(null);

  useEffect(() => {
    let wanted = true;
    const timer = window.setTimeout(() => {
      loadGoogleFontPreview({ id, family: family.family, variants, text, asRegular }).then(
        (preview) => {
          if (wanted) {
            setLoaded({ id, cssFamily: preview.cssFamily });
          }
        },
        () => {
          // No preview: the text stays in the dialog's own font.
        },
      );
    }, delayMs);
    return () => {
      wanted = false;
      window.clearTimeout(timer);
    };
    // `variants` is the family's own list or a part of it: the id says which.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, family, text, asRegular, delayMs]);

  return loaded?.id === id ? loaded.cssFamily : null;
}

/** The style that sets text in a preview's family, once it has loaded. */
export function previewStyle(cssFamily: string | null) {
  return cssFamily ? { fontFamily: `${JSON.stringify(cssFamily)}, sans-serif` } : undefined;
}
