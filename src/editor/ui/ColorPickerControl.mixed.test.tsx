import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ColorPickerControl } from './ColorPickerControl';

describe('ColorPickerControl with a mixed selection', () => {
  it('Enter on the hex it shows applies that colour to the whole selection', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ColorPickerControl label="Fill" mixed value="#ff0000ff" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Fill' }));
    const input = screen.getByLabelText('Fill hex');
    await user.clear(input);
    await user.type(input, 'ff0000{Enter}');
    expect(onChange).toHaveBeenCalledWith('#ff0000ff');
  });

  it('leaving the hex box untouched leaves the selection mixed', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <ColorPickerControl label="Fill" mixed value="#ff0000ff" onChange={onChange} inline />
        <button type="button">elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Fill' }));
    await user.click(screen.getByLabelText('Fill hex'));
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
  });
});
