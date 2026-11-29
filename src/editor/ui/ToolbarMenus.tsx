/* eslint-disable react-refresh/only-export-components -- GENERATOR_ICONS shared with ToolPalette */
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { CANVAS_PRESETS, MAX_CANVAS_DIMENSION } from '../document/documentDefaults';
import type { CanvasSize } from '../document/documentTypes';
import { useHistoryInteraction } from '../state/useHistoryInteraction';
import { ColorPickerControl } from './ColorPickerControl';
import { ToolbarIcon, ToolbarMenuAction } from './ToolbarPrimitives';
import { joinClassNames, modKey } from './toolbarUtils';
import { useWheelStep } from './useWheelStep';

export const GENERATOR_ICONS: Record<string, ReactNode> = {
  bands: (
    <>
      <path d="M4 6h12" />
      <path d="M4 10h12" />
      <path d="M4 14h12" />
    </>
  ),
  burst: (
    <>
      <path d="M10 3v14" />
      <path d="M3 10h14" />
      <path d="M5.05 5.05l9.9 9.9" />
      <path d="M14.95 5.05l-9.9 9.9" />
    </>
  ),
  zigzags: (
    <>
      <path d="M3 7l3.5-3.5L10 7l3.5-3.5L17 7" />
      <path d="M3 13l3.5-3.5L10 13l3.5-3.5L17 13" />
    </>
  ),
  flatGrid: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1" />
      <path d="M4 10h12" />
      <path d="M10 4v12" />
    </>
  ),
  perspectiveGrid: (
    <>
      <path d="M4 16L10 4l6 12" />
      <path d="M5.5 13h9" />
      <path d="M7 10h6" />
    </>
  ),
  scanlines: (
    <>
      <path d="M4 5h12" />
      <path d="M4 8h12" />
      <path d="M4 11h12" />
      <path d="M4 14h12" />
    </>
  ),
  noise: (
    <>
      <circle cx="6" cy="7" r="1" />
      <circle cx="14" cy="5" r="1" />
      <circle cx="10" cy="11" r="1" />
      <circle cx="15" cy="14" r="1" />
      <circle cx="5" cy="14" r="1" />
    </>
  ),
  vignette: (
    <>
      <rect x="3" y="3" width="14" height="14" rx="2" />
      <ellipse cx="10" cy="10" rx="5" ry="5" />
    </>
  ),
  shapes: (
    <>
      <rect x="3" y="3" width="6" height="6" rx="1" />
      <circle cx="14" cy="6" r="3" />
      <path d="M10 17L7 12h6z" />
    </>
  ),
};

interface ToolbarSubmenuProps {
  /** The submenu's items, shown beside the trigger while it is open. */
  children: ReactNode;
  /** The paths of the trigger's icon. */
  icon: ReactNode;
  label: string;
  /** Accessible name of the group of items. */
  panelLabel: string;
  panelClassName?: string;
}

/** A menu item that opens a further menu beside it, on hover or click. */
function ToolbarSubmenu({ children, icon, label, panelLabel, panelClassName }: ToolbarSubmenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  return (
    <div
      className="top-toolbar-submenu"
      onMouseEnter={() => {
        if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; }
        setIsOpen(true);
      }}
      onMouseLeave={() => {
        closeTimerRef.current = setTimeout(() => setIsOpen(false), 250);
      }}
    >
      <button
        type="button"
        className="top-toolbar-menu-item top-toolbar-submenu-trigger"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
      >
        <ToolbarIcon>{icon}</ToolbarIcon>
        <span>{label}</span>
        <span className="color-picker-submenu-arrow" aria-hidden="true" />
      </button>
      {isOpen ? (
        <div
          className={joinClassNames('top-toolbar-popover-panel top-toolbar-submenu-panel', panelClassName)}
          role="group"
          aria-label={panelLabel}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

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

function SizeSubmenu({ canvas, onCanvasSizeChange }: SizeSubmenuProps) {
  const selectedPresetId = canvas.presetId ?? 'custom';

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

interface CanvasMenuProps {
  background: string;
  canvas: CanvasSize;
  /** The document has unsaved changes and a saved version to go back to. */
  canRevert: boolean;
  /** The document has changes that are not in the library yet. */
  canSave: boolean;
  menuId: string;
  onBackgroundChange: (background: string) => void;
  onCanvasSizeChange: (canvas: CanvasSize) => void;
  onLoadFromJson: () => void;
  onLoadFromLibrary: () => void;
  /** Canvas > Make a copy: saves the canvas as a new library canvas and opens it. */
  onMakeCopy: () => void;
  onRevert: () => void;
  /** Canvas > Save > To library. */
  onSave: () => void;
  /** Canvas > Save > To JSON: downloads the canvas as a project file. */
  onSaveToJson: () => void;
  onNewProject: () => void;
  createMenuActionHandler: (action: () => void) => () => void;
}

export function CanvasMenu({
  background,
  canvas,
  canRevert,
  canSave,
  menuId,
  onBackgroundChange,
  onCanvasSizeChange,
  onLoadFromJson,
  onLoadFromLibrary,
  onMakeCopy,
  onRevert,
  onSave,
  onSaveToJson,
  onNewProject,
  createMenuActionHandler,
}: CanvasMenuProps) {
  return (
    <div id={menuId} className="top-toolbar-popover-panel" role="group" aria-label="Canvas actions">
      <ToolbarMenuAction label="New" onSelect={createMenuActionHandler(onNewProject)}>
        <path d="M6 4.5h8l2 2v9H4V4.5h2" />
        <path d="M8 7v4" />
        <path d="M6 9h4" />
      </ToolbarMenuAction>
      <ToolbarMenuAction label="Make a copy" onSelect={createMenuActionHandler(onMakeCopy)}>
        <rect x="7" y="7" width="9" height="9" rx="1" />
        <path d="M4 13V4h9" />
      </ToolbarMenuAction>
      <ToolbarSubmenu
        label="Load"
        panelLabel="Load a canvas"
        icon={
          <>
            <path d="M3.5 7h4.2l1.4-2h7.4v9.5H3.5z" />
            <path d="M3.5 7h13" />
          </>
        }
      >
        <ToolbarMenuAction label="From library..." onSelect={createMenuActionHandler(onLoadFromLibrary)}>
          <rect x="3.5" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="3.5" y="11.5" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="11.5" width="5.5" height="5.5" rx="1" />
        </ToolbarMenuAction>
        <ToolbarMenuAction label="From JSON..." onSelect={createMenuActionHandler(onLoadFromJson)}>
          <path d="M6 3.5h6l3 3v10H6z" />
          <path d="M12 3.5v3h3" />
        </ToolbarMenuAction>
      </ToolbarSubmenu>
      <ToolbarSubmenu
        label="Save"
        panelLabel="Save the canvas"
        icon={
          <>
            <path d="M4 4.5h12v11H4z" />
            <path d="M7 4.5v4h6v-4" />
            <path d="M7 15.5h6" />
          </>
        }
      >
        <ToolbarMenuAction
          label="To library"
          hint={`${modKey}+S`}
          disabled={!canSave}
          onSelect={createMenuActionHandler(onSave)}
        >
          <rect x="3.5" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="3.5" y="11.5" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="11.5" width="5.5" height="5.5" rx="1" />
        </ToolbarMenuAction>
        <ToolbarMenuAction label="To JSON" onSelect={createMenuActionHandler(onSaveToJson)}>
          <path d="M6 3.5h6l3 3v10H6z" />
          <path d="M12 3.5v3h3" />
        </ToolbarMenuAction>
      </ToolbarSubmenu>
      <ToolbarMenuAction label="Revert" disabled={!canRevert} onSelect={createMenuActionHandler(onRevert)}>
        <path d="M7.5 5 4 8.5 7.5 12" />
        <path d="M4.5 8.5h7a4 4 0 1 1 0 8H9" />
      </ToolbarMenuAction>
      <div className="top-toolbar-menu-divider" aria-hidden="true" />
      <ColorPickerControl
        label="Canvas background"
        triggerLabel="Color"
        value={background}
        onChange={onBackgroundChange}
        variant="menu-item"
        inline
      />
      <SizeSubmenu canvas={canvas} onCanvasSizeChange={onCanvasSizeChange} />
    </div>
  );
}

interface ExportMenuProps {
  menuId: string;
  onExportPng: () => void;
  onExportSvg: () => void;
  onExportToClipboard: () => void;
  createMenuActionHandler: (action: () => void) => () => void;
}

export function ExportMenu({
  menuId,
  onExportPng,
  onExportSvg,
  onExportToClipboard,
  createMenuActionHandler,
}: ExportMenuProps) {
  return (
    <div id={menuId} className="top-toolbar-popover-panel" role="group" aria-label="Export actions">
      <ToolbarMenuAction label="PNG" onSelect={createMenuActionHandler(onExportPng)}>
        <path d="M10 3v9" />
        <path d="M6.5 8.5 10 12l3.5-3.5" />
        <path d="M4 15.5h12" />
      </ToolbarMenuAction>
      <ToolbarMenuAction label="SVG" onSelect={createMenuActionHandler(onExportSvg)}>
        <path d="M4 4.5h12v11H4z" />
        <path d="M6.5 8l2 4 1.5-3 1.5 3 2-4" />
      </ToolbarMenuAction>
      <ToolbarMenuAction label="To clipboard" onSelect={createMenuActionHandler(onExportToClipboard)}>
        <rect x="5" y="4.5" width="10" height="12" rx="1" />
        <path d="M8 3.5h4v2H8z" />
        <path d="M7.5 9h5" />
        <path d="M7.5 12h5" />
      </ToolbarMenuAction>
    </div>
  );
}
