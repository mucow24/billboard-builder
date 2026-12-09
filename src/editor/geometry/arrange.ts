import type { RenderBox } from './renderBox';

/**
 * Align and distribute (the toolbar's Align and Distribute menus) as plain
 * math on boxes: what each unit (an item, or a group that moves as one) is
 * moved by.
 * The boxes are upright: an item's box after its turn (`getItemAABB`), as
 * snapping measures it.
 */

export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export type DistributeAxis = 'horizontal' | 'vertical';

export interface ArrangeUnit {
  id: string;
  box: RenderBox;
}

export interface ArrangeMove {
  id: string;
  dx: number;
  dy: number;
}

/** The upright box around `boxes`; null for none. */
export function boundsOfBoxes(boxes: readonly RenderBox[]): RenderBox | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** How far `box` moves to put its `edge` on the same edge of `target`. */
function alignDelta(box: RenderBox, target: RenderBox, edge: AlignEdge): { dx: number; dy: number } {
  switch (edge) {
    case 'left':
      return { dx: target.x - box.x, dy: 0 };
    case 'center':
      return { dx: target.x + target.width / 2 - (box.x + box.width / 2), dy: 0 };
    case 'right':
      return { dx: target.x + target.width - (box.x + box.width), dy: 0 };
    case 'top':
      return { dx: 0, dy: target.y - box.y };
    case 'middle':
      return { dx: 0, dy: target.y + target.height / 2 - (box.y + box.height / 2) };
    case 'bottom':
      return { dx: 0, dy: target.y + target.height - (box.y + box.height) };
  }
}

/**
 * Each unit moved to put its `edge` on that edge of `target` (the canvas, or
 * the bounds of the units). Units already there are left out.
 */
export function alignUnits(units: readonly ArrangeUnit[], target: RenderBox, edge: AlignEdge): ArrangeMove[] {
  return units
    .map(({ id, box }) => ({ id, ...alignDelta(box, target, edge) }))
    .filter((move) => move.dx !== 0 || move.dy !== 0);
}

/**
 * The units spaced so the gaps between neighbours along `axis` are equal,
 * in the order of their centres; the first and the last stay where they are.
 * Fewer than three units: nothing moves. Units that overlap more than the
 * room there is get a negative gap, as they would overlap evenly.
 */
export function distributeUnits(units: readonly ArrangeUnit[], axis: DistributeAxis): ArrangeMove[] {
  if (units.length < 3) return [];
  const start = (box: RenderBox) => (axis === 'horizontal' ? box.x : box.y);
  const size = (box: RenderBox) => (axis === 'horizontal' ? box.width : box.height);
  const ordered = [...units].sort((a, b) => start(a.box) + size(a.box) / 2 - (start(b.box) + size(b.box) / 2));
  const first = ordered[0].box;
  const last = ordered[ordered.length - 1].box;
  const inner = ordered.slice(1, -1);
  const span = start(last) + size(last) - start(first);
  const gap = (span - ordered.reduce((total, unit) => total + size(unit.box), 0)) / (ordered.length - 1);
  const moves: ArrangeMove[] = [];
  let next = start(first) + size(first) + gap;
  for (const unit of inner) {
    const delta = next - start(unit.box);
    if (delta !== 0) moves.push(axis === 'horizontal' ? { id: unit.id, dx: delta, dy: 0 } : { id: unit.id, dx: 0, dy: delta });
    next += size(unit.box) + gap;
  }
  return moves;
}
