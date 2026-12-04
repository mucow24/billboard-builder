import { z } from 'zod';

import { documentToFileDto } from './documentCodec';
import { normalizeProjectDocument } from './documentNormalizer';
import type { CanvasNode, ProjectDocument } from './documentTypes';

const CanvasShadowSchema = z.object({
  color: z.string(),
  blur: z.number().nonnegative(),
  offsetX: z.number(),
  offsetY: z.number(),
  opacity: z.number().min(0).max(1),
});

const ImageAdjustmentsSchema = z.object({
  brightness: z.number().min(0).max(200),
  contrast: z.number().min(0).max(100),
  tintColor: z.string(),
  tintStrength: z.number().min(0).max(100),
});

const ImageCropRectSchema = z.object({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  width: z.number().positive(),
  height: z.number().positive(),
});

const ImageSourceTransformSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
});

const TextPaddingSchema = z.object({
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
  left: z.number(),
});

// The whole-number settings (counts, scanline pixels) are not required to be
// whole here: a decimal typed into one used to be saved as typed, and a canvas
// holding one must still open. The normalizer rounds them.
const BandsGeneratorParamsSchema = z.object({
  generatorType: z.literal('bands'),
  bandColorA: z.string(),
  bandColorB: z.string(),
  shadowColor: z.string(),
  stripeCount: z.number().min(1),
  stripeAngle: z.number(),
  stripeThickness: z.number().min(1),
  stripeSpacingJitter: z.number().min(0),
  stripeOffset: z.number(),
  stripeSkew: z.number().min(0),
  stripeContrast: z.number().min(0).max(1),
  stripeGlow: z.number().min(0).max(1),
  seedOverride: z.number().nullable(),
  // Absent in files saved before the bands were centered; the normalizer then
  // keeps the layer on its old layout.
  stripeCentered: z.boolean().optional(),
});

const BurstGeneratorParamsSchema = z.object({
  generatorType: z.literal('burst'),
  accentColor: z.string(),
  bandColorB: z.string(),
  burstRays: z.number().min(1),
  burstScale: z.number().min(0),
  opacity: z.number().min(0).max(1),
  offsetX: z.number(),
  offsetY: z.number(),
  rotation: z.number(),
});

const ZigzagsGeneratorParamsSchema = z.object({
  generatorType: z.literal('zigzags'),
  accentColor: z.string(),
  bandColorA: z.string(),
  count: z.number().min(0),
  zigzagAmplitude: z.number().min(0),
  thickness: z.number().min(0),
  opacity: z.number().min(0).max(1),
  seedOverride: z.number().nullable(),
});

const FlatGridGeneratorParamsSchema = z.object({
  generatorType: z.literal('flatGrid'),
  accentColor: z.string(),
  gridSpacingX: z.number().min(1),
  gridSpacingY: z.number().min(1),
  thickness: z.number().min(0),
  offsetX: z.number(),
  offsetY: z.number(),
  rotation: z.number(),
});

const PerspectiveGridGeneratorParamsSchema = z.object({
  generatorType: z.literal('perspectiveGrid'),
  bandColorB: z.string(),
  perspectiveHorizon: z.number(),
  perspectiveDepth: z.number().min(1),
  perspectiveNear: z.number(),
  perspectiveExtent: z.number(),
  thickness: z.number().min(0),
  perspectiveThicknessFalloff: z.number().min(0),
  perspectiveRows: z.number().min(0),
});

const ScanlinesGeneratorParamsSchema = z.object({
  generatorType: z.literal('scanlines'),
  scanlineColor: z.string(),
  // Absent in files saved before opacity had its own setting; the normalizer
  // then takes it from the color's alpha.
  opacity: z.number().min(0).max(1).optional(),
  scanlineHeight: z.number().min(1),
  scanlineSpacing: z.number().min(0),
});

const NoiseGeneratorParamsSchema = z.object({
  generatorType: z.literal('noise'),
  intensity: z.number().min(0).max(1),
  seedOverride: z.number().nullable(),
});

const VignetteGeneratorParamsSchema = z.object({
  generatorType: z.literal('vignette'),
  intensity: z.number().min(0).max(1),
});

// A missing type is off. A Shape Types toggle on two selected Shapes layers
// used to save only the type it turned as the whole set, and a type left out
// was not drawn, so off opens such a file looking as it was saved.
const ShapeTypesSchema = z.object({
  rect: z.boolean().default(false),
  diamond: z.boolean().default(false),
  triangle: z.boolean().default(false),
  circle: z.boolean().default(false),
  bar: z.boolean().default(false),
});

const ShapesGeneratorParamsSchema = z.object({
  generatorType: z.literal('shapes'),
  accentColor: z.string(),
  bandColorA: z.string(),
  bandColorB: z.string(),
  shapeTypes: ShapeTypesSchema,
  count: z.number().min(0),
  shapeMinSize: z.number().min(0),
  shapeMaxSize: z.number().min(0),
  rotation: z.number().min(0),
  opacity: z.number().min(0).max(1),
  shapeOutline: z.number().min(0),
  shapeMix: z.number().min(0).max(1),
  seedOverride: z.number().nullable(),
});

const GeneratorParamsSchema = z.discriminatedUnion('generatorType', [
  BandsGeneratorParamsSchema,
  BurstGeneratorParamsSchema,
  ZigzagsGeneratorParamsSchema,
  FlatGridGeneratorParamsSchema,
  PerspectiveGridGeneratorParamsSchema,
  ScanlinesGeneratorParamsSchema,
  NoiseGeneratorParamsSchema,
  VignetteGeneratorParamsSchema,
  ShapesGeneratorParamsSchema,
]);

const BaseCanvasItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['text', 'image', 'rectangle', 'ellipse', 'ngon', 'polygon', 'line', 'generator']),
  name: z.string().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
  rotation: z.number(),
  scaleX: z.number(),
  scaleY: z.number(),
  locked: z.boolean(),
  lockAspectRatio: z.boolean().optional(),
  hidden: z.boolean(),
  opacity: z.number().min(0).max(1),
  shadow: CanvasShadowSchema.optional(),
  blurRadius: z.number().nonnegative().optional(),
});

const TextCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('text'),
  text: z.string(),
  fontFamily: z.string(),
  fontSize: z.number().positive(),
  fontStyle: z.enum(['normal', 'italic']),
  fontWeight: z.enum(['normal', 'bold']),
  underline: z.boolean().optional(),
  strikethrough: z.boolean().optional(),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  align: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  lineHeight: z.number(),
  letterSpacing: z.number().optional(),
  padding: TextPaddingSchema.optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().nonnegative().optional(),
});

const ImageCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('image'),
  src: z.string(),
  mimeType: z.string(),
  originalWidth: z.number().positive(),
  originalHeight: z.number().positive(),
  crop: ImageCropRectSchema.optional(),
  sourceTransform: ImageSourceTransformSchema.optional(),
  mirrorHorizontal: z.boolean().optional(),
  preserveAspectRatio: z.boolean(),
  adjustments: ImageAdjustmentsSchema.optional(),
});

const RectangleCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('rectangle'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number().nonnegative(),
  cornerRadius: z.number().nonnegative(),
});

const EllipseCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ellipse'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number().nonnegative(),
});

const NgonCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ngon'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number().nonnegative(),
  sides: z.number().int().min(3),
});

const PolygonVertexSchema = z.object({
  x: z.number(),
  y: z.number(),
});

const PolygonCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('polygon'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number().nonnegative(),
  // A closed polygon needs 3; an open one (a line) needs 2. The normalizer
  // rebuilds a closed polygon that arrives with only 2.
  vertices: z.array(PolygonVertexSchema).min(2),
  closed: z.boolean().optional(),
  curveRadius: z.number().nonnegative().optional(),
});

// The old saved shape of a line. Still accepted; the normalizer turns it into
// an open polygon, which is how lines are saved now.
const LineCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('line'),
  stroke: z.string(),
  strokeWidth: z.number().positive(),
  startX: z.number().optional(),
  startY: z.number().optional(),
  endX: z.number().optional(),
  endY: z.number().optional(),
});

const GeneratorCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('generator'),
  seed: z.number(),
  generatorParams: GeneratorParamsSchema,
});

const CanvasItemSchema = z.discriminatedUnion('kind', [
  TextCanvasItemSchema,
  ImageCanvasItemSchema,
  RectangleCanvasItemSchema,
  EllipseCanvasItemSchema,
  NgonCanvasItemSchema,
  PolygonCanvasItemSchema,
  LineCanvasItemSchema,
  GeneratorCanvasItemSchema,
]);

const GroupFieldsSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('group'),
  name: z.string().min(1),
  // The normalizer takes a group saved without them as unlocked and visible.
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  opacity: z.number().min(0).max(1),
});

// A group holds nodes, so the node types refer to each other. TypeScript cannot
// infer a type that goes round a union, so these two are declared, and the
// schema is checked against them.
export interface FileGroupNode extends z.infer<typeof GroupFieldsSchema> {
  children: FileNode[];
}
export type FileNode = FileGroupNode | FileItem;

const GroupNodeSchema = GroupFieldsSchema.extend({
  get children(): z.ZodArray<z.ZodType<FileNode>> {
    return z.array(CanvasNodeSchema);
  },
});

const CanvasNodeSchema: z.ZodType<FileNode> = z.discriminatedUnion('kind', [
  GroupNodeSchema,
  CanvasItemSchema,
]);

const ProjectFileSchema = z.object({
  version: z.literal(2),
  name: z.string().optional(),
  canvas: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
    presetId: z.string().optional(),
  }),
  background: z.string(),
  nodes: z.array(CanvasNodeSchema),
  fonts: z.array(
    z.object({
      family: z.string(),
      sourceName: z.string(),
      kind: z.enum(['system', 'bundled', 'uploaded']),
    })
  ),
});

// What a file holds once the schema has accepted it: the normalizer's input.
// Its output is the strict document of documentTypes.ts. A file may leave out
// what older builds did not save, and may hold a line in its old shape.
export type FileBaseItem = z.infer<typeof BaseCanvasItemSchema>;
export type FileTextItem = z.infer<typeof TextCanvasItemSchema>;
export type FileImageItem = z.infer<typeof ImageCanvasItemSchema>;
export type FileRectangleItem = z.infer<typeof RectangleCanvasItemSchema>;
export type FileEllipseItem = z.infer<typeof EllipseCanvasItemSchema>;
export type FileNgonItem = z.infer<typeof NgonCanvasItemSchema>;
export type FilePolygonItem = z.infer<typeof PolygonCanvasItemSchema>;
export type FileLineItem = z.infer<typeof LineCanvasItemSchema>;
export type FileGeneratorItem = z.infer<typeof GeneratorCanvasItemSchema>;
export type FileGeneratorParams = z.infer<typeof GeneratorParamsSchema>;
export type FileBandsParams = z.infer<typeof BandsGeneratorParamsSchema>;
export type FileScanlinesParams = z.infer<typeof ScanlinesGeneratorParamsSchema>;
export type FileItem = z.infer<typeof CanvasItemSchema>;
export type FileDocument = z.infer<typeof ProjectFileSchema>;

export function parseProjectDocument(input: unknown): ProjectDocument {
  return normalizeProjectDocument(ProjectFileSchema.parse(input));
}

export function parseCanvasNodes(input: unknown): CanvasNode[] {
  const nodes = z.array(CanvasNodeSchema).parse(input);
  return normalizeProjectDocument({ version: 2, nodes }).nodes;
}

export function serializeProjectDocument(document: ProjectDocument): string {
  return JSON.stringify(documentToFileDto(document), null, 2);
}
