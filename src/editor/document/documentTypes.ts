import type { GeneratorParams } from '../generators';

export type CanvasTool =
  | 'select'
  | 'pan'
  | 'zoom'
  | 'text'
  | 'rectangle'
  | 'ellipse'
  | 'ngon'
  | 'polygon'
  | 'line';

export type CanvasLeafKind =
  | 'text'
  | 'image'
  | 'rectangle'
  | 'ellipse'
  | 'ngon'
  | 'polygon'
  | 'generator';

export type TextAlign = 'left' | 'center' | 'right';

export type TextVerticalAlign = 'top' | 'middle' | 'bottom';

export interface CanvasSize {
  width: number;
  height: number;
  presetId?: string;
}

export interface CanvasPreset extends CanvasSize {
  id: string;
  label: string;
}

export interface DocumentFontReference {
  family: string;
  sourceName: string;
  kind: 'system' | 'bundled' | 'uploaded';
}

export interface CanvasShadow {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
}

export interface ImageAdjustments {
  brightness: number;
  contrast: number;
  tintColor: string;
  tintStrength: number;
  /** Percent: 0 is grey, 100 the image as it is, 200 its colour pushed twice as far. */
  saturation: number;
}

export interface ImageCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageSourceTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface TextPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface BaseCanvasItem {
  id: string;
  kind: CanvasLeafKind;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  locked: boolean;
  // The chain beside W and H in the inspector: a typed width or height moves
  // the other. Not read for an image, whose one ratio lock is
  // `preserveAspectRatio`.
  lockAspectRatio: boolean;
  hidden: boolean;
  opacity: number;
  shadow: CanvasShadow;
  blurRadius: number;
}

export interface GradientFillItem {
  fill: string;
  secondaryFill: string;
  gradientEnabled: boolean;
  gradientAngle: number;
}

export interface TextCanvasItem extends BaseCanvasItem, GradientFillItem {
  kind: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontStyle: 'normal' | 'italic';
  fontWeight: 'normal' | 'bold';
  /** A line under all of the text, and one through it (see `text/textDecoration`). */
  underline: boolean;
  strikethrough: boolean;
  align: TextAlign;
  verticalAlign: TextVerticalAlign;
  lineHeight: number;
  letterSpacing: number;
  padding: TextPadding;
  // An outline around the glyphs, `strokeWidth` px wide and centred on their
  // edge, drawn under the fill: the outer half shows, and the inner half too
  // where the fill is see-through. 0 is no outline.
  stroke: string;
  strokeWidth: number;
}

export interface ImageCanvasItem extends BaseCanvasItem {
  kind: 'image';
  src: string;
  mimeType: string;
  originalWidth: number;
  originalHeight: number;
  crop: ImageCropRect;
  sourceTransform: ImageSourceTransform;
  mirrorHorizontal: boolean;
  // The image's one ratio lock: its handles on the canvas, a group resize
  // and a size typed in the inspector all keep its proportions.
  preserveAspectRatio: boolean;
  adjustments: ImageAdjustments;
}

export interface RectangleCanvasItem extends BaseCanvasItem, GradientFillItem {
  kind: 'rectangle';
  stroke: string;
  strokeWidth: number;
  cornerRadius: number;
}

export interface EllipseCanvasItem extends BaseCanvasItem, GradientFillItem {
  kind: 'ellipse';
  stroke: string;
  strokeWidth: number;
  // How much of the ellipse is drawn, in degrees: 360 is the whole ellipse,
  // 90 a quarter. The arc starts at 12 o'clock and runs clockwise; turning
  // the item turns where it starts. On a stretched ellipse it is the circle's
  // arc stretched with the box. The frame stays the whole ellipse's box.
  arcLength: number;
  // Closed: a wedge (a pie slice), filled, its outline running along the
  // curve and back through the centre. Open: the curve alone, never filled,
  // its ends square-cut, as a line's are. At 360 a closed ellipse is the
  // ellipse it always was and an open one is its ring.
  arcClosed: boolean;
}

export interface NgonCanvasItem extends BaseCanvasItem, GradientFillItem {
  kind: 'ngon';
  stroke: string;
  strokeWidth: number;
  sides: number;
}

export interface PolygonVertex {
  x: number;
  y: number;
}

export interface PolygonCanvasItem extends BaseCanvasItem, GradientFillItem {
  kind: 'polygon';
  stroke: string;
  strokeWidth: number;
  // Absolute canvas coordinates, in order; x/y/width/height hold the derived
  // AABB. A closed polygon has at least 3, a line at least 2. Edited via
  // on-canvas vertex handles; edge midpoints split into new vertices.
  vertices: PolygonVertex[];
  // When false the item is a LINE: the stroke runs along the vertex chain with
  // no closing edge and no fill, and hit-testing follows the stroke. The Line
  // tool creates these with two vertices; the Polygon tool creates closed
  // ones. There is no control to switch between the two.
  closed: boolean;
  // Corner-rounding radius in canvas units; 0 = sharp corners. Each corner's
  // trim is clamped to half its shorter adjacent edge, so any value is safe.
  curveRadius: number;
}

export interface GeneratorCanvasItem extends BaseCanvasItem {
  kind: 'generator';
  seed: number;
  generatorParams: GeneratorParams;
}

export type CanvasItem =
  | TextCanvasItem
  | ImageCanvasItem
  | RectangleCanvasItem
  | EllipseCanvasItem
  | NgonCanvasItem
  | PolygonCanvasItem
  | GeneratorCanvasItem;

export interface GroupNode {
  id: string;
  kind: 'group';
  name: string;
  locked: boolean;
  hidden: boolean;
  opacity: number;
  children: CanvasNode[];
}

export type CanvasNode = GroupNode | CanvasItem;

export type SelectionItemChange =
  | Partial<CanvasItem>
  | ((item: CanvasItem) => Partial<CanvasItem>);

export interface ProjectDocument {
  version: 2;
  name: string;
  canvas: CanvasSize;
  background: string;
  nodes: CanvasNode[];
  fonts: DocumentFontReference[];
}

export type ReorderMode = 'forward' | 'backward' | 'front' | 'back';

export interface UploadedFont {
  family: string;
  sourceName: string;
  weight: '400' | '700';
  style: 'normal' | 'italic';
  kind: 'bundled' | 'uploaded';
}

export interface GuideLine {
  orientation: 'vertical' | 'horizontal';
  position: number;
  /**
   * When set, `orientation` and `position` are in axes that start at `origin`
   * (stage coordinates) and are turned by `rotation` degrees, so the guide is
   * drawn slanted. Unset: stage axes.
   */
  frame?: { origin: { x: number; y: number }; rotation: number };
}

export interface SnapRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
