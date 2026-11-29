import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ColorPickerControl } from './ColorPickerControl';

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <ColorPickerControl label="Fill" value={value} onChange={setValue} inline />
      <output data-testid="value">{value}</output>
    </>
  );
}

function openPicker(initial = '#0000ffff') {
  render(<Harness initial={initial} />);
  fireEvent.click(screen.getByRole('button', { name: 'Fill' }));
}

function slide(channel: 'hue' | 'saturation' | 'lightness', value: number) {
  fireEvent.change(screen.getByLabelText(`Fill ${channel}`), { target: { value: String(value) } });
}

const storedValue = () => screen.getByTestId('value').textContent;

describe('ColorPickerControl HSL sliders keep hue and saturation', () => {
  it('lightness 50 -> 0 -> 50 comes back to the same blue', () => {
    openPicker();
    slide('lightness', 0);
    expect(storedValue()).toBe('#000000ff');
    expect(screen.getByLabelText('Fill hue')).toHaveValue('240');
    slide('lightness', 50);
    expect(storedValue()).toBe('#0000ffff');
  });

  it('lightness 100 and back keeps the hue and saturation', () => {
    openPicker();
    slide('lightness', 100);
    expect(storedValue()).toBe('#ffffffff');
    slide('lightness', 50);
    expect(storedValue()).toBe('#0000ffff');
  });

  it('saturation 0 -> 100 comes back to the same blue', () => {
    openPicker();
    slide('saturation', 0);
    expect(screen.getByLabelText('Fill hue')).toHaveValue('240');
    slide('saturation', 100);
    expect(storedValue()).toBe('#0000ffff');
  });

  it('the hue slider still moves while the colour is grey', () => {
    openPicker();
    slide('saturation', 0);
    slide('hue', 120);
    expect(screen.getByLabelText('Fill hue')).toHaveValue('120');
    slide('saturation', 100);
    expect(storedValue()).toBe('#00ff00ff');
  });
});
