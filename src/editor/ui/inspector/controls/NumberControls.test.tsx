import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';

import { useEditorStore } from '../../../state/store';
import { createDefaultEditorState } from '../../../core/editorState';
import { NumberInput } from './NumberControls';

describe('NumberInput slider variant', () => {
  beforeEach(() => {
    // Reset the editor store between tests so interactionSnapshot starts null.
    useEditorStore.setState({ editor: createDefaultEditorState() });
  });

  it('brackets a slider drag with beginInteraction and commitInteraction', () => {
    const onChange = vi.fn();
    render(
      <NumberInput
        label="Stroke width"
        min={0}
        max={10}
        step={1}
        slider
        value={3}
        onChange={onChange}
      />,
    );

    const slider = screen.getByLabelText('Stroke width') as HTMLInputElement;
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();

    // Drag begins.
    fireEvent.pointerDown(slider);
    expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();

    // Intermediate change fires during the drag.
    fireEvent.change(slider, { target: { value: '7' } });
    expect(onChange).toHaveBeenCalledWith(7);

    // Drag ends — interaction committed.
    fireEvent.pointerUp(slider);
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
  });

  it('commits the interaction on pointer cancel', () => {
    render(
      <NumberInput label="Opacity" min={0} max={1} step={0.01} slider value={0.5} onChange={vi.fn()} />,
    );

    const slider = screen.getByLabelText('Opacity') as HTMLInputElement;
    fireEvent.pointerDown(slider);
    expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();

    fireEvent.pointerCancel(slider);
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
  });

  it('commits the interaction if the component unmounts mid-drag', () => {
    const { unmount } = render(
      <NumberInput label="Opacity" min={0} max={1} step={0.01} slider value={0.5} onChange={vi.fn()} />,
    );

    fireEvent.pointerDown(screen.getByLabelText('Opacity'));
    expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();

    unmount();
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
  });

  it('does not touch interactionSnapshot for non-slider usage', () => {
    render(<NumberInput label="Count" value={5} onChange={vi.fn()} />);
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
    // Typing in the text input does not emit pointer events on a range input.
    const input = screen.getByLabelText('Count') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.blur(input);
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
  });
});

describe('NumberInput typed values', () => {
  it('Escape discards the typed value in a plain number box', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={5} onChange={onChange} />);
    const box = screen.getByLabelText('X') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '42');
    await userEvent.keyboard('{Escape}');
    expect(onChange).not.toHaveBeenCalled();
    expect(box.value).toBe('5');
    expect(box).not.toHaveFocus();
  });

  it('Escape discards the typed value in the text box beside a slider', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Op" slider min={0} max={1} step={0.01} digits={2} value={0.5} onChange={onChange} />);
    const box = screen.getByLabelText('Op value') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '0.9');
    await userEvent.keyboard('{Escape}');
    expect(onChange).not.toHaveBeenCalled();
    expect(box.value).toBe('0.5');
  });

  it('a box typed into after an Escape commits again on blur', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={5} onChange={onChange} />);
    const box = screen.getByLabelText('X') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.type(box, '1');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '7');
    await userEvent.tab();
    expect(onChange.mock.calls).toEqual([[7]]);
  });
});

describe('NumberInput commits only a change', () => {
  it('Enter commits the typed value once', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={5} onChange={onChange} />);
    const box = screen.getByLabelText('X') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '42{Enter}');
    expect(onChange.mock.calls).toEqual([[42]]);
    expect(box).not.toHaveFocus();
  });

  it('focusing a box and leaving it untouched commits nothing', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={5} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText('X'));
    await userEvent.tab();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leaving a box untouched keeps the precise value behind a rounded display', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Rotation" value={37.43} onChange={onChange} />);
    const box = screen.getByLabelText('Rotation') as HTMLInputElement;
    expect(box.value).toBe('37.4');
    await userEvent.click(box);
    await userEvent.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('typing the value the box already holds commits nothing', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={5} onChange={onChange} />);
    const box = screen.getByLabelText('X') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '5{Enter}');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('NumberInput limits', () => {
  it('keeps a value typed past the slider, while the slider stays in its range', async () => {
    const onChange = vi.fn();
    render(
      <NumberInput label="Sides" slider integer digits={0} min={3} max={12} textMax={Infinity} value={6} onChange={onChange} />,
    );
    const box = screen.getByLabelText('Sides value') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '40{Enter}');
    expect(onChange.mock.calls).toEqual([[40]]);
    expect(box.value).toBe('40');
    expect((screen.getByLabelText('Sides') as HTMLInputElement).max).toBe('12');
  });

  it('holds a box without a slider to min and max', async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Size" min={0} max={10} value={5} onChange={onChange} />);
    const box = screen.getByLabelText('Size') as HTMLInputElement;
    await userEvent.click(box);
    await userEvent.clear(box);
    await userEvent.type(box, '40{Enter}');
    expect(onChange.mock.calls).toEqual([[10]]);
  });
});

describe('NumberInput text box', () => {
  it('commits a typed value when the box is left', () => {
    const onChange = vi.fn();
    render(<NumberInput label="Count" value={5} onChange={onChange} />);
    const input = screen.getByLabelText('Count');

    fireEvent.focus(input);
    // With an inputType, as typing has: without one it is a step-arrow click,
    // which commits at once.
    fireEvent.input(input, { target: { value: '7' }, inputType: 'insertText' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('commits nothing when the box is left as it was found', () => {
    const onChange = vi.fn();
    // Shown rounded, as "133.3": leaving the box must not write that back.
    render(<NumberInput label="Width" value={133.3333} onChange={onChange} />);
    const input = screen.getByLabelText('Width') as HTMLInputElement;
    const shown = input.value;

    fireEvent.focus(input);
    fireEvent.blur(input);
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe(shown);
  });
});

describe('NumberInput text vs slider clamping', () => {
  it('clamps text input to textMin/textMax on blur, not slider min/max', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(
      <NumberInput
        label="Band Count"
        min={2}
        max={64}
        textMin={1}
        textMax={Infinity}
        slider={true}
        step={1}
        value={50}
        onChange={onChange}
      />,
    );

    const textInput = getByLabelText('Band Count value');

    // Typing 500 — beyond slider max (64) but textMax is Infinity, so accepted
    fireEvent.change(textInput, { target: { value: '500' } });
    fireEvent.blur(textInput);
    expect(onChange).toHaveBeenLastCalledWith(500);

    // Typing -5 — below textMin (1), so clamped to 1
    fireEvent.change(textInput, { target: { value: '-5' } });
    fireEvent.blur(textInput);
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('does not commit empty or NaN drafts until blur reverts them', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(
      <NumberInput
        label="Band Count"
        min={2}
        max={64}
        textMin={1}
        textMax={Infinity}
        slider={true}
        step={1}
        value={50}
        onChange={onChange}
      />,
    );

    const textInput = getByLabelText('Band Count value');

    fireEvent.focus(textInput);
    // Empty value — not committed on change
    fireEvent.change(textInput, { target: { value: '' } });
    expect(onChange).not.toHaveBeenCalled();

    // Blur with empty draft — reverts, no onChange
    fireEvent.blur(textInput);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('falls back to min/max when textMin/textMax absent', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(
      <NumberInput
        label="Opacity"
        min={0}
        max={100}
        slider={true}
        step={1}
        value={50}
        onChange={onChange}
      />,
    );

    const textInput = getByLabelText('Opacity value');

    // Typing 150 — beyond max (100), clamped because no textMax override
    fireEvent.change(textInput, { target: { value: '150' } });
    fireEvent.blur(textInput);
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  it('commits immediately when step arrows are clicked', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(
      <NumberInput
        label="Band Count"
        min={2}
        max={64}
        textMin={1}
        textMax={Infinity}
        slider={true}
        step={1}
        value={50}
        onChange={onChange}
      />,
    );

    const textInput = getByLabelText('Band Count value');

    // Step-arrow clicks produce events without inputType.
    // fireEvent.change in jsdom also lacks inputType, so it exercises this path.
    fireEvent.change(textInput, { target: { value: '51' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(51);
  });

  it('does not commit empty or invalid values on change', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(
      <NumberInput
        label="Band Count"
        min={2}
        max={64}
        textMin={1}
        textMax={Infinity}
        slider={true}
        step={1}
        value={50}
        onChange={onChange}
      />,
    );

    const textInput = getByLabelText('Band Count value');

    fireEvent.change(textInput, { target: { value: '' } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(textInput, { target: { value: 'abc' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps slider range on min/max regardless of textMin/textMax', () => {
    const { getByLabelText } = render(
      <NumberInput
        label="Band Count"
        min={2}
        max={64}
        textMin={1}
        textMax={Infinity}
        slider={true}
        step={1}
        value={50}
        onChange={() => {}}
      />,
    );

    const slider = getByLabelText('Band Count') as HTMLInputElement;
    expect(slider.type).toBe('range');
    expect(slider.min).toBe('2');
    expect(slider.max).toBe('64');
  });
});
