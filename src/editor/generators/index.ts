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
  type: 'color' | 'range' | 'optionalNumber' | 'toggleGroup';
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
  options?: ToggleOption[];
}

export interface GeneratorSpec<TParams extends GeneratorParams = GeneratorParams> {
  type: TParams['generatorType'];
  label: string;
  fields: GeneratorFieldSpec[];
  createDefaultParams(): TParams;
  draw(ctx: CanvasRenderingContext2D, width: number, height: number, params: TParams, seed: number): void;
}

const generators: Record<string, GeneratorSpec> = {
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

export function getGenerator(type: string): GeneratorSpec | undefined {
  return generators[type];
}

export function getAllGenerators(): GeneratorSpec[] {
  return Object.values(generators);
}
