import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createGeneratorItem } from '../../document/documentDefaults';
import { renderSelectionInspector } from '../../../test/renderInspector';

// The slider and text box bounds each generator's settings show, as the
// inspector renders them on the default 2048 x 2048 canvas. This table was a
// browser test; it needs nothing a browser has.

const CANVAS = { width: 2048, height: 2048 };

/** The inspector for one generator layer, over the editor store, which applies its changes. */
function renderGeneratorInspector(generatorType: string) {
  renderSelectionInspector({
    canvasSize: CANVAS,
    selectedItem: createGeneratorItem(generatorType, CANVAS.width, CANVAS.height),
  });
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
    renderGeneratorInspector('bands');
    expectRangeFieldBounds('Band Width Jitter', { min: '0', max: '5', step: '0.01' }, { max: null });
    expectRangeFieldBounds('Skew Intensity', { min: '0', max: '3', step: '0.01' }, { max: null });
    // Moved as Burst's centre is: three quarters of the 2048 x 2048 default canvas, either way.
    expectRangeFieldBounds('Offset X', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
    expectRangeFieldBounds('Offset Y', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
  });

  it('Perspective Grid', () => {
    renderGeneratorInspector('perspectiveGrid');
    expectRangeFieldBounds('Front height', { min: '-1', max: '1', step: '0.01' }, { min: null, max: null });
    expectRangeFieldBounds('Back height', { min: '-1', max: '1', step: '0.01' }, { min: null, max: null });
    expectRangeFieldBounds('Depth', { min: '0', max: '1', step: '0.01' });
    expectRangeFieldBounds('Width', { min: '0', max: '2', step: '0.01' }, { max: null });
    expectRangeFieldBounds('Offset X', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
    expectRangeFieldBounds('Offset Y', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
    expectRangeFieldBounds('Rotation', { min: '-180', max: '180', step: '1' }, { min: null, max: null });
  });

  it('Burst Rays', () => {
    renderGeneratorInspector('burst');
    expectRangeFieldBounds('Ray Count', { min: '1', max: '48', step: '1' }, { max: '1000000' });
    // The sliders reach three quarters of the 2048 x 2048 default canvas, either way.
    expectRangeFieldBounds('Offset X', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
    expectRangeFieldBounds('Offset Y', { min: '-1536', max: '1536', step: '1' }, { min: null, max: null });
  });

  it('Zigzags', () => {
    renderGeneratorInspector('zigzags');
    expectRangeFieldBounds('Count', { min: '1', max: '48', step: '1' }, { max: '1000000' });
    expectRangeFieldBounds('Thickness', { min: '1', max: '64', step: '1' }, { max: null });
  });

  it('Flat Grid, whose offset sliders span one grid spacing and follow it', () => {
    renderGeneratorInspector('flatGrid');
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
    renderGeneratorInspector('noise');
    expectRangeFieldBounds('Intensity', { min: '0', max: '1', step: '0.001' });
  });

  it('Shapes', () => {
    renderGeneratorInspector('shapes');
    expectRangeFieldBounds('Count', { min: '1', max: '1024', step: '1' }, { max: '1000000' });
    expectRangeFieldBounds('Min Size', { min: '1', max: '384', step: '1' }, { max: null });
    expectRangeFieldBounds('Max Size', { min: '1', max: '384', step: '1' }, { max: null });
    expectRangeFieldBounds('Rotation', { min: '0', max: '1', step: '0.01' });
  });

  it('Perspective Grid: the Back height and Rotation sliders catch at 0; their boxes take any value', () => {
    renderGeneratorInspector('perspectiveGrid');
    const backHeight = screen.getByRole('slider', { name: 'Back height' });
    fireEvent.change(backHeight, { target: { value: '0.5' } });
    expect(screen.getByRole('spinbutton', { name: 'Back height value' })).toHaveValue(0.5);
    fireEvent.change(backHeight, { target: { value: '0.02' } });
    expect(screen.getByRole('spinbutton', { name: 'Back height value' })).toHaveValue(0);
    fireEvent.change(backHeight, { target: { value: '-0.04' } });
    expect(screen.getByRole('spinbutton', { name: 'Back height value' })).toHaveValue(-0.04);

    const rotation = screen.getByRole('slider', { name: 'Rotation' });
    fireEvent.change(rotation, { target: { value: '4' } });
    expect(screen.getByRole('spinbutton', { name: 'Rotation value' })).toHaveValue(0);
    fireEvent.change(rotation, { target: { value: '6' } });
    expect(screen.getByRole('spinbutton', { name: 'Rotation value' })).toHaveValue(6);

    const box = screen.getByRole('spinbutton', { name: 'Back height value' });
    fireEvent.change(box, { target: { value: '0.02' } });
    fireEvent.blur(box);
    expect(screen.getByRole('spinbutton', { name: 'Back height value' })).toHaveValue(0.02);
  });
});
