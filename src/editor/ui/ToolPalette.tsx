import { useRef, useState, type ComponentType } from 'react';
import {
  CircleIcon,
  CursorArrowIcon,
  HandIcon,
  ImageIcon,
  MagnifyingGlassIcon,
  MixIcon,
  SlashIcon,
  SquareIcon,
  TextIcon,
  VercelLogoIcon,
} from '@radix-ui/react-icons';

import { getAllGenerators } from '../generators';
import type { CanvasTool } from '../document/documentTypes';
import { GENERATOR_ICONS } from './generatorIcons';
import { usePopover } from './popover/usePopover';
import { TOOL_HOTKEYS } from '../core/toolHotkeys';
import { addGenerator } from '../state/commands';
import { useEditorStore } from '../state/store';

type IconComponent = ComponentType<{ width?: number | string; height?: number | string }>;

// Radix has no freeform-polygon icon. This one is drawn on the same 15x15 grid:
// a concave outline (so it cannot be read as the regular N-gon) with a dot on
// every vertex, since the tool places the shape one vertex at a time.
const POLYGON_ICON_VERTICES: Array<[number, number]> = [
  [2, 3],
  [8, 2],
  [13, 5.5],
  [8.5, 8.5],
  [12.5, 13],
  [3, 12],
];

function PolygonIcon({ width = 15, height = 15 }: { width?: number | string; height?: number | string }) {
  return (
    <svg width={width} height={height} viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
      <polygon
        points={POLYGON_ICON_VERTICES.map(([x, y]) => `${x},${y}`).join(' ')}
        stroke="currentColor"
        strokeWidth={1}
        strokeLinejoin="round"
      />
      {POLYGON_ICON_VERTICES.map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r={1.3} fill="currentColor" />
      ))}
    </svg>
  );
}

const TOOLS: Array<{ id: CanvasTool; label: string; Icon: IconComponent }> = [
  { id: 'select', label: 'Select', Icon: CursorArrowIcon },
  { id: 'pan', label: 'Hand', Icon: HandIcon },
  { id: 'zoom', label: 'Zoom', Icon: MagnifyingGlassIcon },
  { id: 'text', label: 'Text', Icon: TextIcon },
  { id: 'rectangle', label: 'Rect', Icon: SquareIcon },
  { id: 'ellipse', label: 'Ellipse', Icon: CircleIcon },
  { id: 'ngon', label: 'N-gon', Icon: VercelLogoIcon },
  { id: 'polygon', label: 'Polygon', Icon: PolygonIcon },
  { id: 'line', label: 'Line', Icon: SlashIcon },
];

interface ToolPaletteProps {
  /** Opens the image file picker, which the app owns. */
  onImageUpload: () => void;
}

/** The tools, the image button and the generators. It reads and sets the tool in the editor store. */
export function ToolPalette({ onImageUpload }: ToolPaletteProps) {
  const activeTool = useEditorStore((state) => state.editor.session.activeTool);
  const onChange = useEditorStore((state) => state.setActiveTool);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const generatorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const generatorPanelRef = useRef<HTMLDivElement | null>(null);
  const popover = usePopover({
    isOpen: generatorOpen,
    close: () => setGeneratorOpen(false),
    triggerRef: generatorTriggerRef,
    panelRef: generatorPanelRef,
  });

  return (
    <div className="tool-palette" role="toolbar" aria-label="Tools">
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          className={tool.id === activeTool ? 'tool-button active' : 'tool-button'}
          type="button"
          onClick={() => {
            onChange(tool.id);
          }}
          aria-label={`${tool.label} (${TOOL_HOTKEYS[tool.id].toUpperCase()})`}
          title={`${tool.label} (${TOOL_HOTKEYS[tool.id].toUpperCase()})`}
          aria-pressed={tool.id === activeTool}
        >
          <span className="tool-button-icon tool-button-radix-icon" aria-hidden="true">
            <tool.Icon width={20} height={20} />
          </span>
          <span className="sr-only">{tool.label}</span>
        </button>
      ))}

      <div className="tool-palette-divider" aria-hidden="true" />

      <button
        type="button"
        className="tool-button"
        aria-label="Add image"
        title="Add image"
        onClick={(event) => {
          onImageUpload();
          // A click leaves the focus here while the file picker is open, and
          // the browser can show the button as focused when the window comes
          // back, which reads as a tool still on. Pressed from the keyboard
          // (no clicks counted), it keeps the focus.
          if (event.detail > 0) event.currentTarget.blur();
        }}
      >
        <span className="tool-button-icon tool-button-radix-icon" aria-hidden="true">
          <ImageIcon width={20} height={20} />
        </span>
      </button>

      <div className="tool-palette-divider" aria-hidden="true" />

      <div className="tool-palette-popover">
        <button
          ref={generatorTriggerRef}
          type="button"
          className={generatorOpen ? 'tool-button active' : 'tool-button'}
          aria-label="Add generator"
          title="Add generator"
          aria-expanded={generatorOpen}
          onClick={() => setGeneratorOpen((open) => !open)}
          onKeyDown={popover.handleTriggerKeyDown}
        >
          <span className="tool-button-icon tool-button-radix-icon" aria-hidden="true">
            <MixIcon width={20} height={20} />
          </span>
        </button>
        {generatorOpen ? (
          <div
            ref={generatorPanelRef}
            className="tool-palette-popup"
            role="group"
            aria-label="Generator types"
            onKeyDown={popover.handlePanelKeyDown}
          >
            {getAllGenerators().map((spec) => (
              <button
                key={spec.type}
                type="button"
                className="tool-palette-popup-item"
                onClick={(event) => {
                  addGenerator(spec.type);
                  // A choice from the keyboard (a click of detail 0) gives the focus back to the trigger.
                  if (event.detail === 0) {
                    popover.closeToTrigger();
                  } else {
                    setGeneratorOpen(false);
                  }
                }}
              >
                <span className="tool-palette-popup-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20">
                    {GENERATOR_ICONS[spec.type]}
                  </svg>
                </span>
                <span>{spec.label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
