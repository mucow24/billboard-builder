// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  createEllipseItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type {
  CanvasItem,
  CanvasNode,
  GroupNode,
  ImageCanvasItem,
  ImageSourceTransform,
  PolygonCanvasItem,
} from '../../document/documentTypes';
import { polygonBounds } from '../../document/polygonVertices';
import type { Point } from '../../geometry/transform2d';
import {
  buildCropPanSnapCandidates,
  buildCropResizeSnapCandidates,
  buildCroppedImagePreviewItem,
  buildFullImageTransformItem,
  buildImageCropCommitChanges,
  buildImagePreviewItem,
  buildSourceTransformFromFullImageItem,
  panImageUnderCrop,
  resizeImageCrop,
} from './imageCropGeometry';
import { getShapeHandlePoints } from './interactionGeometry';
import { RESIZE_HANDLE_NAMES, type ResizeHandle } from '../../geometry/handles';
import {
  buildInteractionCommit,
  createCreateSession,
  createDragSession,
  createGroupDragSession,
  createGroupResizeSession,
  createGroupRotateSession,
  createPolygonEdgeInsertSession,
  createPolygonVertexSession,
  createResizeSession,
  createRotateSession,
  resolveInteractionSession,
  type InteractionCommit,
  type InteractionSession,
  type SelectionFrame,
  type SessionWithModifiers,
  type ShapeItem,
} from './interactionSession';
import { getItemAABB, getSelectionRenderBounds } from './selectionGeometry';
import { buildSnapCandidates, SNAP_THRESHOLD, type SnapCandidates } from '../../geometry/snapping';

/*
 * The golden table of gesture results (step E3 of
 * docs/reviews/plan-to-a-2026-12-03.md, design INT/G2 as its attack corrected
 * it). It runs a scripted matrix of gestures through today's pure functions,
 * the way the interaction hook strings them together, and compares what each
 * gesture commits, the guides it shows and the items it previews with the
 * files in ./gestureGolden/. It is the oracle for the refactors that follow
 * (E4 to E8) and is deleted when the area is done.
 *
 * Rules:
 * - Numbers are rounded to 1e-9 (and -0 written as 0), so that merging two
 *   copies of the same maths whose last bits differ does not trip the table,
 *   while any real change does.
 * - A created item's id is random: created items are written as their kind
 *   and geometry only. Preview items are written as the fields that differ
 *   from the item the gesture started on, or as "as committed" when those are
 *   exactly what the commit changes, as they mostly are.
 * - Text is measured by a fixed fake (below): the real measurement depends on
 *   the environment, and is not what this table is about.
 * - The harness may change when the functions it calls change their
 *   signatures; the golden files may not. A change to a golden file is a
 *   change of behaviour and is reviewed as one.
 * - The crop full-image resize and rotate are not one pure function yet: the
 *   harness repeats useCropSession's switch for them (runCropFull below).
 *
 * To re-record, after a reviewed behaviour change only:
 *   Bash:        GESTURE_GOLDEN=record npx vitest run src/editor/rendering/interaction/gestureGolden.test.ts
 *   PowerShell:  $env:GESTURE_GOLDEN='record'; npx vitest run src/editor/rendering/interaction/gestureGolden.test.ts; Remove-Item Env:GESTURE_GOLDEN
 * Vitest's own -u does not touch these files.
 */

vi.mock(import('../../text/textHeight'), async (importOriginal) => ({
  ...(await importOriginal()),
  // A fixed estimate: characters at 0.6 em, whole lines, plus the padding.
  measureWordWrappedTextHeight: (item, width) => {
    const inner = Math.max(1, width - item.padding.left - item.padding.right);
    const perLine = Math.max(1, Math.floor(inner / (item.fontSize * 0.6)));
    const lines = Math.max(1, Math.ceil(item.text.length / perLine));
    return Math.max(1, lines * Math.ceil(item.fontSize * item.lineHeight) + item.padding.top + item.padding.bottom);
  },
}));

const RECORD = process.env.GESTURE_GOLDEN === 'record';
const STAGE = { x: 0, y: 0, width: 1200, height: 800 };
const ZOOMS = [0.28, 1, 8] as const;

// ---------------------------------------------------------------------------
// Serializing

function round(value: unknown): unknown {
  if (typeof value === 'number') {
    const rounded = Math.round(value * 1e9) / 1e9;
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  if (Array.isArray(value)) return value.map(round);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, round(entry)]),
    );
  }
  return value;
}

const same = (left: unknown, right: unknown) => JSON.stringify(round(left)) === JSON.stringify(round(right));

/** JSON with object keys sorted, for comparing objects built in different orders. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([left], [right]) => left.localeCompare(right)))
      : entry,
  );
}

const AS_COMMITTED = 'as committed';

/**
 * A preview item as the fields that differ from `base`, or AS_COMMITTED when
 * those are exactly what the commit changes in `base`, as they mostly are.
 */
function previewOf(base: CanvasItem, preview: CanvasItem, committed: object | null | undefined): unknown {
  const changed = changedFields(base, preview);
  if (committed && canonical(changed) === canonical(changedFields(base, { ...base, ...committed } as CanvasItem))) {
    return AS_COMMITTED;
  }
  return changed;
}

/** The fields of `next` that differ from `base`, rounded. */
function changedFields(base: CanvasItem, next: CanvasItem): Record<string, unknown> {
  const before = base as unknown as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(next)
      .filter(([key, value]) => !same(before[key], value))
      .map(([key, value]) => [key, round(value)]),
  );
}

const GEOMETRY_KEYS = ['x', 'y', 'width', 'height', 'rotation', 'scaleX', 'scaleY', 'vertices', 'crop', 'sourceTransform'];

/** An item without its id or styling: what a created item is written as. */
function geometryOf(item: CanvasItem): Record<string, unknown> {
  const source = item as unknown as Record<string, unknown>;
  return {
    kind: item.kind,
    ...Object.fromEntries(GEOMETRY_KEYS.filter((key) => key in source).map((key) => [key, round(source[key])])),
  };
}

function serializeCommit(commit: InteractionCommit): unknown {
  switch (commit.kind) {
    case 'create':
      return { kind: 'create', nextTool: commit.nextTool, item: geometryOf(commit.item) };
    default:
      return round(commit);
  }
}

class Golden {
  readonly rows = new Map<string, unknown>();

  add(label: string, row: unknown) {
    if (this.rows.has(label)) throw new Error(`Duplicate golden row: ${label}`);
    this.rows.set(label, round(row));
  }

  /** One row per line, so a diff names the gestures that changed. */
  format(): string {
    const lines = [...this.rows].map(([label, row]) => `${JSON.stringify(label)}: ${JSON.stringify(row)}`);
    return `{\n${lines.join(',\n')}\n}\n`;
  }

  check(name: string) {
    const file = fileURLToPath(new URL(`./gestureGolden/${name}.json`, import.meta.url));
    const text = this.format();
    if (RECORD) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return;
    }
    const expected = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const actual = JSON.parse(text) as Record<string, unknown>;
    const labels = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
    const changed = labels.filter((label) => JSON.stringify(expected[label]) !== JSON.stringify(actual[label]));
    const pick = (rows: Record<string, unknown>) => Object.fromEntries(changed.map((label) => [label, rows[label]]));
    expect(pick(actual), `${changed.length} of ${labels.length} gestures differ from gestureGolden/${name}.json`).toEqual(
      pick(expected),
    );
  }
}

// ---------------------------------------------------------------------------
// The scene

const SIBLINGS: CanvasItem[] = [
  createRectangleItem({ id: 'sib-rect', x: 620, y: 90, width: 150, height: 100 }),
  createTextItem({ id: 'sib-text', x: 100, y: 560, width: 320, height: 96 }),
  createEllipseItem({ id: 'sib-ellipse', x: 820, y: 480, width: 160, height: 90, rotation: 30 }),
];

const IMAGE_SOURCE = { src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 };

function image(id: string, preserveAspectRatio: boolean, rotation: number): ImageCanvasItem {
  return { ...createImageItem({ ...IMAGE_SOURCE, x: 300, y: 300, width: 200, height: 150 }), id, rotation, preserveAspectRatio };
}

function polygon(id: string, closed: boolean, vertices: Point[]): PolygonCanvasItem {
  return (closed ? createPolygonItem : createLineItem)({ id, vertices });
}

const PENTAGON = polygon('pentagon', true, [
  { x: 300, y: 300 }, { x: 480, y: 320 }, { x: 520, y: 420 }, { x: 380, y: 470 }, { x: 290, y: 400 },
]);
const BENT_LINE = polygon('bent-line', false, [{ x: 300, y: 300 }, { x: 420, y: 380 }, { x: 520, y: 330 }]);
const STRAIGHT_LINE = polygon('straight-line', false, [{ x: 300, y: 300 }, { x: 500, y: 360 }]);

/** Box-shaped subjects, each at rotations 0, 30 and 90; then the vertex kinds. */
function boxSubjects(): ShapeItem[] {
  return [0, 30, 90].flatMap((rotation) => [
    createRectangleItem({ id: `rect r${rotation}`, x: 300, y: 300, width: 200, height: 120, rotation }),
    createTextItem({ id: `text r${rotation}`, x: 300, y: 300, width: 220, height: 96, rotation, text: 'Golden gesture text' }),
    image(`image-locked r${rotation}`, true, rotation),
    image(`image-free r${rotation}`, false, rotation),
  ]);
}

const SUBJECTS: ShapeItem[] = [
  ...boxSubjects(),
  createRectangleItem({ id: 'rect-scaled r0', x: 300, y: 300, width: 200, height: 120, scaleX: 1.5, scaleY: 0.75 }),
  PENTAGON,
  BENT_LINE,
];

const NODES: CanvasNode[] = [...SIBLINGS, ...SUBJECTS];

interface Keys {
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
}

const NO_KEYS: Keys = { alt: false, ctrl: false, shift: false };

interface Variant {
  name: string;
  zoom: number;
  keys: Keys;
}

/** Snapping on at each zoom, then each modifier at zoom 1 (Ctrl turns snapping off). */
function variants(modifiers: Array<keyof Keys>): Variant[] {
  return [
    ...ZOOMS.map((zoom) => ({ name: `z${zoom}`, zoom, keys: NO_KEYS })),
    ...modifiers.map((key) => ({ name: `${key} z1`, zoom: 1, keys: { ...NO_KEYS, [key]: true } })),
  ];
}

/** Rotations never snap, so they run at zoom 1 only: free, Shift, and Ctrl (which must change nothing). */
const ROTATE_VARIANTS: Variant[] = [
  { name: 'free', zoom: 1, keys: NO_KEYS },
  { name: 'shift', zoom: 1, keys: { ...NO_KEYS, shift: true } },
  { name: 'ctrl', zoom: 1, keys: { ...NO_KEYS, ctrl: true } },
];

const add = (point: Point, x: number, y: number): Point => ({ x: point.x + x, y: point.y + y });

/** A press, a move half way and a move to the end, released there. */
function path(press: Point, x: number, y: number): Point[] {
  return [add(press, x / 2, y / 2), add(press, x, y)];
}

// ---------------------------------------------------------------------------
// The harness: what the interaction hook does with a session

const SNAP_KINDS = new Set(['create', 'drag', 'resize', 'polygon-vertex', 'group-drag', 'group-resize']);

function runSession(start: InteractionSession, moves: Point[], { zoom, keys }: Variant) {
  const context = { zoom };
  let session = start;
  for (const pointer of moves) {
    session = resolveInteractionSession(
      {
        ...session,
        snapDisabled: SNAP_KINDS.has(session.kind) ? keys.ctrl : session.snapDisabled,
        shiftConstrain: keys.shift,
        scaleContents: keys.alt,
      } as SessionWithModifiers,
      pointer,
      context,
    );
  }
  const release = moves[moves.length - 1];
  const resolved = resolveInteractionSession(session, release, context);
  const commit = buildInteractionCommit(resolved, { nodes: NODES, pointer: release, canvasBounds: STAGE, zoom });
  return { resolved, commit };
}

function itemRow(base: CanvasItem, start: InteractionSession | null, moves: Point[], variant: Variant) {
  if (!start) return { session: null };
  const { resolved, commit } = runSession(start, moves, variant);
  const committed = commit.kind === 'single-item' ? commit.changes : null;
  return {
    commit: serializeCommit(commit),
    guides: resolved.guides,
    preview: 'previewItem' in resolved && resolved.previewItem ? previewOf(base, resolved.previewItem, committed) : null,
  };
}

function groupRow(items: CanvasItem[], start: InteractionSession | null, moves: Point[], variant: Variant) {
  if (!start || !('previewItems' in start)) return { session: null };
  const { resolved, commit } = runSession(start, moves, variant);
  const previewItems = 'previewItems' in resolved ? resolved.previewItems : [];
  const updates = commit.kind === 'group' ? commit.updates : [];
  const preview = previewItems.map((item, index) => ({
    id: item.id,
    fields: previewOf(items[index], item, updates.find((update) => update.itemId === item.id)?.changes),
  }));
  return {
    commit: serializeCommit(commit),
    guides: resolved.guides,
    preview: preview.every(({ fields }) => fields === AS_COMMITTED) ? AS_COMMITTED : preview,
  };
}

const siblingsOf = (ids: string[]) => SIBLINGS.filter((item) => !ids.includes(item.id));
const snapOf = (ids: string[]) => buildSnapCandidates(siblingsOf(ids).map(getItemAABB), STAGE);
const handlePoint = (item: CanvasItem, handle: ResizeHandle | 'rotater') => getShapeHandlePoints(item)[handle];

// ---------------------------------------------------------------------------
// Single items

function recordSingleItems(golden: Golden) {
  const moveSubjects = [...SUBJECTS, STRAIGHT_LINE];
  for (const item of moveSubjects) {
    const press = { x: item.x + 20, y: item.y + 10 };
    for (const variant of variants(['shift', 'ctrl'])) {
      // Lands the right edge of an upright 200-wide box 7 units short of the
      // sibling rectangle: inside the snap distance at zoom 0.28 and 1, not 8.
      const paths: Array<[string, Point[]]> = [['snap', path(press, 113, -6)], ['click', [add(press, 1, 1)]]];
      for (const [pathName, moves] of paths) {
        const start = createDragSession(item, press, snapOf([item.id]));
        golden.add(`drag | ${item.id} | ${variant.name} | ${pathName}`, itemRow(item, start, moves, variant));
      }
    }
  }

  for (const item of SUBJECTS) {
    for (const handle of RESIZE_HANDLE_NAMES) {
      const press = add(handlePoint(item, handle), 2, -1);
      const resizeVariants: Array<[Variant, Point[]]> = [
        ...variants(['shift', 'alt', 'ctrl']).map((variant): [Variant, Point[]] => [variant, path(press, 37, 23)]),
        [{ name: 'flip z1', zoom: 1, keys: NO_KEYS }, path(press, -260, -170)],
      ];
      for (const [variant, moves] of resizeVariants) {
        const start = createResizeSession(item, handle, press, snapOf([item.id]));
        golden.add(`resize | ${item.id} | ${handle} | ${variant.name}`, itemRow(item, start, moves, variant));
      }
    }
  }

  for (const item of SUBJECTS) {
    const press = handlePoint(item, 'rotater');
    for (const variant of ROTATE_VARIANTS) {
      for (const [pathName, x, y] of [['a', 80, 45], ['b', -120, 160]] as const) {
        const start = createRotateSession(item, press);
        golden.add(`rotate | ${item.id} | ${variant.name} | ${pathName}`, itemRow(item, start, path(press, x, y), variant));
      }
    }
  }

  for (const item of [PENTAGON, BENT_LINE, STRAIGHT_LINE]) {
    item.vertices.forEach((vertex, index) => {
      for (const variant of variants(['ctrl'])) {
        const press = add(vertex, 1, -1);
        const start = createPolygonVertexSession(item, index, press, snapOf([item.id]));
        golden.add(`vertex | ${item.id} | ${index} | ${variant.name}`, itemRow(item, start, path(press, 29, 17), variant));
      }
    });
    const edges = item.closed ? item.vertices.length : item.vertices.length - 1;
    for (let edge = 0; edge < edges; edge += 1) {
      const from = item.vertices[edge];
      const to = item.vertices[(edge + 1) % item.vertices.length];
      const press = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      const edgeVariants: Array<[string, Variant, Point[]]> = [
        ['tap', { name: 'z1', zoom: 1, keys: NO_KEYS }, [add(press, 1, 0)]],
        ['tap', { name: 'z0.28', zoom: 0.28, keys: NO_KEYS }, [add(press, 4, 0)]],
        ['drag', { name: 'z1', zoom: 1, keys: NO_KEYS }, path(press, 31, -19)],
        ['drag', { name: 'ctrl z1', zoom: 1, keys: { ...NO_KEYS, ctrl: true } }, path(press, 31, -19)],
      ];
      for (const [pathName, variant, moves] of edgeVariants) {
        const start = createPolygonEdgeInsertSession(item, edge, press, snapOf([item.id]));
        golden.add(`edge-insert | ${item.id} | ${edge} | ${variant.name} | ${pathName}`, itemRow(item, start, moves, variant));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Create and marquee

const CREATE_TOOLS = ['text', 'rectangle', 'ellipse', 'ngon', 'polygon', 'line'] as const;

function recordCreateAndMarquee(golden: Golden) {
  const press = { x: 250, y: 200 };
  const createVariants: Array<[string, Variant, Point[]]> = [
    ['click', { name: 'z1', zoom: 1, keys: NO_KEYS }, [add(press, 1, 1)]],
    ['jitter', { name: 'z1', zoom: 1, keys: NO_KEYS }, [add(press, 3, 0)]],
    ['jitter', { name: 'z8', zoom: 8, keys: NO_KEYS }, [add(press, 3, 0)]],
    // Ends 6 units left of the sibling rectangle's left edge (620).
    ...variants(['shift', 'ctrl']).map((variant): [string, Variant, Point[]] => ['drag', variant, path(press, 364, 143)]),
  ];
  for (const tool of CREATE_TOOLS) {
    for (const [pathName, variant, moves] of createVariants) {
      const { resolved, commit } = runSession(createCreateSession(tool, press, snapOf([])), moves, variant);
      golden.add(`create | ${tool} | ${variant.name} | ${pathName}`, {
        commit: serializeCommit(commit),
        guides: resolved.guides,
        preview: resolved.kind === 'create' && resolved.previewItem ? geometryOf(resolved.previewItem) : null,
      });
    }
  }

  const group: GroupNode = {
    id: 'group',
    kind: 'group',
    name: 'Group',
    locked: false,
    hidden: false,
    opacity: 1,
    children: [
      createRectangleItem({ id: 'child-a', x: 300, y: 300, width: 100, height: 80 }),
      createEllipseItem({ id: 'child-b', x: 450, y: 320, width: 90, height: 90, rotation: 30 }),
    ],
  };
  const nodes: CanvasNode[] = [
    ...SIBLINGS,
    group,
    createRectangleItem({ id: 'locked', x: 60, y: 60, width: 80, height: 80, locked: true }),
    createRectangleItem({ id: 'hidden', x: 160, y: 60, width: 80, height: 80, hidden: true }),
    PENTAGON,
    STRAIGHT_LINE,
  ];
  const marquees: Array<[Point, Point]> = [
    [{ x: 50, y: 50 }, { x: 400, y: 400 }],
    [{ x: 600, y: 80 }, { x: 900, y: 600 }],
    [{ x: 0, y: 0 }, { x: 1200, y: 800 }],
    [{ x: 395, y: 345 }, { x: 405, y: 350 }],
    [{ x: 900, y: 700 }, { x: 440, y: 330 }],
  ];
  for (const [start, end] of marquees) {
    const session: InteractionSession = { kind: 'marquee', pointerStart: start, currentPointer: start, guides: [] };
    const resolved = resolveInteractionSession(session, end, { zoom: 1 });
    const commit = buildInteractionCommit(resolved, { nodes, pointer: end, canvasBounds: STAGE, zoom: 1 });
    golden.add(`marquee | ${start.x},${start.y} to ${end.x},${end.y}`, { commit: serializeCommit(commit) });
  }
}

// ---------------------------------------------------------------------------
// Multi-selections

/** Turns an item rigidly by `degrees` about `pivot` (test-local maths). */
function turnAbout(item: CanvasItem, pivot: Point, degrees: number): CanvasItem {
  const radians = (degrees * Math.PI) / 180;
  const turn = (point: Point): Point => ({
    x: pivot.x + (point.x - pivot.x) * Math.cos(radians) - (point.y - pivot.y) * Math.sin(radians),
    y: pivot.y + (point.x - pivot.x) * Math.sin(radians) + (point.y - pivot.y) * Math.cos(radians),
  });
  if (item.kind === 'polygon') {
    const vertices = item.vertices.map(turn);
    return { ...item, vertices, ...polygonBounds(vertices) };
  }
  return { ...item, ...turn({ x: item.x, y: item.y }), rotation: item.rotation + degrees };
}

interface Selection {
  name: string;
  items: CanvasItem[];
  frame: SelectionFrame;
}

/** Each set upright with its own frame, and turned 30 degrees with a frame turned with it. */
function selections(): Selection[] {
  const sets: Array<[string, CanvasItem[]]> = [
    ['rect+text', [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 200, height: 120 }),
      createTextItem({ id: 'g-text', x: 540, y: 330, width: 180, height: 96, text: 'Golden group text' }),
    ]],
    ['rect+image+polygon', [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 160, height: 100 }),
      image('g-image', true, 0),
      polygon('g-polygon', true, [{ x: 520, y: 300 }, { x: 600, y: 330 }, { x: 560, y: 420 }]),
    ]],
    ['turned pair', [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 160, height: 100, rotation: 30 }),
      createEllipseItem({ id: 'g-ellipse', x: 520, y: 360, width: 120, height: 80, rotation: 30 }),
    ]],
  ];
  return sets.flatMap(([name, items]) => {
    const bounds = getSelectionRenderBounds(items);
    if (!bounds) throw new Error(`No bounds for ${name}`);
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    return [
      { name: `${name} f0`, items, frame: { bounds, rotation: 0 } },
      { name: `${name} f30`, items: items.map((item) => turnAbout(item, center, 30)), frame: { bounds, rotation: 30 } },
    ];
  });
}

function recordGroups(golden: Golden) {
  for (const { name, items, frame } of selections()) {
    const args = { selectedItems: items, snap: snapOf(items.map((item) => item.id)), activeSelectionFrame: frame };
    const press = { x: frame.bounds.x + 30, y: frame.bounds.y + 20 };
    for (const variant of variants(['shift', 'ctrl'])) {
      const paths: Array<[string, Point[]]> = [['snap', path(press, 113, -6)], ['click', [add(press, 1, 1)]]];
      for (const [pathName, moves] of paths) {
        const start = createGroupDragSession(press, args);
        golden.add(`group-drag | ${name} | ${variant.name} | ${pathName}`, groupRow(items, start, moves, variant));
      }
    }
    for (const handle of RESIZE_HANDLE_NAMES) {
      for (const variant of variants(['shift', 'alt', 'ctrl'])) {
        const probe = createGroupResizeSession(handle, { x: 0, y: 0 }, args);
        const press = add(probe ? probe.currentPointer : { x: 0, y: 0 }, 2, -1);
        const start = createGroupResizeSession(handle, press, args);
        golden.add(`group-resize | ${name} | ${handle} | ${variant.name}`, groupRow(items, start, path(press, 37, 23), variant));
      }
    }
    const rotater = { x: frame.bounds.x + frame.bounds.width / 2, y: frame.bounds.y - 50 };
    for (const variant of ROTATE_VARIANTS) {
      for (const [pathName, x, y] of [['a', 80, 45], ['b', -120, 160]] as const) {
        const start = createGroupRotateSession(rotater, args);
        golden.add(`group-rotate | ${name} | ${variant.name} | ${pathName}`, groupRow(items, start, path(rotater, x, y), variant));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Crop mode

/** An image cropped to 200x150 from a 300x225 picture, as crop mode sees it. */
function cropSubjects(): Array<{ name: string; documentItem: ImageCanvasItem; preview: ImageCanvasItem }> {
  const sources: Array<[string, number, ImageSourceTransform]> = [
    ['r0', 0, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }],
    ['r30', 30, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }],
    ['r90', 90, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }],
    ['r0 source-r90', 0, { x: 240, y: -40, width: 300, height: 225, rotation: 90 }],
  ];
  return sources.map(([name, rotation, sourceTransform]) => {
    const documentItem = buildImagePreviewItem(image(`crop ${name}`, true, rotation), sourceTransform);
    // useCropSession starts from the box as drawn (bakeItemScale); these are at scale 1.
    return { name, documentItem, preview: buildImagePreviewItem(documentItem, sourceTransform) };
  });
}

function cropRow(
  documentItem: ImageCanvasItem,
  preview: ImageCanvasItem,
  next: { guides: unknown; previewItem: ImageCanvasItem; fullImageItem: ImageCanvasItem },
) {
  const commit = buildImageCropCommitChanges(documentItem, next.previewItem);
  return {
    commit,
    guides: next.guides,
    preview: previewOf(preview, next.previewItem, commit),
    fullImage: geometryOf(next.fullImageItem),
  };
}

/** useCropSession's 'full-resize' and 'full-rotate' cases, move by move. */
function runCropFull(preview: ImageCanvasItem, start: InteractionSession, moves: Point[], variant: Variant) {
  let full = buildFullImageTransformItem(preview);
  let guides: unknown = [];
  let nextPreview = preview;
  for (const pointer of moves) {
    const resolved = resolveInteractionSession(
      { ...start, snapDisabled: variant.keys.ctrl, shiftConstrain: variant.keys.shift } as SessionWithModifiers,
      pointer,
      { zoom: variant.zoom },
    );
    if (!('previewItem' in resolved) || resolved.previewItem?.kind !== 'image') continue;
    guides = start.kind === 'rotate' ? [] : resolved.guides;
    full = resolved.previewItem;
    nextPreview = buildCroppedImagePreviewItem(preview, buildSourceTransformFromFullImageItem(preview, full));
  }
  return { guides, previewItem: nextPreview, fullImageItem: full };
}

function recordCrop(golden: Golden) {
  const snapVariants = variants(['ctrl']);
  for (const { name, documentItem, preview } of cropSubjects()) {
    const siblingBoxes = SIBLINGS.map(getItemAABB);
    const snapAt = (variant: Variant, candidates: SnapCandidates) =>
      variant.keys.ctrl ? null : { candidates, threshold: SNAP_THRESHOLD / variant.zoom };
    for (const handle of RESIZE_HANDLE_NAMES) {
      const handleAt = handlePoint(preview, handle);
      const press = add(handleAt, 2, -1);
      for (const variant of snapVariants) {
        // Built at the press, as useCropSession does.
        const candidates = buildCropResizeSnapCandidates(preview, siblingBoxes, STAGE);
        let next = null;
        for (const pointer of path(press, 23, 17)) {
          next = resizeImageCrop({
            baseItem: preview,
            handle,
            pointer,
            pointerOffset: { x: press.x - handleAt.x, y: press.y - handleAt.y },
            snap: snapAt(variant, candidates),
          });
        }
        if (!next) throw new Error('No crop move');
        golden.add(`crop-resize | ${name} | ${handle} | ${variant.name}`, cropRow(documentItem, preview, next));
      }
    }

    const panStart = add(handlePoint(preview, 'top-left'), 50, 40);
    for (const variant of snapVariants) {
      for (const [pathName, x, y] of [['a', 17, 9], ['b', -61, 44]] as const) {
        const candidates = buildCropPanSnapCandidates(preview, siblingBoxes, STAGE);
        let next = null;
        for (const pointer of path(panStart, x, y)) {
          next = panImageUnderCrop({
            baseItem: preview,
            pointerStart: panStart,
            pointer,
            snap: snapAt(variant, candidates),
          });
        }
        if (!next) throw new Error('No pan move');
        golden.add(`crop-pan | ${name} | ${variant.name} | ${pathName}`, cropRow(documentItem, preview, next));
      }
    }

    const full = buildFullImageTransformItem(preview);
    for (const handle of RESIZE_HANDLE_NAMES) {
      const press = add(handlePoint(full, handle), 2, -1);
      // Alt: crop reads only Ctrl and Shift, so an Alt row equals its no-key row.
      for (const variant of variants(['shift', 'alt', 'ctrl'])) {
        const start = createResizeSession(full, handle, press, buildSnapCandidates(siblingBoxes, STAGE));
        const next = runCropFull(preview, start, path(press, 37, 23), variant);
        golden.add(`crop-full-resize | ${name} | ${handle} | ${variant.name}`, cropRow(documentItem, preview, next));
      }
    }
    const rotater = handlePoint(full, 'rotater');
    for (const variant of ROTATE_VARIANTS) {
      for (const [pathName, x, y] of [['a', 80, 45], ['b', -120, 160]] as const) {
        const start = createRotateSession(full, rotater);
        const next = runCropFull(preview, start, path(rotater, x, y), variant);
        golden.add(`crop-full-rotate | ${name} | ${variant.name} | ${pathName}`, cropRow(documentItem, preview, next));
      }
    }
  }
}

// ---------------------------------------------------------------------------

describe('gesture golden table', () => {
  it('single items: drag, resize, rotate, vertex and edge insert', () => {
    const golden = new Golden();
    recordSingleItems(golden);
    golden.check('single-items');
  });

  it('create tools and the marquee', () => {
    const golden = new Golden();
    recordCreateAndMarquee(golden);
    golden.check('create-marquee');
  });

  it('multi-selections: drag, resize and rotate, upright and turned frames', () => {
    const golden = new Golden();
    recordGroups(golden);
    golden.check('groups');
  });

  it('crop mode: crop resize, pan, full-image resize and rotate', () => {
    const golden = new Golden();
    recordCrop(golden);
    golden.check('crop');
  });

  // The two rotation snaps differ today, and the table keeps them so: one
  // item snaps its absolute angle to 22.5 degrees, a multi-selection snaps
  // the turn it makes to 15 degrees. A start at 20 degrees tells them apart.
  it('snaps a single item to absolute 22.5 degrees and a selection by relative 15 degrees', () => {
    const shift: Variant = { name: 'shift', zoom: 1, keys: { ...NO_KEYS, shift: true } };
    const item = createRectangleItem({ id: 'turned', x: 300, y: 300, width: 200, height: 120, rotation: 20 });
    const press = handlePoint(item, 'rotater');
    const single = runSession(createRotateSession(item, press), path(press, 80, 45), shift).commit;
    expect(single.kind === 'single-item' && single.changes.rotation).toBe(67.5);

    const items = [item, createRectangleItem({ id: 'other', x: 560, y: 300, width: 100, height: 100, rotation: 20 })];
    const bounds = getSelectionRenderBounds(items);
    if (!bounds) throw new Error('No bounds');
    const args = { selectedItems: items, activeSelectionFrame: { bounds, rotation: 20 } };
    const rotater = { x: bounds.x + bounds.width / 2, y: bounds.y - 50 };
    const group = runSession(createGroupRotateSession(rotater, args) as InteractionSession, path(rotater, 80, 45), shift).commit;
    expect(group.kind === 'group' && group.selectionFrame?.rotation).toBe(65);
  });
});
