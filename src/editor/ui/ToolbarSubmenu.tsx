import { useRef } from 'react';
import type { ReactNode } from 'react';

import { useHoverItem } from './popover/useHoverIntent';
import { usePopover } from './popover/usePopover';
import { ToolbarIcon } from './ToolbarPrimitives';
import { joinClassNames } from './toolbarUtils';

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

/**
 * A menu item that opens a further menu beside it, on hover or click. It is
 * one of its menu's hover group (`useHoverItem`): at most one is open.
 */
export function ToolbarSubmenu({ children, icon, label, panelLabel, panelClassName }: ToolbarSubmenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const item = useHoverItem(label, panelRef);
  const popover = usePopover({ isOpen: item.isOpen, close: item.close, triggerRef, panelRef });

  return (
    <div className="top-toolbar-submenu" {...item.hoverProps}>
      <button
        ref={triggerRef}
        type="button"
        className="top-toolbar-menu-item top-toolbar-submenu-trigger"
        aria-expanded={item.isOpen}
        onClick={item.open}
        onKeyDown={popover.handleTriggerKeyDown}
      >
        <ToolbarIcon>{icon}</ToolbarIcon>
        <span>{label}</span>
        <span className="color-picker-submenu-arrow" aria-hidden="true" />
      </button>
      {item.isOpen ? (
        <div
          ref={panelRef}
          className={joinClassNames('top-toolbar-popover-panel top-toolbar-submenu-panel', panelClassName)}
          role="group"
          aria-label={panelLabel}
          onKeyDown={popover.handlePanelKeyDown}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
