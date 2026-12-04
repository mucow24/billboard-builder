/** Fixture documents: items in the shapes the app saves (and, on purpose, some older shapes), and readers of saved nodes. */

interface CanvasFixtureBase {
  id: string;
  kind: string;
  name: string;
}

export interface GroupNodeFixture extends CanvasFixtureBase {
  kind: 'group';
  opacity: number;
  children: CanvasNodeFixture[];
}

export type CanvasNodeFixture = GroupNodeFixture | Record<string, unknown>;

const DEFAULT_SHADOW = {
  color: '#000000',
  blur: 0,
  offsetX: 0,
  offsetY: 0,
  opacity: 0,
};

const DEFAULT_CANVAS = {
  width: 1024,
  height: 1024,
  presetId: 'square-lg',
};

export function createRectangleFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rectangle-item',
    kind: 'rectangle',
    name: 'Rectangle',
    x: 120,
    y: 120,
    width: 220,
    height: 140,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    fill: '#f97316',
    secondaryFill: '#f97316',
    gradientEnabled: false,
    stroke: '#c2410cff',
    strokeWidth: 0,
    cornerRadius: 0,
    ...overrides,
  };
}

export function createTextFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'text-item',
    kind: 'text',
    name: 'Text',
    x: 420,
    y: 140,
    width: 320,
    height: 96,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 1,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    text: 'Integration text',
    fontFamily: 'Arial',
    fontSize: 42,
    fontStyle: 'normal',
    fontWeight: 'normal',
    fill: '#ffffff',
    secondaryFill: '#ffffff',
    gradientEnabled: false,
    align: 'left',
    verticalAlign: 'top',
    lineHeight: 1.1,
    letterSpacing: 0,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    ...overrides,
  };
}

export function createEllipseFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ellipse-item',
    kind: 'ellipse',
    name: 'Ellipse',
    x: 180,
    y: 320,
    width: 200,
    height: 120,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 2,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    fill: '#0ea5e9',
    secondaryFill: '#0ea5e9',
    gradientEnabled: false,
    stroke: '#0369a1ff',
    strokeWidth: 0,
    ...overrides,
  };
}

export function createNgonFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ngon-item',
    kind: 'ngon',
    name: 'N-gon',
    x: 200,
    y: 200,
    width: 200,
    height: 200,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    fill: '#8b5cf6',
    secondaryFill: '#8b5cf6',
    gradientEnabled: false,
    stroke: '#6d28d9ff',
    strokeWidth: 0,
    sides: 6,
    ...overrides,
  };
}

/**
 * A line as the app saves it: an open polygon with two vertices. The ends are
 * given as `startX`/`startY`/`endX`/`endY` overrides and become the vertices.
 */
export function createLineFixture(overrides: Record<string, unknown> = {}) {
  const { startX = 160, startY = 160, endX = 400, endY = 184, ...rest } = overrides as {
    startX?: number;
    startY?: number;
    endX?: number;
    endY?: number;
  } & Record<string, unknown>;
  return {
    id: 'line-item',
    kind: 'polygon',
    name: 'Line',
    x: Math.min(startX, endX),
    y: Math.min(startY, endY),
    width: Math.max(1, Math.abs(endX - startX)),
    height: Math.max(1, Math.abs(endY - startY)),
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 2,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#111827ff',
    strokeWidth: 6,
    vertices: [
      { x: startX, y: startY },
      { x: endX, y: endY },
    ],
    closed: false,
    curveRadius: 0,
    ...rest,
  };
}

/**
 * The line as documents saved before lines became open polygons hold it. The
 * app still has to open these, turning each into a two-vertex open polygon.
 */
export function createLegacyLineFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'line-item',
    kind: 'line',
    name: 'Line',
    x: 160,
    y: 160,
    width: 240,
    height: 24,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 2,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    stroke: '#111827ff',
    strokeWidth: 6,
    startX: 160,
    startY: 160,
    endX: 400,
    endY: 184,
    ...overrides,
  };
}

/** The two ends of a saved line: the first and last vertex of its open polygon. */
export function savedLineEnds(node: unknown): {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
} {
  const vertices = (node as { vertices?: Array<{ x: number; y: number }> } | undefined)?.vertices;
  if (!vertices || vertices.length < 2) {
    throw new Error(`Expected a saved line with at least two vertices, got ${JSON.stringify(node)}`);
  }
  const start = vertices[0];
  const end = vertices[vertices.length - 1];
  return { startX: start.x, startY: start.y, endX: end.x, endY: end.y };
}

export function createPolygonFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'polygon-item',
    kind: 'polygon',
    name: 'Polygon',
    x: 200,
    y: 200,
    width: 240,
    height: 240,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 2,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#6d28d9ff',
    strokeWidth: 0,
    vertices: [
      { x: 200, y: 200 },
      { x: 440, y: 200 },
      { x: 440, y: 440 },
      { x: 200, y: 440 },
    ],
    closed: true,
    curveRadius: 0,
    ...overrides,
  };
}

export function buildSvgFixture() {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">',
    '<rect width="160" height="90" fill="#111827"/>',
    '<circle cx="45" cy="45" r="24" fill="#22d3ee"/>',
    '<rect x="82" y="20" width="42" height="50" rx="8" fill="#f97316"/>',
    '</svg>',
  ].join('');
}

export function createImageFixture(overrides: Record<string, unknown> = {}) {
  const svg = buildSvgFixture();
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  const baseItem = {
    id: 'image-item',
    kind: 'image',
    name: 'Image',
    x: 520,
    y: 320,
    width: 160,
    height: 90,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 3,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: DEFAULT_SHADOW,
    src: dataUrl,
    mimeType: 'image/svg+xml',
    originalWidth: 160,
    originalHeight: 90,
    crop: {
      x: 0,
      y: 0,
      width: 160,
      height: 90,
    },
    mirrorHorizontal: false,
    preserveAspectRatio: true,
    adjustments: {
      brightness: 100,
      contrast: 50,
      tintColor: '#ffffff',
      tintStrength: 0,
    },
    ...overrides,
  };

  const crop = baseItem.crop as { x: number; y: number; width: number; height: number };
  const scaleX = Number(baseItem.width) / Math.max(crop.width, 1);
  const scaleY = Number(baseItem.height) / Math.max(crop.height, 1);
  const mirrorHorizontal = Boolean(baseItem.mirrorHorizontal);

  return {
    ...baseItem,
    sourceTransform:
      overrides.sourceTransform ??
      {
        x: mirrorHorizontal
          ? -(Number(baseItem.originalWidth) - crop.x - crop.width) * scaleX
          : -crop.x * scaleX,
        y: -crop.y * scaleY,
        width: Number(baseItem.originalWidth) * scaleX,
        height: Number(baseItem.originalHeight) * scaleY,
        rotation: 0,
      },
  };
}

export function createProjectDocument(items: Array<Record<string, unknown>> = []) {
  return {
    version: 2,
    canvas: DEFAULT_CANVAS,
    background: '#ffffff00',
    fonts: [],
    nodes: items.map((item) => ({
      ...item,
    })),
  };
}

export function createGroupNodeFixture(
  children: CanvasNodeFixture[] = [],
  overrides: Partial<GroupNodeFixture> = {},
): GroupNodeFixture {
  return {
    id: 'group-node',
    kind: 'group',
    name: 'Group',
    opacity: 1,
    children,
    ...overrides,
  };
}

interface GroupedProjectOptions {
  background?: string;
  canvas?: typeof DEFAULT_CANVAS;
  fonts?: Array<Record<string, unknown>>;
}

export function createGroupedProjectDocument(
  nodes: CanvasNodeFixture[] = [],
  options: GroupedProjectOptions = {},
) {
  return {
    version: 2,
    canvas: options.canvas ?? DEFAULT_CANVAS,
    background: options.background ?? '#ffffff00',
    fonts: options.fonts ?? [],
    nodes,
  };
}

export function createSimpleGroupFixture() {
  return createGroupedProjectDocument([
    createGroupNodeFixture([
      createRectangleFixture({
        id: 'group-rect-1',
        x: 140,
        y: 160,
        width: 140,
        height: 80,
        zIndex: 0,
      }),
      createRectangleFixture({
        id: 'group-rect-2',
        x: 340,
        y: 220,
        width: 120,
        height: 72,
        fill: '#0ea5e9',
        stroke: '#0369a1ff',
        zIndex: 1,
      }),
    ], {
      id: 'simple-group',
      name: 'Simple Group',
    }),
  ]);
}

export function createMixedShapeLineGroupFixture() {
  return createGroupedProjectDocument([
    createGroupNodeFixture([
      createRectangleFixture({
        id: 'line-group-rect',
        x: 140,
        y: 160,
        width: 180,
        height: 100,
        zIndex: 0,
      }),
      createLineFixture({
        id: 'line-group-line',
        x: 180,
        y: 220,
        startX: 180,
        startY: 220,
        endX: 440,
        endY: 280,
        width: 260,
        height: 60,
        zIndex: 1,
      }),
    ], {
      id: 'mixed-shape-line-group',
      name: 'Mixed Shape Line',
    }),
  ]);
}

export function collectLeafNodes(nodes: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return nodes.flatMap((node) => {
    if (node.kind === 'group' && Array.isArray(node.children)) {
      return collectLeafNodes(node.children as Array<Record<string, unknown>>);
    }
    return [node];
  });
}
