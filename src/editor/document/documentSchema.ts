import { z } from 'zod';

import { documentToFileDto } from './documentCodec';
import { normalizeProjectDocument, type NoteClamped } from './documentNormalizer';
import type { CanvasNode, ProjectDocument } from './documentTypes';

// The schema checks the shape of a file only: which fields there are and of
// what type. It holds no ranges. A number outside the range the editor keeps
// it in is moved into it by the normalizer, and opening the file says so in
// one console line (decision 16 of the plan to A); the file used to be
// refused.

const CanvasShadowSchema = z.object({
  color: z.string(),
  blur: z.number(),
  offsetX: z.number(),
  offsetY: z.number(),
  opacity: z.number(),
});

const ImageAdjustmentsSchema = z.object({
  brightness: z.number(),
  contrast: z.number(),
  tintColor: z.string(),
  tintStrength: z.number(),
});

const ImageCropRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const ImageSourceTransformSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  rotation: z.number(),
});

const TextPaddingSchema = z.object({
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
  left: z.number(),
});

// A decimal in a whole-number setting (counts, scanline pixels) is not an
// error either: one typed into its box used to be saved as typed. The
// normalizer rounds it, without a note.
const BandsGeneratorParamsSchema = z.object({
  generatorType: z.literal('bands'),
  bandColorA: z.string(),
  bandColorB: z.string(),
  shadowColor: z.string(),
  stripeCount: z.number(),
  stripeAngle: z.number(),
  stripeThickness: z.number(),
  stripeSpacingJitter: z.number(),
  stripeOffset: z.number(),
  stripeSkew: z.number(),
  stripeContrast: z.number(),
  stripeGlow: z.number(),
  seedOverride: z.number().nullable(),
  // Absent in files saved before the bands were centered; the normalizer then
  // keeps the layer on its old layout.
  stripeCentered: z.boolean().optional(),
});

const BurstGeneratorParamsSchema = z.object({
  generatorType: z.literal('burst'),
  accentColor: z.string(),
  bandColorB: z.string(),
  burstRays: z.number(),
  burstScale: z.number(),
  opacity: z.number(),
  offsetX: z.number(),
  offsetY: z.number(),
  rotation: z.number(),
});

const ZigzagsGeneratorParamsSchema = z.object({
  generatorType: z.literal('zigzags'),
  accentColor: z.string(),
  bandColorA: z.string(),
  count: z.number(),
  zigzagAmplitude: z.number(),
  thickness: z.number(),
  opacity: z.number(),
  seedOverride: z.number().nullable(),
});

const FlatGridGeneratorParamsSchema = z.object({
  generatorType: z.literal('flatGrid'),
  accentColor: z.string(),
  gridSpacingX: z.number(),
  gridSpacingY: z.number(),
  thickness: z.number(),
  offsetX: z.number(),
  offsetY: z.number(),
  rotation: z.number(),
});

const PerspectiveGridGeneratorParamsSchema = z.object({
  generatorType: z.literal('perspectiveGrid'),
  bandColorB: z.string(),
  perspectiveHorizon: z.number(),
  perspectiveDepth: z.number(),
  perspectiveNear: z.number(),
  perspectiveExtent: z.number(),
  thickness: z.number(),
  perspectiveThicknessFalloff: z.number(),
  perspectiveRows: z.number(),
});

const ScanlinesGeneratorParamsSchema = z.object({
  generatorType: z.literal('scanlines'),
  scanlineColor: z.string(),
  // Absent in files saved before opacity had its own setting; the normalizer
  // then takes it from the color's alpha.
  opacity: z.number().optional(),
  scanlineHeight: z.number(),
  scanlineSpacing: z.number(),
});

const NoiseGeneratorParamsSchema = z.object({
  generatorType: z.literal('noise'),
  intensity: z.number(),
  seedOverride: z.number().nullable(),
});

const VignetteGeneratorParamsSchema = z.object({
  generatorType: z.literal('vignette'),
  intensity: z.number(),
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
  count: z.number(),
  shapeMinSize: z.number(),
  shapeMaxSize: z.number(),
  rotation: z.number(),
  opacity: z.number(),
  shapeOutline: z.number(),
  shapeMix: z.number(),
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
  id: z.string(),
  kind: z.enum(['text', 'image', 'rectangle', 'ellipse', 'ngon', 'polygon', 'line', 'generator']),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  rotation: z.number(),
  scaleX: z.number(),
  scaleY: z.number(),
  locked: z.boolean(),
  lockAspectRatio: z.boolean().optional(),
  hidden: z.boolean(),
  opacity: z.number(),
  shadow: CanvasShadowSchema.optional(),
  blurRadius: z.number().optional(),
});

const TextCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('text'),
  text: z.string(),
  fontFamily: z.string(),
  fontSize: z.number(),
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
  strokeWidth: z.number().optional(),
});

const ImageCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('image'),
  src: z.string(),
  mimeType: z.string(),
  originalWidth: z.number(),
  originalHeight: z.number(),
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
  strokeWidth: z.number(),
  cornerRadius: z.number(),
});

const EllipseCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ellipse'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number(),
});

const NgonCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ngon'),
  fill: z.string(),
  secondaryFill: z.string().optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: z.string(),
  strokeWidth: z.number(),
  sides: z.number(),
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
  strokeWidth: z.number(),
  // A closed polygon needs 3; an open one (a line) needs 2. The normalizer
  // rebuilds one that arrives with fewer from its box.
  vertices: z.array(PolygonVertexSchema),
  closed: z.boolean().optional(),
  curveRadius: z.number().optional(),
});

// The old saved shape of a line. Still accepted; the normalizer turns it into
// an open polygon, which is how lines are saved now.
const LineCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('line'),
  stroke: z.string(),
  strokeWidth: z.number(),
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
  id: z.string(),
  kind: z.literal('group'),
  name: z.string(),
  // The normalizer takes a group saved without them as unlocked and visible.
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  opacity: z.number(),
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
    width: z.number(),
    height: z.number(),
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

/**
 * Opens a document: a project file, the saved canvas or one in the library.
 * Throws when it is not one. A value out of range does not stop it; it is
 * moved into range, and the values that were are listed in one console line.
 */
export function parseProjectDocument(input: unknown): ProjectDocument {
  const file = ProjectFileSchema.parse(input);
  return reportingClamps((note) => normalizeProjectDocument(file, note));
}

/** Opens nodes copied to the clipboard or kept as a favourite, as `parseProjectDocument` opens a document. */
export function parseCanvasNodes(input: unknown): CanvasNode[] {
  const nodes = z.array(CanvasNodeSchema).parse(input);
  return reportingClamps((note) => normalizeProjectDocument({ version: 2, nodes }, note)).nodes;
}

function reportingClamps<T>(open: (note: NoteClamped) => T): T {
  const clamped: string[] = [];
  const opened = open((field) => clamped.push(field));
  if (clamped.length > 0) {
    console.warn(
      `Opened with ${clamped.length} ${clamped.length === 1 ? 'value' : 'values'} out of range, each moved into range: ${clamped.join('; ')}.`,
    );
  }
  return opened;
}

export function serializeProjectDocument(document: ProjectDocument): string {
  return JSON.stringify(documentToFileDto(document), null, 2);
}
