import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Wheel, type ColorResult } from '@uiw/react-color';

import { computeInlinePickerShift, computePickerPosition } from './colorPickerPosition';
import { useHistoryInteraction } from '../state/useHistoryInteraction';
import { toStoredHexColor } from '../color/hexColor';
import {
  commitHexColorInput,
  hexColorToHsla,
  hexColorToHsva,
  hslaToStoredHexColor,
  hsvaToStoredHexColor,
} from './colors';

interface ColorPickerControlProps {
  disabled?: boolean;
  inline?: boolean;
  label: string;
  mixed?: boolean;
  title?: string;
  triggerLabel?: string;
  value: string;
  onChange: (value: string) => void;
  variant?: 'default' | 'compact' | 'menu-item';
}

function clampSliderValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function ColorPickerControl({
  disabled = false,
  inline = false,
  label,
  mixed = false,
  title,
  triggerLabel,
  value,
  onChange,
  variant = 'default',
}: ColorPickerControlProps) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const storedValue = toStoredHexColor(value);
  const hsva = hexColorToHsva(storedValue);
  // A hex cannot hold the hue of a grey, black or white, or the saturation of
  // black or white, so the sliders remember the HSL they last sent. While the
  // colour is still that one, they show it in place of what the hex gives. It
  // is state, not a ref: moving the hue of a grey sends the same hex, and the
  // slider must still re-render.
  const [lastSliderColor, setLastSliderColor] = useState<{
    hex: string;
    hsla: ReturnType<typeof hexColorToHsla>;
  } | null>(null);
  const hsla =
    lastSliderColor?.hex === storedValue ? lastSliderColor.hsla : hexColorToHsla(storedValue);
  const [isOpen, setIsOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draftHex, setDraftHex] = useState(storedValue);
  // Whether the hex box was typed in since it was last committed. A mixed
  // picker shows the first item's colour, so typing that same hex is still a
  // change: it gives every selected item that colour.
  const draftHexEditedRef = useRef(false);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const { start: startInteraction } = useHistoryInteraction();

  useEffect(() => {
    setDraftHex(storedValue);
  }, [storedValue]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      // The next opening is measured where CSS puts the panel, not where it was moved to.
      setPanelStyle((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }

    // Compute position when panel opens. An inline panel is placed by CSS, beside
    // its menu item, and only moved up when a short window would cut it off.
    const btn = triggerRef.current;
    const panel = panelRef.current;
    if (!inline && btn && panel) {
      setPanelStyle(computePickerPosition(
        btn.getBoundingClientRect(),
        panel.offsetHeight,
        document.documentElement.clientWidth,
        window.innerHeight,
      ));
    } else if (inline && panel) {
      const shift = computeInlinePickerShift(panel.getBoundingClientRect(), window.innerHeight);
      setPanelStyle(shift === 0 ? {} : { transform: `translateY(${shift}px)` });
    }

    function handlePointerDown(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      if (rootRef.current?.contains(event.target)) return;
      if (panelRef.current?.contains(event.target)) return;
      setIsOpen(false);
    }

    // Escape closes the picker wherever focus is: on its button, or on the
    // page body after a click on the wheel, which takes no focus. Taken in the
    // capture phase with preventDefault, as the toolbar menus do, so the
    // canvas shortcuts leave it alone. Inside the panel its own handlers
    // close it (the hex field puts its draft back first).
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      event.preventDefault();
      setIsOpen(false);
    }

    document.addEventListener('pointerdown', handlePointerDown, true);
    // A disabled picker draws no panel even while it is open, so it takes no
    // Escape: one it took would close nothing anyone can see. It still closes
    // on an outside click, so its panel does not come back when it is enabled.
    if (!disabled) document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, disabled, inline]);

  function commitDraftHex(closeAfterCommit = false) {
    const committedValue = commitHexColorInput(draftHex, hsva.a);
    const edited = draftHexEditedRef.current;
    draftHexEditedRef.current = false;
    if (!committedValue) {
      setDraftHex(storedValue);
      if (closeAfterCommit) {
        setIsOpen(false);
      }
      return;
    }
    setDraftHex(committedValue);
    if (committedValue !== storedValue || (mixed && edited)) {
      onChange(committedValue);
    }
    if (closeAfterCommit) {
      setIsOpen(false);
    }
  }

  function handleWheelChange(color: ColorResult) {
    onChange(
      color.hsva
        ? hsvaToStoredHexColor(color.hsva)
        : toStoredHexColor(color.hexa),
    );
  }

  function updateHsla(
    channel: 'h' | 's' | 'l' | 'a',
    nextValue: number,
    bounds: { min: number; max: number },
  ) {
    const nextHsla = {
      ...hsla,
      [channel]: clampSliderValue(nextValue, bounds.min, bounds.max),
    };
    const nextHex = hslaToStoredHexColor(nextHsla);
    setLastSliderColor({ hex: nextHex, hsla: nextHsla });
    onChange(nextHex);
  }

  return (
    <div
      ref={rootRef}
      className={[
        'color-picker-control',
        variant === 'compact' ? 'color-picker-control-compact' : '',
        variant === 'menu-item' ? 'color-picker-control-menu-item' : '',
        mixed ? 'color-picker-control-mixed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onMouseEnter={variant === 'menu-item' ? () => {
        if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; }
        setIsOpen(true);
      } : undefined}
      onMouseLeave={variant === 'menu-item' ? () => {
        closeTimerRef.current = setTimeout(() => setIsOpen(false), 250);
      } : undefined}
    >
      <button
        ref={triggerRef}
        aria-controls={panelId}
        aria-expanded={isOpen}
        aria-label={label}
        title={title}
        className={
          variant === 'compact'
            ? 'color-picker-trigger color-picker-trigger-compact'
            : variant === 'menu-item'
              ? 'top-toolbar-menu-item color-picker-trigger-menu-item'
              : 'color-picker-trigger'
        }
        type="button"
        disabled={disabled}
        onClick={variant === 'menu-item' ? () => setIsOpen(true) : () => setIsOpen((open) => !open)}
      >
        <span className={variant === 'menu-item' ? 'color-picker-swatch color-picker-swatch-menu-item' : 'color-picker-swatch'} aria-hidden="true">
          <span
            className="color-picker-swatch-fill"
            style={{
              background: mixed
                ? 'linear-gradient(135deg, rgba(110, 126, 153, 0.28), rgba(12, 18, 32, 0.96))'
                : storedValue,
            }}
          />
        </span>
        {variant === 'compact' ? (
          <span className="color-picker-trigger-caret" aria-hidden="true" />
        ) : variant === 'menu-item' ? (
          <>
            <span>{triggerLabel ?? label}</span>
            <span className="color-picker-submenu-arrow" aria-hidden="true" />
          </>
        ) : (
          <span className="color-picker-trigger-copy">
            <span className="color-picker-trigger-label">{label}</span>
            <span className="color-picker-trigger-value">
              {mixed ? 'Mixed' : storedValue}
            </span>
          </span>
        )}
      </button>

      {isOpen && !disabled
        ? (() => {
            const panelClassName = [
              'properties-panel color-picker-panel',
              variant === 'compact' ? 'color-picker-panel-compact' : '',
              inline ? 'color-picker-panel-inline' : '',
            ].filter(Boolean).join(' ');

            const panelContent = (
              <div
                ref={panelRef}
                className={panelClassName}
                id={panelId}
                style={panelStyle}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setIsOpen(false);
                  }
                }}
              >
                <div
                  className="color-picker-wheel"
                  onPointerDown={startInteraction}
                >
                  <Wheel
                    color={hsva}
                    onChange={handleWheelChange}
                    width={216}
                    height={216}
                  />
                </div>

                <label className="color-picker-field">
                  <span>{label} hex</span>
                  <input
                    aria-label={`${label} hex`}
                    spellCheck={false}
                    type="text"
                    value={draftHex}
                    onBlur={() => commitDraftHex(true)}
                    onChange={(event) => {
                      draftHexEditedRef.current = true;
                      setDraftHex(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitDraftHex(true);
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        draftHexEditedRef.current = false;
                        setDraftHex(storedValue);
                        setIsOpen(false);
                      }
                    }}
                  />
                </label>

                <label className="color-picker-field">
                  <span>{label} hue</span>
                  <div className="color-picker-slider-row">
                    <input
                      aria-label={`${label} hue`}
                      max={360}
                      min={0}
                      step={1}
                      type="range"
                      value={Math.round(hsla.h)}
                      onPointerDown={startInteraction}
                      onChange={(event) =>
                        updateHsla('h', Number(event.target.value), {
                          min: 0,
                          max: 360,
                        })
                      }
                    />
                    <output>{Math.round(hsla.h)}deg</output>
                  </div>
                </label>

                <label className="color-picker-field">
                  <span>{label} saturation</span>
                  <div className="color-picker-slider-row">
                    <input
                      aria-label={`${label} saturation`}
                      max={100}
                      min={0}
                      step={1}
                      type="range"
                      value={Math.round(hsla.s)}
                      onPointerDown={startInteraction}
                      onChange={(event) =>
                        updateHsla('s', Number(event.target.value), {
                          min: 0,
                          max: 100,
                        })
                      }
                    />
                    <output>{Math.round(hsla.s)}%</output>
                  </div>
                </label>

                <label className="color-picker-field">
                  <span>{label} lightness</span>
                  <div className="color-picker-slider-row">
                    <input
                      aria-label={`${label} lightness`}
                      max={100}
                      min={0}
                      step={1}
                      type="range"
                      value={Math.round(hsla.l)}
                      onPointerDown={startInteraction}
                      onChange={(event) =>
                        updateHsla('l', Number(event.target.value), {
                          min: 0,
                          max: 100,
                        })
                      }
                    />
                    <output>{Math.round(hsla.l)}%</output>
                  </div>
                </label>

                <label className="color-picker-field">
                  <span>{label} alpha</span>
                  <div className="color-picker-slider-row">
                    <input
                      aria-label={`${label} alpha`}
                      max={100}
                      min={0}
                      step={1}
                      type="range"
                      value={Math.round(hsva.a * 100)}
                      onPointerDown={startInteraction}
                      onChange={(event) =>
                        updateHsla('a', Number(event.target.value) / 100, {
                          min: 0,
                          max: 1,
                        })
                      }
                    />
                    <output>{Math.round(hsva.a * 100)}%</output>
                  </div>
                </label>
              </div>
            );

            return inline ? panelContent : createPortal(panelContent, document.body);
          })()
        : null}
    </div>
  );
}
