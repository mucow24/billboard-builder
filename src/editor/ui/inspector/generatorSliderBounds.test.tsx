import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { createGeneratorItem } from '../../document/documentDefaults';
import type { CanvasItem, GeneratorCanvasItem, SelectionItemChange } from '../../document/documentTypes';

import { SelectionInspector } from './SelectionInspector';

// The slider and text box bounds each generator's settings show, as the
// inspector renders them on the default 2048 x 2048 canvas. This table was a
// browser test; it needs nothing a browser has.

const CANVAS = { width: 2048, height: 2048 };

/** The inspector for one generator layer, applying its own changes as the editor does. */
function GeneratorInspector({ generatorType }: { generatorType: string }) {
  const [item, setItem] = useState<CanvasItem>(() => createGeneratorItem(generatorType, CANVAS.width, CANVAS.height));
  const applyChange = (change: SelectionItemChange) =>
    setItem((current) => ({ ...current, ...(typeof change === 'function' ? change(current) : change) }) as CanvasItem);
  return (
    <SelectionInspector
      availableFonts={[]}
      canvasSize={CANVAS}
      fonts={[]}
      onGroupOpacityChange={() => {}}
      onItemChange={applyChange}
      selectedItem={item}
      selectedItems={[item as GeneratorCanvasItem]}
      selectedNodeCount={1}
    />
  );
}

/**
 * The slider's range, and the text box's. The text box has the slider's range
 * unless `text` says otherwise: null for an end it does not limit.
 */
function expectRangeFieldBounds(
  label: string,
  bounds: { min: string; max: string; step: string },
  text: { min?: string | null; max?: string | null } = {},
) {
  const slider = screen.getByRole('slider', { name: label });
  const textBox = screen.getByRole('spinbutton', { name: `${label} value` });
  expect(slider, `${label} slider min`).toHaveAttribute('min', bounds.min);
  expect(slider, `${label} slider max`).toHaveAttribute('max', bounds.max);
  expect(slider, `${label} slider step`).toHaveAttribute('step', bounds.step);
  for (const end of ['min', 'max'] as const) {
    const limit = text[end] === undefined ? bounds[end] : text[end];
    if (limit === null) {
      expect(textBox, `${label} text box ${end}`).not.toHaveAttribute(end);
    } else {
      expect(textBox, `${label} text box ${end}`).toHaveAttribute(end, limit);
    }
  }
  expect(textBox, `${label} text box step`).toHaveAttribute('step', bounds.step);
}

describe('generator slider bounds in the inspector', () => {
  it('Diagonal Bands', () => {
    render(<GeneratorInspector generatorType="bands" />);
    expectRangeFieldBounds('Band Width Jitter', { min: '0', max: '5', step: '0.01' }, { max: null });
    expectRangeFieldBounds('Skew Intensity', { min: '0', max: '3', step: '0.01' }, { max: null });
  });

  it('Burst Rays', () => {
    render(<GeneratorInspector generatorType="burst" />);
    expectRangeFieldBounds('Ray Count', { min: '1', max: '48', step: '1' }, { max: '1000000' });
    // The sliders reach three quarters of the 2048 x 2048 default canvas, either way.
    expectRangeFieldBounds('Offset X', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
    expectRangeFieldBounds('Offset Y', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
  });

  it('Zigzags', () => {
    render(<GeneratorInspector generatorType="zigzags" />);
    expectRangeFieldBounds('Count', { min: '1', max: '48', step: '1' }, { max: '1000000' });
    expectRangeFieldBounds('Thickness', { min: '1', max: '64', step: '1' }, { max: null });
  });

  it('Flat Grid, whose offset sliders span one grid spacing and follow it', () => {
    render(<GeneratorInspector generatorType="flatGrid" />);
    expectRangeFieldBounds('Thickness', { min: '1', max: '64', step: '1' }, { max: null });
    const offsetXSlider = screen.getByRole('slider', { name: 'Offset X' });
    expect(offsetXSlider).toHaveAttribute('min', '0');
    expect(offsetXSlider).toHaveAttribute('max', '40');

    const spacingX = screen.getByRole('spinbutton', { name: 'Spacing X value' });
    fireEvent.change(spacingX, { target: { value: '10' } });
    fireEvent.blur(spacingX);
    expect(screen.getByRole('slider', { name: 'Offset X' })).toHaveAttribute('max', '10');
    expect(screen.getByRole('slider', { name: 'Offset Y' })).toHaveAttribute('max', '40');
  });

  it('Noise', () => {
    render(<GeneratorInspector generatorType="noise" />);
    expectRangeFieldBounds('Intensity', { min: '0', max: '1', step: '0.001' });
  });

  it('Shapes', () => {
    render(<GeneratorInspector generatorType="shapes" />);
    expectRangeFieldBounds('Count', { min: '1', max: '256', step: '1' }, { max: '1000000' });
    expectRangeFieldBounds('Min Size', { min: '1', max: '384', step: '1' }, { max: null });
    expectRangeFieldBounds('Max Size', { min: '1', max: '384', step: '1' }, { max: null });
    expectRangeFieldBounds('Rotation', { min: '0', max: '1', step: '0.01' });
  });
});
