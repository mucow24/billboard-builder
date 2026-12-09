import { useId, useRef } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';

import { usePopover } from './popover/usePopover';
import { ToolbarIcon } from './ToolbarPrimitives';
import { joinClassNames } from './toolbarUtils';

/** Wraps a menu item's action: the menu closes first, then the action runs. */
export type Choose = (action: () => void) => (event: MouseEvent<HTMLButtonElement>) => void;

interface ToolbarMenuProps {
  /** The menu's items, given `choose` for their actions. */
  children: (choose: Choose) => ReactNode;
  /** A button that cannot open its menu now; its tooltip says why. */
  disabled?: boolean;
  /** Shown on the button in place of its label, which is then its name and tooltip. */
  icon?: ReactNode;
  /** The button's tooltip, when it is an icon; its label by default. */
  title?: string;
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
export function ToolbarMenu({
  children,
  disabled = false,
  icon,
  isOpen,
  keyboardChoiceFocusesTrigger,
  label,
  menuLabel,
  onOpenChange,
  blurTriggerOnClickClose = false,
  triggerClassName,
  title = label,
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
        aria-label={icon ? label : undefined}
        title={icon ? title : undefined}
        disabled={disabled}
        {...triggerProps}
        onClick={() => {
          if (isOpen && blurTriggerOnClickClose) {
            triggerRef.current?.blur();
          }
          onOpenChange(!isOpen);
        }}
        onKeyDown={popover.handleTriggerKeyDown}
      >
        {icon ? <ToolbarIcon>{icon}</ToolbarIcon> : <span>{label}</span>}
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
