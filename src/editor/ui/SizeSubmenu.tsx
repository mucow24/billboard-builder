import { useEffect, useRef, useState } from 'react';

import { CANVAS_PRESETS, MAX_CANVAS_DIMENSION } from '../document/documentDefaults';
import type { CanvasSize } from '../document/documentTypes';
import { useHistoryInteraction } from '../state/useHistoryInteraction';
import { ToolbarMenuAction } from './ToolbarPrimitives';
import { ToolbarSubmenu } from './ToolbarSubmenu';
import { useWheelStep } from './useWheelStep';

interface CanvasSizeInputProps {
  label: string;
  onChange: (value: number) => void;
  value: number;
}

/**
 * One of the two custom size boxes. It is a component of its own so that its
 * wheel listener is attached when the box mounts, which is when the Size
 * flyout opens, not when the menu around it first renders.
 *
 * A typed size goes to the canvas as typed; the document rounds it to whole
 * pixels and caps it at `MAX_CANVAS_DIMENSION`, and the box shows the result.
 */
function CanvasSizeInput({ label, onChange, value }: CanvasSizeInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // The box shows what is typed, so it can be empty (or hold a 0) while a new
  // size is typed; only a size of at least 1 reaches the canvas. Leaving the
  // box puts the canvas size back in it.
  const [draft, setDraft] = useState(String(value));
  useWheelStep(inputRef, {
    digits: 0,
    integer: true,
    min: 1,
    max: MAX_CANVAS_DIMENSION,
    step: 1,
    onStep: (next) => {
      setDraft(String(next));
      onChange(next);
    },
  });
  // The canvas follows each keystroke, but one typed size is one undo step:
  // the first size sent opens a history interaction, and leaving the box or
  // pressing Enter closes it. Ctrl+Z in the box is the browser's own undo of
  // the typing (the canvas shortcuts leave text fields alone), which stays
  // inside the same step.
  const { start: startTyping, end: endTyping } = useHistoryInteraction();

  useEffect(() => {
    setDraft((current) => (current !== '' && Number(current) === value ? current : String(value)));
  }, [value]);

  return (
    <input
      ref={inputRef}
      className="top-toolbar-field top-toolbar-size-menu-input"
      aria-label={label}
      type="number"
      min={1}
      max={MAX_CANVAS_DIMENSION}
      value={draft}
      onBlur={() => {
        setDraft(String(value));
        endTyping();
      }}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        const size = Number(text);
        if (text !== '' && Number.isFinite(size) && size >= 1) {
          startTyping();
          onChange(size);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') endTyping();
      }}
    />
  );
}

interface SizeSubmenuProps {
  canvas: CanvasSize;
  onCanvasSizeChange: (canvas: CanvasSize) => void;
}

/** Canvas > Size: the presets, and two boxes for a custom size. */
export function SizeSubmenu({ canvas, onCanvasSizeChange }: SizeSubmenuProps) {
  // A custom size typed equal to a preset's is that preset (B84).
  const selectedPresetId =
    canvas.presetId ??
    CANVAS_PRESETS.find((preset) => preset.width === canvas.width && preset.height === canvas.height)?.id;

  function handlePresetSelect(presetId: string) {
    const preset = CANVAS_PRESETS.find((entry) => entry.id === presetId);
    if (!preset) return;
    onCanvasSizeChange({ width: preset.width, height: preset.height, presetId: preset.id });
  }

  function handleCustomWidthChange(width: number) {
    onCanvasSizeChange({ width, height: canvas.height, presetId: undefined });
  }

  function handleCustomHeightChange(height: number) {
    onCanvasSizeChange({ width: canvas.width, height, presetId: undefined });
  }

  return (
    <ToolbarSubmenu
      label="Size"
      panelLabel="Canvas size"
      panelClassName="top-toolbar-size-panel"
      icon={
        <>
          <path d="M3.5 10h13" />
          <path d="M5.5 8l-2 2 2 2" />
          <path d="M14.5 8l2 2-2 2" />
          <path d="M10 3.5v13" />
          <path d="M8 5.5l2-2 2 2" />
          <path d="M8 14.5l2 2 2-2" />
        </>
      }
    >
      {CANVAS_PRESETS.map((preset) => {
        const maxDim = Math.max(preset.width, preset.height);
        const w = (preset.width / maxDim) * 12;
        const h = (preset.height / maxDim) * 12;
        const x = 10 - w / 2;
        const y = 10 - h / 2;
        return (
          <ToolbarMenuAction
            key={preset.id}
            label={preset.label}
            selected={selectedPresetId === preset.id}
            pressed={selectedPresetId === preset.id}
            onSelect={() => handlePresetSelect(preset.id)}
          >
            <rect x={x} y={y} width={w} height={h} rx="1" />
          </ToolbarMenuAction>
        );
      })}
      <div className="top-toolbar-menu-divider" aria-hidden="true" />
      <div className="top-toolbar-size-menu-row">
        <span className="top-toolbar-size-menu-label">Custom:</span>
        <div className="top-toolbar-size-menu-fields">
          <CanvasSizeInput label="Canvas width" value={canvas.width} onChange={handleCustomWidthChange} />
          <span className="top-toolbar-size-menu-separator" aria-hidden="true">x</span>
          <CanvasSizeInput label="Canvas height" value={canvas.height} onChange={handleCustomHeightChange} />
        </div>
      </div>
    </ToolbarSubmenu>
  );
}
