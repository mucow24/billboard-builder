import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';

import type { ColorResult } from '@uiw/react-color';

import { ColorPanel } from './ColorPanel';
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
import { PopoverPortal } from './popover/PopoverPortal';
import { useHoverItem } from './popover/useHoverIntent';
import { usePopover } from './popover/usePopover';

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

/** The panel's Tab stops: the hex box and the sliders, not the wheel. */
const PANEL_STOPS = 'input';

const SLIDER_BOUNDS = { h: 360, s: 100, l: 100, a: 1 };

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
  // The menu item opens on hover, as one of its menu's hover group; the others on a click.
  const opensOnHover = variant === 'menu-item';
  const hoverItem = useHoverItem(label, panelRef);
  const [isOpenByClick, setIsOpenByClick] = useState(false);
  const isOpen = opensOnHover ? hoverItem.isOpen : isOpenByClick;
  const close = opensOnHover ? hoverItem.close : () => setIsOpenByClick(false);
  const [draftHex, setDraftHex] = useState(storedValue);
  // Whether the hex box was typed in since it was last committed. A mixed
  // picker shows the first item's colour, so typing that same hex is still a
  // change: it gives every selected item that colour.
  const draftHexEditedRef = useRef(false);
  // Opened from the keyboard: the hex box takes the focus.
  const focusHexOnOpenRef = useRef(false);
  const { start: startInteraction } = useHistoryInteraction();

  const popover = usePopover({
    isOpen,
    close,
    triggerRef,
    anchorRef: rootRef,
    panelRef,
    disabled,
    // Escape puts back what was typed in the hex box; its blur then commits nothing.
    beforeEscape: () => {
      draftHexEditedRef.current = false;
      setDraftHex(storedValue);
    },
    // After a press on the wheel the focus is on the body: Escape leaves it there.
    focusesTriggerOnlyFromInside: true,
    stops: PANEL_STOPS,
  });

  useEffect(() => {
    setDraftHex(storedValue);
  }, [storedValue]);

  useLayoutEffect(() => {
    if (isOpen && focusHexOnOpenRef.current) {
      focusHexOnOpenRef.current = false;
      panelRef.current?.querySelector<HTMLElement>(PANEL_STOPS)?.focus();
    }
  }, [isOpen]);

  /**
   * A portaled panel opens below its trigger, or beside it in a short window.
   * An inline panel is placed by CSS, beside its menu item, and only moved up
   * when a short window would cut it off.
   */
  function placePanel(panel: HTMLElement) {
    const trigger = triggerRef.current;
    if (inline) {
      panel.style.transform = '';
      const shift = computeInlinePickerShift(panel.getBoundingClientRect(), window.innerHeight);
      panel.style.transform = shift === 0 ? '' : `translateY(${shift}px)`;
    } else if (trigger) {
      const { top, right } = computePickerPosition(
        trigger.getBoundingClientRect(),
        panel.offsetHeight,
        document.documentElement.clientWidth,
        window.innerHeight,
      );
      panel.style.top = `${top}px`;
      panel.style.right = `${right}px`;
    }
  }

  function commitDraftHex() {
    const committedValue = commitHexColorInput(draftHex, hsva.a);
    const edited = draftHexEditedRef.current;
    draftHexEditedRef.current = false;
    if (!committedValue) {
      setDraftHex(storedValue);
      return;
    }
    setDraftHex(committedValue);
    if (committedValue !== storedValue || (mixed && edited)) {
      onChange(committedValue);
    }
  }

  function handleWheelChange(color: ColorResult) {
    onChange(color.hsva ? hsvaToStoredHexColor(color.hsva) : toStoredHexColor(color.hexa));
  }

  function updateHsla(channel: keyof typeof SLIDER_BOUNDS, nextValue: number) {
    const nextHsla = { ...hsla, [channel]: Math.max(0, Math.min(SLIDER_BOUNDS[channel], nextValue)) };
    const nextHex = hslaToStoredHexColor(nextHsla);
    setLastSliderColor({ hex: nextHex, hsla: nextHsla });
    onChange(nextHex);
  }

  function handleTriggerClick(event: MouseEvent<HTMLButtonElement>) {
    // Enter or Space on the button gives a click of detail 0: the hex box takes the focus.
    const byKeyboard = event.detail === 0;
    if (opensOnHover) {
      // A click only opens the menu item's panel; it never closes it.
      if (byKeyboard && isOpen) {
        panelRef.current?.querySelector<HTMLElement>(PANEL_STOPS)?.focus();
        return;
      }
      focusHexOnOpenRef.current = byKeyboard;
      hoverItem.open();
      return;
    }
    focusHexOnOpenRef.current = byKeyboard && !isOpen;
    setIsOpenByClick(!isOpen);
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
      {...(opensOnHover ? hoverItem.hoverProps : {})}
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
        onClick={handleTriggerClick}
        onKeyDown={popover.handleTriggerKeyDown}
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

      {/* A disabled picker draws no panel, even while it is open. */}
      {isOpen && !disabled ? (
        <PopoverPortal panelRef={panelRef} place={placePanel} inPlace={inline}>
          <div
            ref={panelRef}
            className={[
              'properties-panel color-picker-panel',
              variant === 'compact' ? 'color-picker-panel-compact' : '',
              inline ? 'color-picker-panel-inline' : '',
            ].filter(Boolean).join(' ')}
            id={panelId}
            // Keys on the wheel, which takes the focus but no keys, are not the canvas's.
            data-editor-interactive="true"
            onKeyDown={popover.handlePanelKeyDown}
          >
            <ColorPanel
              label={label}
              hsva={hsva}
              hsla={hsla}
              draftHex={draftHex}
              onDraftHexChange={(text) => {
                draftHexEditedRef.current = true;
                setDraftHex(text);
              }}
              // Leaving the hex box commits what was typed; the panel stays open.
              onHexBlur={() => {
                if (draftHexEditedRef.current) {
                  commitDraftHex();
                }
              }}
              onHexEnter={() => {
                commitDraftHex();
                popover.closeToTrigger();
              }}
              onWheelChange={handleWheelChange}
              onSlide={updateHsla}
              onPressStart={startInteraction}
            />
          </div>
        </PopoverPortal>
      ) : null}
    </div>
  );
}
