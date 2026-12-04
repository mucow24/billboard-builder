import type { CanvasItem, GeneratorCanvasItem } from '../../../document/documentTypes';
import {
  getGenerator,
  getGeneratorParam,
  type GeneratorFieldBounds,
  type GeneratorFieldSpec,
} from '../../../generators';
import { BLUR_SECTION, openSection } from './commonFields';
import type { Field, Section } from './fieldTypes';

/**
 * Decimal places a field shows: as many as its step has, so a value the
 * slider can reach (0.09 at a step of 0.01) is not shown rounded to 0.1.
 */
function digitsForStep(step: number | undefined): number {
  if (step === undefined || !Number.isFinite(step) || step <= 0) {
    return 1;
  }
  const decimals = String(step).split('.')[1];
  return decimals ? decimals.length : 0;
}

/** One of the item's generator settings; undefined for an item that is not a generator. */
const paramOf = (item: CanvasItem, key: string) =>
  item.kind === 'generator' ? getGeneratorParam(item.generatorParams, key) : undefined;

/** The item with one generator setting replaced; no change for an item that is not a generator. */
function withParam(item: CanvasItem, key: string, value: unknown): Partial<CanvasItem> {
  if (item.kind !== 'generator') return {};
  return { generatorParams: { ...item.generatorParams, [key]: value } } as Partial<CanvasItem>;
}

/** Whether the option is on in a toggle group's set; a set that is missing has every option off. */
function hasOption(item: CanvasItem, key: string, optionKey: string): boolean {
  const set = paramOf(item, key);
  return typeof set === 'object' && set !== null && (set as Record<string, unknown>)[optionKey] === true;
}

/**
 * What a setting shows for a selection of generators of different kinds that
 * name it differently: the settings some kinds share by key. A kind's own
 * label stays wherever the kinds agree on it.
 */
const GENERIC_SETTINGS: Readonly<Record<string, { label?: string; tooltip: string }>> = {
  accentColor: { label: 'Accent Color', tooltip: "The pattern's accent color. Each kind of generator uses it in its own way." },
  bandColorA: { label: 'Color A', tooltip: "One of the pattern's colors. Each kind of generator uses it in its own way." },
  bandColorB: { label: 'Color B', tooltip: "One of the pattern's colors. Each kind of generator uses it in its own way." },
  count: { tooltip: 'Number of lines or shapes drawn.' },
  intensity: { tooltip: 'Strength of the effect, from 0 (none) to 1 (strongest).' },
  offsetX: { tooltip: 'Move the pattern left or right, in pixels.' },
  offsetY: { tooltip: 'Move the pattern up or down, in pixels.' },
  opacity: { tooltip: 'Transparency of the pattern, from 0 (invisible) to 1 (solid).' },
  rotation: { tooltip: 'Turn the pattern. Each kind of generator measures it in its own way.' },
  thickness: { tooltip: 'Width of the lines, in pixels.' },
};

function generatorField(field: GeneratorFieldSpec, bounds: GeneratorFieldBounds): Field {
  const base = {
    key: `gen_${field.key}`,
    label: field.label,
    tooltip: field.tooltip,
    generic: GENERIC_SETTINGS[field.key],
  };

  if (field.type === 'toggleGroup') {
    // An option is read and written by itself, and each item merges it into
    // its own set: a multi-selection's items keep the rest of their sets.
    return {
      ...base,
      widget: 'toggles',
      options: field.options ?? [],
      get: (item, optionKey) => hasOption(item, field.key, optionKey),
      set: (item, optionKey, on) => {
        const set = paramOf(item, field.key);
        return withParam(item, field.key, { ...(typeof set === 'object' ? set : {}), [optionKey]: on });
      },
    };
  }

  if (field.type === 'color') {
    return {
      ...base,
      widget: 'color',
      get: (item) => {
        const color = paramOf(item, field.key);
        return typeof color === 'string' ? color : '';
      },
      set: (item, color) => withParam(item, field.key, color),
    };
  }

  return {
    ...base,
    widget: 'number',
    min: bounds.min ?? field.min,
    max: bounds.max ?? field.max,
    textMin: bounds.textMin ?? field.textMin,
    textMax: bounds.textMax ?? field.textMax,
    step: field.step,
    digits: digitsForStep(field.step),
    integer: field.integer,
    slider: field.type === 'range',
    // An optional number that is not set (null) reads 0.
    get: (item) => {
      const value = paramOf(item, field.key);
      return typeof value === 'number' ? value : 0;
    },
    // 0 clears an optional number.
    set: (item, value) =>
      withParam(item, field.key, field.type === 'optionalNumber' && (value === 0 || Number.isNaN(value)) ? null : value),
  };
}

/**
 * A generator's sections: its own, built from its spec, the only table that
 * is computed, and Blur. `canvasSize` is the document canvas, which a
 * generator draws across and which some limits depend on. Without it the
 * layer's own box stands in: a new generator layer is canvas-sized.
 */
export function generatorSections(
  item: GeneratorCanvasItem,
  canvasSize: { height: number; width: number } = item,
): readonly Section[] {
  const spec = getGenerator(item.generatorParams.generatorType);
  if (!spec) return [BLUR_SECTION];

  const boundsContext = {
    canvasWidth: canvasSize.width,
    canvasHeight: canvasSize.height,
    params: item.generatorParams,
  };
  const fields = spec.fields.map((field) => generatorField(field, field.getBounds?.(boundsContext) ?? {}));
  return [openSection('generator', spec.label, fields), BLUR_SECTION];
}
