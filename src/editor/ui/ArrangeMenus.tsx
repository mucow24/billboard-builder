import { useState, type ReactNode } from 'react';

import { arrangeSelection, arrangeUnitsOf, type ArrangeOperation } from '../actions/arrange';
import type { AlignEdge, DistributeAxis } from '../geometry/arrange';
import { useEditorStore } from '../state/store';
import { ToolbarMenu, type Choose } from './ToolbarMenu';
import { ToolbarIcon } from './ToolbarPrimitives';

/** The six align options, in the menu's order (horizontal, then vertical): what each says, and its icon. */
const ALIGN_OPTIONS: Array<{ edge: AlignEdge; name: string; icon: ReactNode }> = [
  {
    edge: 'left',
    name: 'left edges',
    icon: <><path d="M3 2v16" /><rect x="6" y="4.5" width="10" height="4" rx="1" /><rect x="6" y="11.5" width="6" height="4" rx="1" /></>,
  },
  {
    edge: 'center',
    name: 'horizontal centres',
    icon: <><path d="M10 2v16" /><rect x="5" y="4.5" width="10" height="4" rx="1" /><rect x="7" y="11.5" width="6" height="4" rx="1" /></>,
  },
  {
    edge: 'right',
    name: 'right edges',
    icon: <><path d="M17 2v16" /><rect x="4" y="4.5" width="10" height="4" rx="1" /><rect x="8" y="11.5" width="6" height="4" rx="1" /></>,
  },
  {
    edge: 'top',
    name: 'top edges',
    icon: <><path d="M2 3h16" /><rect x="4.5" y="6" width="4" height="10" rx="1" /><rect x="11.5" y="6" width="4" height="6" rx="1" /></>,
  },
  {
    edge: 'middle',
    name: 'vertical middles',
    icon: <><path d="M2 10h16" /><rect x="4.5" y="5" width="4" height="10" rx="1" /><rect x="11.5" y="7" width="4" height="6" rx="1" /></>,
  },
  {
    edge: 'bottom',
    name: 'bottom edges',
    icon: <><path d="M2 17h16" /><rect x="4.5" y="4" width="4" height="10" rx="1" /><rect x="11.5" y="8" width="4" height="6" rx="1" /></>,
  },
];

const DISTRIBUTE_OPTIONS: Array<{ axis: DistributeAxis; label: string; icon: ReactNode }> = [
  {
    axis: 'horizontal',
    label: 'Distribute horizontally: equal gaps between the items, the outermost two staying put',
    icon: <><path d="M3 3v14M17 3v14" /><rect x="8" y="6" width="4" height="8" rx="1" /></>,
  },
  {
    axis: 'vertical',
    label: 'Distribute vertically: equal gaps between the items, the outermost two staying put',
    icon: <><path d="M3 3h14M3 17h14" /><rect x="6" y="8" width="8" height="4" rx="1" /></>,
  },
];

const ALIGN_ICON = <><path d="M3 2v16" /><rect x="6" y="4.5" width="10" height="4" rx="1" /><rect x="6" y="11.5" width="6" height="4" rx="1" /></>;
const DISTRIBUTE_ICON = DISTRIBUTE_OPTIONS[0].icon;

/** One option of a menu: an icon, named and explained by its tooltip. */
function ArrangeOption({ label, onSelect, children }: { label: string; onSelect: ReturnType<Choose>; children: ReactNode }) {
  return (
    <button type="button" className="arrange-menu-option" aria-label={label} title={label} onClick={onSelect}>
      <ToolbarIcon>{children}</ToolbarIcon>
    </button>
  );
}

/**
 * The toolbar's Align and Distribute buttons, after the layer order controls:
 * each opens a menu of icons that arranges what is selected and can move
 * (`arrangeUnitsOf`). One item or group aligns to the canvas; several to the
 * box around them, or to the canvas with the Align menu's switch on.
 * Distribute takes three or more. Each choice is one undo step and closes its
 * menu.
 */
export function ArrangeMenus() {
  const unitCount = useEditorStore((state) => arrangeUnitsOf(state.editor).length);
  const [open, setOpen] = useState<'align' | 'distribute' | null>(null);
  // Kept while the app runs, as the panel's switch was while the panel showed the selection.
  const [toCanvas, setToCanvas] = useState(false);
  const canAlign = unitCount > 0;
  const canDistribute = unitCount >= 3;
  // A selection change that takes the open menu's use away closes it, so it
  // does not come back by itself when the selection allows it again.
  if ((open === 'align' && !canAlign) || (open === 'distribute' && !canDistribute)) setOpen(null);
  const several = unitCount > 1;
  const alignsToCanvas = !several || toCanvas;
  const run = (operation: ArrangeOperation) => () => arrangeSelection(operation);
  const openChange = (menu: 'align' | 'distribute') => (isOpen: boolean) => setOpen(isOpen ? menu : null);
  return (
    <div className="top-toolbar-action-strip" role="group" aria-label="Arrange controls">
      <ToolbarMenu
        disabled={!canAlign}
        icon={ALIGN_ICON}
        isOpen={open === 'align' && canAlign}
        keyboardChoiceFocusesTrigger
        label="Align"
        menuLabel="Align"
        title={canAlign ? 'Align' : 'Align (select something that can move)'}
        onOpenChange={openChange('align')}
        triggerClassName="top-toolbar-arrange-trigger"
      >
        {(choose) => (
          <>
            <div className="arrange-menu-grid">
              {ALIGN_OPTIONS.map(({ edge, name, icon }) => (
                <ArrangeOption
                  key={edge}
                  label={`Align ${name} ${alignsToCanvas ? 'to the canvas' : 'to the selection'}`}
                  onSelect={choose(run({ kind: 'align', edge, toCanvas }))}
                >
                  {icon}
                </ArrangeOption>
              ))}
            </div>
            {several ? (
              <label className="arrange-menu-to-canvas" title="Align to the canvas instead of the box around the selection">
                <input type="checkbox" checked={toCanvas} onChange={(event) => setToCanvas(event.target.checked)} />
                To canvas
              </label>
            ) : null}
          </>
        )}
      </ToolbarMenu>
      <ToolbarMenu
        disabled={!canDistribute}
        icon={DISTRIBUTE_ICON}
        isOpen={open === 'distribute' && canDistribute}
        keyboardChoiceFocusesTrigger
        label="Distribute"
        menuLabel="Distribute"
        title={canDistribute ? 'Distribute' : 'Distribute (select three or more)'}
        onOpenChange={openChange('distribute')}
        triggerClassName="top-toolbar-arrange-trigger"
      >
        {(choose) => (
          <div className="arrange-menu-grid">
            {DISTRIBUTE_OPTIONS.map(({ axis, label, icon }) => (
              <ArrangeOption key={axis} label={label} onSelect={choose(run({ kind: 'distribute', axis }))}>
                {icon}
              </ArrangeOption>
            ))}
          </div>
        )}
      </ToolbarMenu>
    </div>
  );
}
