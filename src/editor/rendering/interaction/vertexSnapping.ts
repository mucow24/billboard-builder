import type { GuideLine } from '../../document/documentTypes';
import type { Snap } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';

/**
 * Where a dragged polygon vertex may snap to. Every snap is a place the vertex
 * can lie on: a line or a circle. The stage's and the siblings' lines and the
 * x and y of the shape's other vertices are upright lines; the shape's own
 * edges add slanted ones (a straight run, a right angle at a neighbor) and one
 * circle (a right angle at the dragged vertex: Thales' circle over its two
 * neighbors).
 */
interface LineLocus {
  kind: 'line';
  origin: Point;
  /** A unit vector. */
  direction: Point;
  /** The part of the line that counts, as distances from `origin` along `direction`. */
  min: number;
  max: number;
  /** On a stage-axis line: the snapped point takes this coordinate exactly. Null on a slanted one. */
  axis: { orientation: 'vertical' | 'horizontal'; position: number } | null;
}

interface CircleLocus {
  kind: 'circle';
  center: Point;
  radius: number;
}

type Locus = LineLocus | CircleLocus;

// Lengths below this are no length: two points there are the same point.
const EPSILON = 1e-6;
// How far past the threshold the crossing of two snaps may be from the pointer.
// Two upright lines each a threshold away cross 1.41 thresholds away.
const CROSSING_REACH = 1.5;

const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const along = (line: LineLocus, t: number): Point => ({
  x: line.origin.x + line.direction.x * t,
  y: line.origin.y + line.direction.y * t,
});
const inRange = (line: LineLocus, t: number): boolean => t >= line.min && t <= line.max;

function unit(vector: Point): Point | null {
  const length = Math.hypot(vector.x, vector.y);
  return length < EPSILON ? null : { x: vector.x / length, y: vector.y / length };
}

function axisLine(orientation: 'vertical' | 'horizontal', position: number): LineLocus {
  return orientation === 'vertical'
    ? { kind: 'line', origin: { x: position, y: 0 }, direction: { x: 0, y: 1 }, min: -Infinity, max: Infinity, axis: { orientation, position } }
    : { kind: 'line', origin: { x: 0, y: position }, direction: { x: 1, y: 0 }, min: -Infinity, max: Infinity, axis: { orientation, position } };
}

/** The point of the locus nearest to `point`, or null when the locus has none for it. */
function nearestOn(locus: Locus, point: Point): Point | null {
  if (locus.kind === 'line') {
    const t = dot(subtract(point, locus.origin), locus.direction);
    return inRange(locus, t) ? along(locus, t) : null;
  }
  const fromCenter = unit(subtract(point, locus.center));
  return fromCenter
    ? { x: locus.center.x + fromCenter.x * locus.radius, y: locus.center.y + fromCenter.y * locus.radius }
    : null;
}

function lineCircleCrossings(line: LineLocus, circle: CircleLocus): Point[] {
  const toOrigin = subtract(line.origin, circle.center);
  const half = dot(toOrigin, line.direction);
  const discriminant = half * half - (dot(toOrigin, toOrigin) - circle.radius * circle.radius);
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  return [-half - root, -half + root].filter((t) => inRange(line, t)).map((t) => along(line, t));
}

/** The points on both loci. Parallel lines have none, even when they are one line. */
function crossings(a: Locus, b: Locus): Point[] {
  if (a.kind === 'circle') {
    return b.kind === 'circle' ? [] : lineCircleCrossings(b, a);
  }
  if (b.kind === 'circle') {
    return lineCircleCrossings(a, b);
  }
  const denominator = cross(a.direction, b.direction);
  if (Math.abs(denominator) < EPSILON) return [];
  const between = subtract(b.origin, a.origin);
  const t = cross(between, b.direction) / denominator;
  const s = cross(between, a.direction) / denominator;
  return inRange(a, t) && inRange(b, s) ? [along(a, t)] : [];
}

/** The guide along a line through `origin`: a plain one when it is upright, a slanted one otherwise. */
function lineGuide(origin: Point, direction: Point): GuideLine {
  if (Math.abs(direction.y) < EPSILON) {
    return { orientation: 'horizontal', position: origin.y };
  }
  if (Math.abs(direction.x) < EPSILON) {
    return { orientation: 'vertical', position: origin.x };
  }
  return {
    orientation: 'horizontal',
    position: 0,
    frame: { origin: { x: origin.x, y: origin.y }, rotation: (Math.atan2(direction.y, direction.x) * 180) / Math.PI },
  };
}

/** The index `offset` places along the shape from `vertexIndex`, or -1 past the end of an open chain. */
function indexAt(vertexCount: number, closed: boolean, vertexIndex: number, offset: number): number {
  const index = vertexIndex + offset;
  if (closed) return ((index % vertexCount) + vertexCount) % vertexCount;
  return index >= 0 && index < vertexCount ? index : -1;
}

/** The indices of a vertex's neighbors: a closed ring wraps around, an open chain's ends do not. */
function neighborIndices(vertexCount: number, closed: boolean, vertexIndex: number): number[] {
  const indices: number[] = [];
  for (const offset of [-1, 1]) {
    const index = indexAt(vertexCount, closed, vertexIndex, offset);
    if (index !== -1 && index !== vertexIndex && !indices.includes(index)) {
      indices.push(index);
    }
  }
  return indices;
}

/**
 * The snaps the shape's own edges give the vertex at `vertexIndex`:
 * - continuing the edge that ends at a neighbor (the vertex, the neighbor and
 *   the vertex beyond it in a straight line, the vertex on the far side);
 * - a right angle at that neighbor;
 * - lying on the straight line between its two neighbors;
 * - a right angle at the vertex itself, between its two neighbors.
 */
function edgeLoci(vertices: Point[], closed: boolean, vertexIndex: number): Locus[] {
  const count = vertices.length;
  const loci: Locus[] = [];
  const neighbors = neighborIndices(count, closed, vertexIndex);
  for (const side of [-1, 1]) {
    const nearIndex = indexAt(count, closed, vertexIndex, side);
    // The vertex beyond the neighbor, going away from the dragged one.
    const beyond = indexAt(count, closed, vertexIndex, side * 2);
    if (nearIndex === -1 || beyond === -1 || nearIndex === vertexIndex || beyond === vertexIndex || beyond === nearIndex) {
      continue;
    }
    const near = vertices[nearIndex];
    const direction = unit(subtract(near, vertices[beyond]));
    if (!direction) continue;
    loci.push({ kind: 'line', origin: near, direction, min: 0, max: Infinity, axis: null });
    loci.push({
      kind: 'line',
      origin: near,
      direction: { x: -direction.y, y: direction.x },
      min: -Infinity,
      max: Infinity,
      axis: null,
    });
  }
  if (neighbors.length === 2) {
    const [previous, next] = [vertices[neighbors[0]], vertices[neighbors[1]]];
    const span = subtract(next, previous);
    const direction = unit(span);
    if (direction) {
      const length = Math.hypot(span.x, span.y);
      loci.push({ kind: 'line', origin: previous, direction, min: 0, max: length, axis: null });
      loci.push({
        kind: 'circle',
        center: { x: (previous.x + next.x) / 2, y: (previous.y + next.y) / 2 },
        radius: length / 2,
      });
    }
  }
  return loci;
}

/**
 * The neighbor a Shift-drag of a vertex locks onto: the one whose edge to the
 * vertex runs most nearly along the drag, in either direction. Null when the
 * vertex has no neighbor apart from itself.
 */
export function chooseVertexEdgeLock(
  vertices: Point[],
  closed: boolean,
  vertexIndex: number,
  drag: Point,
): number | null {
  const vertex = vertices[vertexIndex];
  let best: { index: number; alignment: number } | null = null;
  for (const index of neighborIndices(vertices.length, closed, vertexIndex)) {
    const direction = unit(subtract(vertices[index], vertex));
    if (!direction) continue;
    const alignment = Math.abs(dot(drag, direction));
    if (best === null || alignment > best.alignment) {
      best = { index, alignment };
    }
  }
  return best ? best.index : null;
}

/**
 * Where the dragged vertex goes when the pointer puts it at `point`.
 *
 * With snapping on, the vertex takes the nearest snap within the threshold,
 * and a second one too where the two cross near the pointer (the x of one
 * vertex and the y of another, say). `lockNeighborIndex` (Shift) keeps the
 * vertex on the line through where it started and that neighbor; it then
 * snaps only along that line, to where another snap crosses it.
 *
 * `vertices` are the shape's vertices as the drag began.
 */
export function snapPolygonVertex({
  vertices,
  closed,
  vertexIndex,
  point,
  snap,
  lockNeighborIndex,
}: {
  vertices: Point[];
  closed: boolean;
  vertexIndex: number;
  point: Point;
  /** Null when snapping is off (Ctrl). */
  snap: Snap | null;
  /** The neighbor a Shift-drag is locked onto, or null. */
  lockNeighborIndex: number | null;
}): { point: Point; guides: GuideLine[] } {
  const start = vertices[vertexIndex];
  const lockDirection =
    lockNeighborIndex === null || !vertices[lockNeighborIndex]
      ? null
      : unit(subtract(vertices[lockNeighborIndex], start));
  const lock: LineLocus | null = lockDirection
    ? { kind: 'line', origin: start, direction: lockDirection, min: -Infinity, max: Infinity, axis: null }
    : null;
  const free = lock ? along(lock, dot(subtract(point, lock.origin), lock.direction)) : point;
  if (!snap) {
    return { point: free, guides: [] };
  }

  const others = vertices.filter((_, index) => index !== vertexIndex);
  const loci: Locus[] = [
    ...snap.candidates.vertical.map((position) => axisLine('vertical', position)),
    ...snap.candidates.horizontal.map((position) => axisLine('horizontal', position)),
    ...others.map((vertex) => axisLine('vertical', vertex.x)),
    ...others.map((vertex) => axisLine('horizontal', vertex.y)),
    ...edgeLoci(vertices, closed, vertexIndex),
  ];
  // A snap made of the shape's edges must not drop the vertex onto a neighbor:
  // the edge between them would have no length, and no angle to speak of.
  const neighbors = neighborIndices(vertices.length, closed, vertexIndex).map((index) => vertices[index]);
  const onNeighbor = (candidate: Point) => neighbors.some((neighbor) => distance(candidate, neighbor) < EPSILON);
  const crossingNear = (first: Locus, rest: Locus[], reach: number) => {
    let best: { point: Point; locus: Locus; distance: number } | null = null;
    for (const locus of rest) {
      const isAxisPair = first.kind === 'line' && first.axis && locus.kind === 'line' && locus.axis;
      for (const candidate of crossings(first, locus)) {
        if (!isAxisPair && onNeighbor(candidate)) continue;
        const candidateDistance = distance(candidate, free);
        if (candidateDistance <= reach && (best === null || candidateDistance < best.distance)) {
          best = { point: candidate, locus, distance: candidateDistance };
        }
      }
    }
    return best;
  };

  let snapped = free;
  const used: Locus[] = [];
  if (lock) {
    const crossing = crossingNear(lock, loci, snap.threshold);
    if (crossing) {
      snapped = crossing.point;
      used.push(crossing.locus);
    }
  } else {
    // Stable: of two snaps equally near, the earlier in `loci` wins.
    const hits = loci
      .map((locus) => {
        const nearest = nearestOn(locus, free);
        return nearest ? { locus, point: nearest, distance: distance(nearest, free) } : null;
      })
      .filter((hit): hit is NonNullable<typeof hit> => hit !== null && hit.distance <= snap.threshold)
      .sort((left, right) => left.distance - right.distance);
    const primary = hits[0];
    if (primary) {
      snapped = primary.point;
      used.push(primary.locus);
      const crossing = crossingNear(
        primary.locus,
        hits.slice(1).map((hit) => hit.locus),
        snap.threshold * CROSSING_REACH,
      );
      if (crossing) {
        snapped = crossing.point;
        used.push(crossing.locus);
      }
    }
  }

  const result = { x: snapped.x, y: snapped.y };
  const guides: GuideLine[] = [];
  for (const locus of used) {
    if (locus.kind === 'circle') {
      for (const neighbor of neighbors) {
        const direction = unit(subtract(neighbor, result));
        if (direction) guides.push(lineGuide(result, direction));
      }
    } else if (locus.axis) {
      // Exactly on the line, not a rounding error beside it.
      if (locus.axis.orientation === 'vertical') result.x = locus.axis.position;
      else result.y = locus.axis.position;
      guides.push({ orientation: locus.axis.orientation, position: locus.axis.position });
    } else {
      guides.push(lineGuide(locus.origin, locus.direction));
    }
  }
  return { point: result, guides };
}
