import { z } from 'zod';

import { isGeneratorType, type GeneratorType } from '../generators';
import { normalizeProjectDocument, withUniqueNodeIds, type NoteClamped } from './documentNormalizer';
import type { CanvasNode, ProjectDocument } from './documentTypes';

// The schema checks the shape of a file only: which fields there are and of
// what type. It holds no ranges. A number outside the range the editor keeps
// it in is moved into it by the normalizer, and opening the file says so in
// one console line; the file used to be
// refused.

// A colour field. The schema takes any string; the normalizer keeps a hex
// colour or a CSS colour name as its long hex and reads anything else as
// missing (see `normalizeColor`). The mark lets a test find every colour field
// from the schema (documentColors.test.ts), so one added without that step
// fails it.
const ColorSchema = z.string().meta({ colour: true });

const CanvasShadowSchema = z.object({
  color: ColorSchema,
  blur: z.number(),
  offsetX: z.number(),
  offsetY: z.number(),
  opacity: z.number(),
});

const ImageAdjustmentsSchema = z.object({
  brightness: z.number(),
  contrast: z.number(),
  tintColor: ColorSchema,
  tintStrength: z.number(),
  // Files saved before Saturation have none; it reads as 100.
  saturation: z.number().optional(),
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

// Generator settings are checked against the generator's field list by the
// normalizer, one field at a time (see `normalizeGeneratorParams`), so the
// schema asks only for a known generatorType and keeps every other key for it.
// A setting that is missing or of the wrong type takes its default.
const GeneratorParamsSchema = z.looseObject({
  generatorType: z.custom<GeneratorType>(
    (value) => typeof value === 'string' && isGeneratorType(value),
    'Expected a known generator type',
  ),
});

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
  fill: ColorSchema,
  secondaryFill: ColorSchema.optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  align: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  lineHeight: z.number(),
  letterSpacing: z.number().optional(),
  padding: TextPaddingSchema.optional(),
  stroke: ColorSchema.optional(),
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
  fill: ColorSchema,
  secondaryFill: ColorSchema.optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: ColorSchema,
  strokeWidth: z.number(),
  cornerRadius: z.number(),
});

const EllipseCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ellipse'),
  fill: ColorSchema,
  secondaryFill: ColorSchema.optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: ColorSchema,
  strokeWidth: z.number(),
  // Files saved before arcs open as whole, closed ellipses.
  arcLength: z.number().optional(),
  arcClosed: z.boolean().optional(),
});

const NgonCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('ngon'),
  fill: ColorSchema,
  secondaryFill: ColorSchema.optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: ColorSchema,
  strokeWidth: z.number(),
  sides: z.number(),
});

const PolygonVertexSchema = z.object({
  x: z.number(),
  y: z.number(),
});

const PolygonCanvasItemSchema = BaseCanvasItemSchema.extend({
  kind: z.literal('polygon'),
  fill: ColorSchema,
  secondaryFill: ColorSchema.optional(),
  gradientEnabled: z.boolean().optional(),
  gradientAngle: z.number().optional(),
  stroke: ColorSchema,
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
  stroke: ColorSchema,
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

export const ProjectFileSchema = z.object({
  version: z.literal(2),
  name: z.string().optional(),
  canvas: z.object({
    width: z.number(),
    height: z.number(),
    presetId: z.string().optional(),
  }),
  background: ColorSchema,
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
export type FileItem = z.infer<typeof CanvasItemSchema>;
export type FileDocument = z.infer<typeof ProjectFileSchema>;

/**
 * Opens a document: a project file, the saved canvas or one in the library.
 * Throws when it is not one. A value out of range does not stop it; it is
 * moved into range, and the values that were are listed in one console line.
 * A generator setting of the wrong type, or a colour field that holds no
 * colour, does not stop it either: it is read as missing, and such settings
 * are listed in a second line.
 */
export function parseProjectDocument(input: unknown): ProjectDocument {
  const file = ProjectFileSchema.parse(input);
  return reportingClamps((note) => {
    const document = normalizeProjectDocument(file, note);
    const nodes = withUniqueNodeIds(document.nodes, note);
    return nodes === document.nodes ? document : { ...document, nodes };
  });
}

/** Opens nodes copied to the clipboard or kept as a favourite, as `parseProjectDocument` opens a document. */
export function parseCanvasNodes(input: unknown): CanvasNode[] {
  const nodes = z.array(CanvasNodeSchema).parse(input);
  return reportingClamps((note) => withUniqueNodeIds(normalizeProjectDocument({ version: 2, nodes }, note).nodes, note));
}

function reportingClamps<T>(open: (note: NoteClamped) => T): T {
  const clamped: string[] = [];
  const wrongType: string[] = [];
  const renamed: string[] = [];
  const opened = open((field, repair) =>
    (repair === 'wrongType' ? wrongType : repair === 'renamed' ? renamed : clamped).push(field),
  );
  if (clamped.length > 0) {
    console.warn(
      `Opened with ${clamped.length} ${clamped.length === 1 ? 'value' : 'values'} out of range, each moved into range: ${clamped.join('; ')}.`,
    );
  }
  if (wrongType.length > 0) {
    console.warn(
      `Opened with ${wrongType.length} ${wrongType.length === 1 ? 'setting' : 'settings'} of the wrong type, each read as missing: ${wrongType.join('; ')}.`,
    );
  }
  if (renamed.length > 0) {
    console.warn(
      `Opened with ${renamed.length} ${renamed.length === 1 ? 'node' : 'nodes'} whose id an earlier one had, each given a new id: ${renamed.join('; ')}.`,
    );
  }
  return opened;
}

/**
 * A document as a file. The document holds only what a file holds (the
 * schema's `FileDocument` accepts it as it is), so it is written as it is.
 */
export function serializeProjectDocument(document: ProjectDocument): string {
  const file: FileDocument = document;
  return JSON.stringify(file, null, 2);
}
