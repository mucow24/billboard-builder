import type { CanvasItem, GeneratorCanvasItem } from '../../../document/documentTypes';
import {
  getGenerator,
  getGeneratorParam,
  gradientOwnerOf,
  type GeneratorFieldBounds,
  type GeneratorFieldSpec,
} from '../../../generators';
import { BLUR_SECTION, OPACITY_SECTION, openSection } from './commonFields';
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

/** The item with generator settings replaced; no change for an item that is not a generator. */
function withParams(item: CanvasItem, values: Readonly<Record<string, unknown>>): Partial<CanvasItem> {
  if (item.kind !== 'generator') return {};
  return { generatorParams: { ...item.generatorParams, ...values } } as Partial<CanvasItem>;
}

/** The item with one generator setting replaced; no change for an item that is not a generator. */
function withParam(item: CanvasItem, key: string, value: unknown): Partial<CanvasItem> {
  return withParams(item, { [key]: value });
}

/** Whether the option is on in a toggle group's set; a set that is missing has every option off. */
function hasOption(item: CanvasItem, key: string, optionKey: string): boolean {
  const set = paramOf(item, key);
  return typeof set === 'object' && set !== null && (set as Record<string, unknown>)[optionKey] === true;
}

/**
 * A setting of one kind of generator. Kinds reuse keys with other meanings
 * (`rotation` is degrees in Burst and Flat Grid and a fraction of a turn in
 * Shapes; `offsetX` spans the canvas in Burst and one cell in Flat Grid), so a
 * setting is scoped to its kind: a selection of generators of several kinds
 * shares none of them.
 */
function generatorField(
  generatorType: string,
  field: GeneratorFieldSpec,
  bounds: GeneratorFieldBounds,
): Field {
  const { enabledBy } = field;
  const base = {
    key: `gen_${field.key}`,
    label: field.label,
    tooltip: field.tooltip,
    scope: generatorType,
    ...(enabledBy && { disabled: (items: readonly CanvasItem[]) => items.every((item) => paramOf(item, enabledBy) !== true) }),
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

  if (field.type === 'choice') {
    const options = field.options ?? [];
    return {
      ...base,
      widget: 'segmented',
      options: options.map((option) => ({ label: option.label, value: option.key })),
      buttons: Object.fromEntries(
        options.map((option) => [option.key, { ariaLabel: option.label, glyph: option.icon ?? option.label }]),
      ),
      get: (item) => {
        const chosen = paramOf(item, field.key);
        return typeof chosen === 'string' ? chosen : '';
      },
      set: (item, chosen) => withParam(item, field.key, chosen),
    };
  }

  if (field.type === 'checkbox') {
    return {
      ...base,
      widget: 'checkbox',
      get: (item) => paramOf(item, field.key) === true,
      set: (item, on) => withParam(item, field.key, on),
    };
  }

  if (field.type === 'color' && field.gradient) {
    const { secondaryKey, enabledKey } = field.gradient;
    const colorOf = (item: CanvasItem, key: string) => {
      const color = paramOf(item, key);
      return typeof color === 'string' ? color : '';
    };
    const secondary = getGenerator(generatorType)?.fields.find(({ key }) => key === secondaryKey);
    return {
      ...base,
      widget: 'gradientFill',
      row: { secondaryLabel: secondary?.label ?? 'Secondary color' },
      get: (item) => colorOf(item, field.key),
      parts: {
        secondaryFill: (item) => colorOf(item, secondaryKey),
        gradientEnabled: (item) => paramOf(item, enabledKey) === true,
      },
      apply: (item, action) => {
        switch (action.kind) {
          case 'primaryColor':
            return withParam(item, field.key, action.value);
          case 'secondaryColor':
            return withParam(item, secondaryKey, action.value);
          case 'swap':
            return withParams(item, { [field.key]: colorOf(item, secondaryKey), [secondaryKey]: colorOf(item, field.key) });
          case 'toggleGradient':
            return withParam(item, enabledKey, action.value);
        }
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
    sliderDetentValue: field.detent?.value,
    sliderDetentThreshold: field.detent?.threshold,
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
 * is computed, then Opacity and Blur. `canvasSize` is the document canvas,
 * which a generator draws across and which some limits depend on. Without it
 * the layer's own box stands in: a new generator layer is canvas-sized.
 */
export function generatorSections(
  item: GeneratorCanvasItem,
  canvasSize: { height: number; width: number } = item,
): readonly Section[] {
  const spec = getGenerator(item.generatorParams.generatorType);
  if (!spec) return [OPACITY_SECTION, BLUR_SECTION];

  const boundsContext = {
    canvasWidth: canvasSize.width,
    canvasHeight: canvasSize.height,
    params: item.generatorParams,
  };
  const fields = spec.fields.filter((field) => !gradientOwnerOf(spec.fields, field.key)).map((field) =>
    generatorField(item.generatorParams.generatorType, field, field.getBounds?.(boundsContext) ?? {}),
  );
  return [openSection('generator', spec.label, fields), OPACITY_SECTION, BLUR_SECTION];
}
