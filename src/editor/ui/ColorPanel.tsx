import { Wheel, type ColorResult } from '@uiw/react-color';

import type { hexColorToHsla, hexColorToHsva } from './colors';

type Hsla = ReturnType<typeof hexColorToHsla>;
type Channel = keyof Hsla;

/** The four sliders, in order: hue, saturation and lightness from the HSL, alpha as a percentage. */
const SLIDERS: ReadonlyArray<{ channel: Channel; name: string; max: number; unit: string }> = [
  { channel: 'h', name: 'hue', max: 360, unit: 'deg' },
  { channel: 's', name: 'saturation', max: 100, unit: '%' },
  { channel: 'l', name: 'lightness', max: 100, unit: '%' },
  { channel: 'a', name: 'alpha', max: 100, unit: '%' },
];

interface ColorPanelProps {
  label: string;
  hsva: ReturnType<typeof hexColorToHsva>;
  /** The HSL the sliders show, which may remember a hue the hex cannot hold. */
  hsla: Hsla;
  draftHex: string;
  onDraftHexChange: (text: string) => void;
  /** The hex box was left: what was typed in it is committed. */
  onHexBlur: () => void;
  /** Enter in the hex box: commits it and closes the panel. */
  onHexEnter: () => void;
  onWheelChange: (color: ColorResult) => void;
  /** A slider moved: alpha as a fraction, the others as shown. */
  onSlide: (channel: Channel, value: number) => void;
  /** A press on the wheel or a slider: one undo step for the whole drag. */
  onPressStart: () => void;
}

/**
 * The body of a colour picker's panel: the wheel, the hex box and the
 * sliders. The wheel is no Tab stop of the panel (`ColorPickerControl` names
 * the inputs as its stops): it takes no keys, so the hex box and the sliders
 * are the keyboard's way.
 */
export function ColorPanel({
  label,
  hsva,
  hsla,
  draftHex,
  onDraftHexChange,
  onHexBlur,
  onHexEnter,
  onWheelChange,
  onSlide,
  onPressStart,
}: ColorPanelProps) {
  return (
    <>
      <div className="color-picker-wheel" onPointerDown={onPressStart}>
        <Wheel color={hsva} onChange={onWheelChange} width={216} height={216} />
      </div>

      <label className="color-picker-field">
        <span>{label} hex</span>
        <input
          aria-label={`${label} hex`}
          spellCheck={false}
          type="text"
          value={draftHex}
          onBlur={onHexBlur}
          onChange={(event) => onDraftHexChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              onHexEnter();
            }
          }}
        />
      </label>

      {SLIDERS.map(({ channel, name, max, unit }) => {
        const value = Math.round(channel === 'a' ? hsva.a * 100 : hsla[channel]);
        return (
          <label key={channel} className="color-picker-field">
            <span>
              {label} {name}
            </span>
            <div className="color-picker-slider-row">
              <input
                aria-label={`${label} ${name}`}
                max={max}
                min={0}
                step={1}
                type="range"
                value={value}
                onPointerDown={onPressStart}
                onChange={(event) =>
                  onSlide(channel, channel === 'a' ? Number(event.target.value) / 100 : Number(event.target.value))
                }
              />
              <output>
                {value}
                {unit}
              </output>
            </div>
          </label>
        );
      })}
    </>
  );
}
