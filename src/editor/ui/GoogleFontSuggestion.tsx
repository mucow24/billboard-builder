import { useMemo } from 'react';

import type { GoogleFontFamily } from '../fonts/googleFonts/googleFontsApi';
import { previewStyle, useGoogleFontPreview } from './useGoogleFontPreview';

/**
 * How long a suggestion must stay in the list before its typeface is fetched:
 * while a name is being typed, the suggestions of each letter come and go.
 */
const SUGGESTION_PREVIEW_DELAY_MS = 150;

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  'sans-serif': 'Sans serif',
  serif: 'Serif',
  display: 'Display',
  handwriting: 'Handwriting',
  monospace: 'Monospace',
};

function describeFamily(family: GoogleFontFamily, alreadyImported: boolean) {
  const parts = [CATEGORY_LABELS[family.category] ?? family.category];
  if (alreadyImported) {
    parts.push('in your fonts');
  } else if (family.variants.length > 1) {
    parts.push(`${family.variants.length} styles`);
  }
  return parts.filter(Boolean).join(' · ');
}

interface SuggestionProps {
  active: boolean;
  alreadyImported: boolean;
  family: GoogleFontFamily;
  id: string;
  onHover: () => void;
  onPick: () => void;
}

/** One suggested family, its name set in the family itself. */
export function GoogleFontSuggestion({ active, alreadyImported, family, id, onHover, onPick }: SuggestionProps) {
  // A family without a regular style is shown in the first style it has.
  const variant =
    family.variants.find((entry) => entry.weight === 400 && !entry.italic) ?? family.variants[0];
  const previewVariants = useMemo(() => [variant], [variant]);
  const cssFamily = useGoogleFontPreview(
    `name:${family.family}`,
    family,
    previewVariants,
    family.family,
    true,
    SUGGESTION_PREVIEW_DELAY_MS,
  );

  return (
    <div
      id={id}
      aria-selected={active}
      className={active ? 'google-font-suggestion active' : 'google-font-suggestion'}
      data-preview-ready={cssFamily !== null}
      role="option"
      // Keeps the focus in the text box, so that typing carries on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
      onPointerMove={onHover}
    >
      <span className="google-font-suggestion-name" style={previewStyle(cssFamily)}>
        {family.family}
      </span>
      <span className="google-font-suggestion-detail">
        {describeFamily(family, alreadyImported)}
      </span>
    </div>
  );
}
