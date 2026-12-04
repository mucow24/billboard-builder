import type { CanvasItem, GeneratorCanvasItem } from '../../../document/documentTypes';
import {
  getGenerator,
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

function generatorField(field: GeneratorFieldSpec, bounds: GeneratorFieldBounds): Field {
  const key = `gen_${field.key}`;
  const base = { key, label: field.label, tooltip: field.tooltip };

  if (field.type === 'toggleGroup') {
    const options = field.options ?? [];
    const setOf = (item: CanvasItem) =>
      item.kind === 'generator'
        ? (item.generatorParams as unknown as Record<string, Record<string, boolean> | undefined>)[field.key]
        : undefined;
    // Each option commits only its own key, and each item merges it into its
    // own set: a multi-selection's items keep the rest of their sets. A part
    // per option carries its state, so each shows its own "mixed".
    return {
      ...base,
      widget: 'toggles',
      options,
      get: () => null,
      parts: Object.fromEntries(
        options.map((option) => [option.key, (item: CanvasItem) => setOf(item)?.[option.key] === true]),
      ),
      apply: (item, { key: optionKey, value }) => {
        if (item.kind !== 'generator') return {};
        return {
          generatorParams: { ...item.generatorParams, [field.key]: { ...setOf(item), [optionKey]: value } },
        } as Partial<CanvasItem>;
      },
    };
  }

  if (field.type === 'color') {
    return {
      ...base,
      widget: 'color',
      get: (item) =>
        item.kind === 'generator'
          ? (item.generatorParams as unknown as Record<string, unknown>)[field.key] as string
          : '',
      set: (item, value) => {
        if (item.kind !== 'generator') return {};
        return {
          generatorParams: { ...item.generatorParams, [field.key]: value },
        } as Partial<CanvasItem>;
      },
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
    get: (item) =>
      item.kind === 'generator'
        ? ((item.generatorParams as unknown as Record<string, unknown>)[field.key] as number) ?? 0
        : 0,
    set: (item, nextValue) => {
      if (item.kind !== 'generator') return {};
      const value = field.type === 'optionalNumber' && (nextValue === 0 || Number.isNaN(nextValue))
        ? null
        : nextValue;
      return {
        generatorParams: { ...item.generatorParams, [field.key]: value },
      } as Partial<CanvasItem>;
    },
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
