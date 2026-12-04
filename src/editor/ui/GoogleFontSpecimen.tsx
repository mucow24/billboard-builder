import type { GoogleFontFamily } from '../fonts/googleFonts/googleFontsApi';
import { describeGoogleFontVariant } from '../fonts/googleFonts/googleFontVariants';
import { previewStyle, useGoogleFontPreview } from './useGoogleFontPreview';

/** The line each style of the picked family is shown in. */
const SPECIMEN_LINE = 'Sphinx of black quartz, judge my vow';
/** What a family of a single style is shown in: it has the room for the digits too. */
const SPECIMEN_TEXT = `${SPECIMEN_LINE} 0123456789`;

interface SpecimenProps {
  /** The styles that cannot be added, because a bundled font has their name. */
  bundledKeys: ReadonlySet<string>;
  checkedKeys: ReadonlySet<string>;
  disabled: boolean;
  family: GoogleFontFamily;
  onToggle: (key: string) => void;
}

/** The picked family: a line of text in each of its styles, each with a box to leave it out. */
export function GoogleFontSpecimen({ bundledKeys, checkedKeys, disabled, family, onToggle }: SpecimenProps) {
  const cssFamily = useGoogleFontPreview(
    `specimen:${family.family}`,
    family,
    family.variants,
    SPECIMEN_TEXT,
    false,
    0,
  );
  const single = family.variants.length === 1;

  return (
    <div
      className={single ? 'google-font-specimen single' : 'google-font-specimen'}
      data-preview-ready={cssFamily !== null}
      data-testid="google-font-specimen"
    >
      {family.variants.map((variant) => {
        const label = describeGoogleFontVariant(variant);
        const sample = (
          <span
            className="google-font-specimen-sample"
            style={{
              ...previewStyle(cssFamily),
              fontStyle: variant.italic ? 'italic' : 'normal',
              fontWeight: variant.weight,
            }}
          >
            {single ? SPECIMEN_TEXT : SPECIMEN_LINE}
          </span>
        );

        if (single) {
          return (
            <div key={variant.key} className="google-font-specimen-row">
              {sample}
            </div>
          );
        }
        const bundled = bundledKeys.has(variant.key);
        return (
          <label
            key={variant.key}
            className={bundled ? 'google-font-specimen-row bundled' : 'google-font-specimen-row'}
            title={bundled ? 'Already a bundled font' : undefined}
          >
            <input
              type="checkbox"
              checked={checkedKeys.has(variant.key)}
              disabled={disabled || bundled}
              onChange={() => onToggle(variant.key)}
            />
            <span className="google-font-specimen-label">{label}</span>
            {sample}
          </label>
        );
      })}
    </div>
  );
}
