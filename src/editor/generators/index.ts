import { bandsGeneratorSpec, type BandsGeneratorParams } from './bandsGenerator';
import { burstGeneratorSpec, type BurstGeneratorParams } from './burstGenerator';
import { flatGridGeneratorSpec, type FlatGridGeneratorParams } from './flatGridGenerator';
import { noiseGeneratorSpec, type NoiseGeneratorParams } from './noiseGenerator';
import { perspectiveGridGeneratorSpec, type PerspectiveGridGeneratorParams } from './perspectiveGridGenerator';
import { scanlinesGeneratorSpec, type ScanlinesGeneratorParams } from './scanlinesGenerator';
import { shapesGeneratorSpec, type ShapesGeneratorParams } from './shapesGenerator';
import { vignetteGeneratorSpec, type VignetteGeneratorParams } from './vignetteGenerator';
import { zigzagsGeneratorSpec, type ZigzagsGeneratorParams } from './zigzagsGenerator';

/** The settings of a generator layer: each generator's file declares its own. */
export type GeneratorParams =
  | BandsGeneratorParams
  | BurstGeneratorParams
  | ZigzagsGeneratorParams
  | FlatGridGeneratorParams
  | PerspectiveGridGeneratorParams
  | ScanlinesGeneratorParams
  | NoiseGeneratorParams
  | VignetteGeneratorParams
  | ShapesGeneratorParams;

export interface ToggleOption {
  key: string;
  label: string;
  icon?: string;
}

/** Slider and text-box limits of a numeric field; anything left out keeps the field's fixed value. */
export interface GeneratorFieldBounds {
  min?: number;
  max?: number;
  textMin?: number;
  textMax?: number;
}

export interface GeneratorFieldBoundsContext {
  /** Size of the document canvas, which is the area a generator draws across. */
  canvasWidth: number;
  canvasHeight: number;
  params: GeneratorParams;
}

export interface GeneratorFieldSpec {
  key: string;
  label: string;
  /** One or two sentences explaining the field, shown when the pointer rests on its label. */
  tooltip?: string;
  /** Limits that depend on the canvas size or on the layer's other settings. */
  getBounds?: (context: GeneratorFieldBoundsContext) => GeneratorFieldBounds;
  type: 'color' | 'range' | 'optionalNumber' | 'toggleGroup' | 'choice' | 'checkbox';
  min?: number;
  max?: number;
  textMin?: number;
  textMax?: number;
  step?: number;
  /**
   * A whole-number field, such as a count. The document normalizer rounds the
   * setting, so a decimal typed into its box is stored as the box shows it.
   */
  integer?: boolean;
  /**
   * A value the slider catches on: dragged to within `threshold` of `value`,
   * it lands on `value`. The text box takes any value.
   */
  detent?: { value: number; threshold: number };
  /**
   * The range a range field's value is moved into when a document is
   * normalized: when a file opens, and after every edit. Left out, that side
   * is open. These are the bounds files were checked against before a value
   * out of range stopped refusing the file, so
   * they are looser than `textMin` where files could hold less: a Shapes or
   * Zigzags count of 0 draws nothing, and opens as 0. A count's `fileMax` is
   * its `textMax`: a layer saved with a huge count froze the tab while
   * drawing, on every reload.
   */
  fileMin?: number;
  fileMax?: number;
  /**
   * For a color: it is the first color of a gradient, shown with the fill's
   * gradient widget (color, swap, second color, gradient on or off). The
   * second color and the switch are fields of their own, under these keys,
   * shown inside this field's widget, not on rows of their own
   * (`gradientOwnerOf`).
   */
  gradient?: { secondaryKey: string; enabledKey: string };
  /** Greyed out unless the on/off setting with this key is on. */
  enabledBy?: string;
  /** A toggle group's options, or a choice's: one of them, by key, is the setting. */
  options?: ToggleOption[];
}

export interface GeneratorSpec<TParams extends GeneratorParams = GeneratorParams> {
  type: TParams['generatorType'];
  label: string;
  fields: GeneratorFieldSpec[];
  createDefaultParams(): TParams;
  draw(ctx: CanvasRenderingContext2D, width: number, height: number, params: TParams, seed: number): void;
}

export type GeneratorType = GeneratorParams['generatorType'];

const generators: { readonly [P in GeneratorParams as P['generatorType']]: GeneratorSpec<P> } = {
  bands: bandsGeneratorSpec,
  burst: burstGeneratorSpec,
  zigzags: zigzagsGeneratorSpec,
  flatGrid: flatGridGeneratorSpec,
  perspectiveGrid: perspectiveGridGeneratorSpec,
  scanlines: scanlinesGeneratorSpec,
  noise: noiseGeneratorSpec,
  vignette: vignetteGeneratorSpec,
  shapes: shapesGeneratorSpec,
};

export function isGeneratorType(type: string): type is GeneratorType {
  return Object.hasOwn(generators, type);
}

/** The color field whose gradient widget shows the field under `key` (its second color or switch), if any. */
export function gradientOwnerOf(fields: readonly GeneratorFieldSpec[], key: string): GeneratorFieldSpec | undefined {
  return fields.find(({ gradient }) => gradient && (gradient.secondaryKey === key || gradient.enabledKey === key));
}

export function getGenerator(type: string): GeneratorSpec | undefined {
  return isGeneratorType(type) ? generators[type] : undefined;
}

/** The generator of a layer, whose type is one of them. */
export function generatorOfType(type: GeneratorType): GeneratorSpec {
  return generators[type];
}

export function getAllGenerators(): GeneratorSpec[] {
  return Object.values(generators);
}

/**
 * One setting of a generator, by the key its spec's field names. A spec names
 * its fields by string, so this is the one place a generator's settings are
 * read as a record.
 */
export function getGeneratorParam(params: GeneratorParams, key: string): unknown {
  return (params as unknown as Readonly<Record<string, unknown>>)[key];
}
