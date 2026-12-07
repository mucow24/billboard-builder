import { useState, type ReactNode } from 'react';

import { arrangeSelection, arrangeUnitsOf, type ArrangeOperation } from '../../actions/arrange';
import type { AlignEdge, DistributeAxis } from '../../geometry/arrange';
import { useEditorStore } from '../../state/store';
import { ToolbarIcon } from '../ToolbarPrimitives';

/** The six align buttons, in the row's order: what each says, and its icon (a 20 x 20 drawing, as the toolbar's). */
const ALIGN_BUTTONS: Array<{ edge: AlignEdge; name: string; icon: ReactNode }> = [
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

const DISTRIBUTE_BUTTONS: Array<{ axis: DistributeAxis; label: string; icon: ReactNode }> = [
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

function ArrangeButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="arrange-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <ToolbarIcon>{children}</ToolbarIcon>
    </button>
  );
}

/**
 * The Arrange row of the Properties panel: align and distribute what is
 * selected and can move (see `arrangeUnitsOf`). One item or group aligns to
 * the canvas; several to the box around them, or to the canvas with the
 * switch on. Distribute takes three or more. Each press is one undo step.
 */
export function ArrangeRow() {
  const unitCount = useEditorStore((state) => arrangeUnitsOf(state.editor).length);
  const [toCanvas, setToCanvas] = useState(false);
  if (unitCount === 0) return null;
  const several = unitCount > 1;
  const alignsToCanvas = !several || toCanvas;
  const run = (operation: ArrangeOperation) => arrangeSelection(operation);
  return (
    <div className="arrange-row" role="group" aria-label="Arrange">
      <div className="arrange-buttons">
        {ALIGN_BUTTONS.map(({ edge, name, icon }) => (
          <ArrangeButton
            key={edge}
            label={`Align ${name} ${alignsToCanvas ? 'to the canvas' : 'to the selection'}`}
            disabled={false}
            onClick={() => run({ kind: 'align', edge, toCanvas })}
          >
            {icon}
          </ArrangeButton>
        ))}
        <span className="arrange-divider" aria-hidden="true" />
        {DISTRIBUTE_BUTTONS.map(({ axis, label, icon }) => (
          <ArrangeButton
            key={axis}
            label={unitCount >= 3 ? label : `${label} (select three or more)`}
            disabled={unitCount < 3}
            onClick={() => run({ kind: 'distribute', axis })}
          >
            {icon}
          </ArrangeButton>
        ))}
      </div>
      {several ? (
        <label className="arrange-to-canvas" title="Align to the canvas instead of the box around the selection">
          <input type="checkbox" className="inspector-checkbox-input" checked={toCanvas} onChange={(event) => setToCanvas(event.target.checked)} />
          To canvas
        </label>
      ) : null}
    </div>
  );
}
