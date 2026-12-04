import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';

import { reportFailure } from '../actions/appStatus';
import { copyDocument, newDocument, revertDocument, saveDocument } from '../actions/documentLibrary';
import { saveToJson } from '../actions/fileActions';
import { setBackground } from '../state/commands';
import { useEditorStore } from '../state/store';
import { ColorPickerControl } from './ColorPickerControl';
import { useUnsavedChanges } from './editorHooks';
import { HoverGroupContext, useHoverGroup } from './popover/useHoverIntent';
import { usePopover } from './popover/usePopover';
import { SizeSubmenu } from './SizeSubmenu';
import { ToolbarMenuAction } from './ToolbarPrimitives';
import { ToolbarSubmenu } from './ToolbarSubmenu';
import { joinClassNames, modKey } from './toolbarUtils';

/** Wraps a menu item's action: the menu closes first, then the action runs. */
type Choose = (action: () => void) => (event: MouseEvent<HTMLButtonElement>) => void;

interface ToolbarMenuProps {
  /** The menu's items, given `choose` for their actions. */
  children: (choose: Choose) => ReactNode;
  isOpen: boolean;
  /** A choice made from the keyboard gives the focus back to the trigger. */
  keyboardChoiceFocusesTrigger: boolean;
  label: string;
  /** Accessible name of the group of items. */
  menuLabel: string;
  onOpenChange: (open: boolean) => void;
  /** Closing the menu by a click on its trigger takes the focus off the trigger. */
  blurTriggerOnClickClose?: boolean;
  triggerClassName: string;
  triggerProps?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onBlur' | 'onFocus' | 'onMouseEnter' | 'onMouseLeave'>;
}

/** A toolbar button and the menu it opens below it, a popover of its own. */
function ToolbarMenu({
  children,
  isOpen,
  keyboardChoiceFocusesTrigger,
  label,
  menuLabel,
  onOpenChange,
  blurTriggerOnClickClose = false,
  triggerClassName,
  triggerProps,
}: ToolbarMenuProps) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const close = () => onOpenChange(false);
  const popover = usePopover({ isOpen, close, triggerRef, panelRef });

  // A click's event has a detail of 1 or more; Enter or Space on a button gives 0.
  const choose: Choose = (action) => (event) => {
    if (keyboardChoiceFocusesTrigger && event.detail === 0) {
      popover.closeToTrigger();
    } else {
      close();
    }
    action();
  };

  return (
    <div className={joinClassNames('top-toolbar-popover', isOpen && 'open')}>
      <button
        ref={triggerRef}
        type="button"
        className={`top-toolbar-button top-toolbar-control ${triggerClassName}`}
        aria-controls={menuId}
        aria-expanded={isOpen}
        aria-haspopup="true"
        {...triggerProps}
        onClick={() => {
          if (isOpen && blurTriggerOnClickClose) {
            triggerRef.current?.blur();
          }
          onOpenChange(!isOpen);
        }}
        onKeyDown={popover.handleTriggerKeyDown}
      >
        <span>{label}</span>
        <span className="top-toolbar-menu-caret" aria-hidden="true">▼</span>
      </button>
      {isOpen ? (
        <div
          ref={panelRef}
          id={menuId}
          className="top-toolbar-popover-panel"
          role="group"
          aria-label={menuLabel}
          onKeyDown={popover.handlePanelKeyDown}
        >
          {children(choose)}
        </div>
      ) : null}
    </div>
  );
}

interface CanvasMenuProps {
  /** Canvas > Load > From JSON: opens the file picker, which the app owns. */
  onLoadFromJson: () => void;
  /** Canvas > Load > From library: opens the library, which the app shows. */
  onLoadFromLibrary: () => void;
}

/** The items of the open Canvas menu. Load, Save, Color and Size are one hover group. */
function CanvasMenuItems({ onLoadFromJson, onLoadFromLibrary, choose }: CanvasMenuProps & { choose: Choose }) {
  const hoverGroup = useHoverGroup();
  const background = useEditorStore((state) => state.editor.document.background);
  const canvas = useEditorStore((state) => state.editor.document.canvas);
  const onCanvasSizeChange = useEditorStore((state) => state.setCanvasSize);
  const { hasUnsavedChanges, canRevert } = useUnsavedChanges();
  // Each shows its own failures; a rejection would be a bug, shown all the same.
  const onNewProject = () => {
    newDocument().catch(reportFailure('Failed to start a new canvas'));
  };
  const onMakeCopy = () => {
    copyDocument().catch(reportFailure('Failed to make a copy of the canvas'));
  };
  const onSave = () => {
    saveDocument().catch(reportFailure('Failed to save the canvas'));
  };
  const onRevert = () => {
    revertDocument().catch(reportFailure('Failed to revert the canvas'));
  };
  return (
    <HoverGroupContext.Provider value={hoverGroup}>
      <ToolbarMenuAction label="New" onSelect={choose(onNewProject)}>
        <path d="M6 4.5h8l2 2v9H4V4.5h2" />
        <path d="M8 7v4" />
        <path d="M6 9h4" />
      </ToolbarMenuAction>
      <ToolbarMenuAction label="Make a copy" onSelect={choose(onMakeCopy)}>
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
        <ToolbarMenuAction label="From library..." onSelect={choose(onLoadFromLibrary)}>
          <rect x="3.5" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="3.5" y="11.5" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="11.5" width="5.5" height="5.5" rx="1" />
        </ToolbarMenuAction>
        <ToolbarMenuAction label="From JSON..." onSelect={choose(onLoadFromJson)}>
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
        <ToolbarMenuAction label="To library" hint={`${modKey}+S`} disabled={!hasUnsavedChanges} onSelect={choose(onSave)}>
          <rect x="3.5" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="4" width="5.5" height="5.5" rx="1" />
          <rect x="3.5" y="11.5" width="5.5" height="5.5" rx="1" />
          <rect x="11" y="11.5" width="5.5" height="5.5" rx="1" />
        </ToolbarMenuAction>
        <ToolbarMenuAction label="To JSON" onSelect={choose(saveToJson)}>
          <path d="M6 3.5h6l3 3v10H6z" />
          <path d="M12 3.5v3h3" />
        </ToolbarMenuAction>
      </ToolbarSubmenu>
      <ToolbarMenuAction label="Revert" disabled={!canRevert} onSelect={choose(onRevert)}>
        <path d="M7.5 5 4 8.5 7.5 12" />
        <path d="M4.5 8.5h7a4 4 0 1 1 0 8H9" />
      </ToolbarMenuAction>
      <div className="top-toolbar-menu-divider" aria-hidden="true" />
      <ColorPickerControl
        label="Canvas background"
        triggerLabel="Color"
        value={background}
        onChange={setBackground}
        variant="menu-item"
        inline
      />
      <SizeSubmenu canvas={canvas} onCanvasSizeChange={onCanvasSizeChange} />
    </HoverGroupContext.Provider>
  );
}

/** The Canvas menu: new, copy, load, save, revert, and the canvas's colour and size. */
export function CanvasMenu(props: CanvasMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <ToolbarMenu
      isOpen={isOpen}
      keyboardChoiceFocusesTrigger
      label="Canvas"
      menuLabel="Canvas actions"
      onOpenChange={setIsOpen}
      triggerClassName="top-toolbar-menu-trigger"
    >
      {(choose) => <CanvasMenuItems {...props} choose={choose} />}
    </ToolbarMenu>
  );
}

interface ExportMenuProps {
  onExportPng: () => void;
  onExportSvg: () => void;
  onExportToClipboard: () => void;
  /** The export-bounds cue: on while the trigger is hovered or focused, or the menu is open. */
  onExportIntentChange?: (active: boolean) => void;
}

/**
 * The Export menu. A choice from the keyboard leaves the focus where the
 * browser puts it, not on the trigger, where it would keep the cue lit.
 */
export function ExportMenu({ onExportPng, onExportSvg, onExportToClipboard, onExportIntentChange }: ExportMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    onExportIntentChange?.(isHovered || isFocused || isOpen);
  }, [isOpen, isFocused, isHovered, onExportIntentChange]);

  useEffect(() => () => onExportIntentChange?.(false), [onExportIntentChange]);

  return (
    <ToolbarMenu
      isOpen={isOpen}
      keyboardChoiceFocusesTrigger={false}
      label="Export"
      menuLabel="Export actions"
      onOpenChange={setIsOpen}
      // Closing via click is the user signaling "I'm done." Drop the
      // browser-default focus the click leaves behind so a subsequent
      // mouse-leave actually clears the export-bounds cue.
      blurTriggerOnClickClose
      triggerClassName="top-toolbar-button-export"
      triggerProps={{
        onMouseEnter: () => setIsHovered(true),
        onMouseLeave: () => setIsHovered(false),
        onFocus: () => setIsFocused(true),
        onBlur: () => setIsFocused(false),
      }}
    >
      {(choose) => (
        <>
          <ToolbarMenuAction label="PNG" onSelect={choose(onExportPng)}>
            <path d="M10 3v9" />
            <path d="M6.5 8.5 10 12l3.5-3.5" />
            <path d="M4 15.5h12" />
          </ToolbarMenuAction>
          <ToolbarMenuAction label="SVG" onSelect={choose(onExportSvg)}>
            <path d="M4 4.5h12v11H4z" />
            <path d="M6.5 8l2 4 1.5-3 1.5 3 2-4" />
          </ToolbarMenuAction>
          <ToolbarMenuAction label="To clipboard" onSelect={choose(onExportToClipboard)}>
            <rect x="5" y="4.5" width="10" height="12" rx="1" />
            <path d="M8 3.5h4v2H8z" />
            <path d="M7.5 9h5" />
            <path d="M7.5 12h5" />
          </ToolbarMenuAction>
        </>
      )}
    </ToolbarMenu>
  );
}
