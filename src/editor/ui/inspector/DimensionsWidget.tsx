import { BareNumberInput } from './inspectorControls';
import type { DimensionAction } from './selectionInspectorModel';

interface DimensionsWidgetProps {
  disabled: boolean;
  width: number;
  widthMixed: boolean;
  height: number;
  heightMixed: boolean;
  scaleX: number;
  scaleXMixed: boolean;
  scaleY: number;
  scaleYMixed: boolean;
  locked: boolean;
  lockedMixed: boolean;
  // Every selected item is an image: the chain is then their
  // "Preserve aspect ratio" setting, and its tooltip says so.
  imagesOnly: boolean;
  originalSize: { width: number; height: number } | null;
  onCommit: (action: DimensionAction) => void;
}

export function DimensionsWidget({
  disabled,
  width,
  widthMixed,
  height,
  heightMixed,
  scaleX,
  scaleXMixed,
  scaleY,
  scaleYMixed,
  locked,
  lockedMixed,
  imagesOnly,
  originalSize,
  onCommit,
}: DimensionsWidgetProps) {
  const widthPct = scaleXMixed ? null : Math.round((scaleX || 1) * 100);
  const heightPct = scaleYMixed ? null : Math.round((scaleY || 1) * 100);

  return (
    <div className="dimensions-widget">
      <span className="dimensions-widget-label" title="Width in pixels.">W:</span>
      <BareNumberInput
        disabled={disabled}
        digits={1}
        label="Width"
        min={1}
        mixed={widthMixed}
        value={widthMixed ? null : width}
        onChange={(value) => onCommit({ kind: 'absWidth', value })}
      />
      <div
        className="dimensions-widget-pct-cell"
        title="Width as a percentage scale. 100 is the unscaled width."
      >
        <BareNumberInput
          disabled={disabled}
          digits={0}
          integer
          label="Width %"
          min={1}
          step={1}
          value={widthPct}
          onChange={(value) => onCommit({ kind: 'pctWidth', value })}
        />
        <span className="dimensions-widget-pct-label" aria-hidden="true">%</span>
      </div>

      <span className="dimensions-widget-bracket" aria-hidden="true" />

      <button
        type="button"
        aria-label="Lock aspect ratio"
        title={
          imagesOnly
            ? 'When locked, the image keeps its proportions however it is resized. This is the same setting as "Preserve aspect ratio".'
            : 'When locked, changing the width or height here changes the other to keep the same proportions.'
        }
        aria-pressed={lockedMixed ? 'mixed' : locked}
        className={[
          'dimensions-widget-lock',
          locked && !lockedMixed ? 'active' : '',
          lockedMixed ? 'mixed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onClick={() => onCommit({ kind: 'setLock', value: lockedMixed ? true : !locked })}
      >
        <span aria-hidden="true">{locked && !lockedMixed ? '🔒' : '🔓'}</span>
      </button>

      <span className="dimensions-widget-label" title="Height in pixels.">H:</span>
      <BareNumberInput
        disabled={disabled}
        digits={1}
        label="Height"
        min={1}
        mixed={heightMixed}
        value={heightMixed ? null : height}
        onChange={(value) => onCommit({ kind: 'absHeight', value })}
      />
      <div
        className="dimensions-widget-pct-cell"
        title="Height as a percentage scale. 100 is the unscaled height."
      >
        <BareNumberInput
          disabled={disabled}
          digits={0}
          integer
          label="Height %"
          min={1}
          step={1}
          value={heightPct}
          onChange={(value) => onCommit({ kind: 'pctHeight', value })}
        />
        <span className="dimensions-widget-pct-label" aria-hidden="true">%</span>
      </div>

      {originalSize !== null && (
        <button
          type="button"
          className="dimensions-widget-reset"
          title="Return the image to its original pixel size and undo any cropping."
          disabled={disabled}
          onClick={() => onCommit({ kind: 'resetOriginal' })}
        >
          Reset to original size
        </button>
      )}
    </div>
  );
}
