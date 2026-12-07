import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isEditableTarget } from '../input/domUtils';
import { ColorPickerControl } from './ColorPickerControl';
import { computePickerPosition } from './colorPickerPosition';
import { useEditorStore } from '../state/store';
import { createDefaultEditorState } from '../core/editorState';

vi.mock(import('@uiw/react-color'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    Wheel: (({
      onChange,
      ...props
    }: {
      onChange?: (color: { hexa: string }) => void;
    }) => (
      <button
        type="button"
        {...props}
        onClick={() => onChange?.({ hexa: '#12345678' })}
      >
        Mock wheel
      </button>
    )) as unknown as typeof actual.Wheel,
  };
});

describe('ColorPickerControl', () => {
  it('toggles the inline picker open and closed', async () => {
    const user = userEvent.setup();

    render(
      <ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />,
    );

    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /fill/i }));
    expect(screen.getByLabelText('Fill hex')).toHaveValue('#33669980');

    await user.click(screen.getByRole('button', { name: /fill/i }));
    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();
  });

  it('commits valid hex input on enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ColorPickerControl label="Fill" value="#33669980" onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: /fill/i }));
    const input = screen.getByLabelText('Fill hex');

    await user.clear(input);
    await user.type(input, '#abcdef33{Enter}');

    expect(onChange).toHaveBeenCalledWith('#abcdef33');
    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();
  });

  it('reverts invalid hex input on blur, and a blur that goes nowhere keeps the panel open', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ColorPickerControl label="Fill" value="#33669980" onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: /fill/i }));
    const input = screen.getByLabelText('Fill hex');

    await user.clear(input);
    await user.type(input, 'nope');
    fireEvent.blur(input);

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Fill hex')).toHaveValue('#33669980');
  });

  // A fault found when the popovers were rebuilt: the hex box's blur closed the panel wherever focus
  // went, so a press on a slider or on the wheel after typing a hex closed it.
  it.each([
    ['hue slider', () => screen.getByLabelText('Fill hue')],
    ['wheel', () => screen.getByRole('button', { name: 'Mock wheel' })],
  ])(
    'stays open for a press on the %s after typing in the hex box',
    async (_name, target) => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<ColorPickerControl label="Fill" value="#33669980" onChange={onChange} />);

      await user.click(screen.getByRole('button', { name: /fill/i }));
      await user.clear(screen.getByLabelText('Fill hex'));
      await user.type(screen.getByLabelText('Fill hex'), '#abcdef33');
      await user.click(target());

      expect(onChange).toHaveBeenCalledWith('#abcdef33');
      expect(screen.getByLabelText('Fill hex')).toBeInTheDocument();
    },
  );

  // A fault found when the popovers were rebuilt: the portaled panel was not marked as the editor's
  // own, so a key on the focused wheel reached the canvas shortcuts (Delete
  // deleted the selection, the arrows nudged it).
  it('keeps keys on the focused wheel from the canvas shortcuts', async () => {
    const user = userEvent.setup();
    const reachedShortcuts: string[] = [];
    const shortcuts = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && !isEditableTarget(event.target)) reachedShortcuts.push(event.key);
    };
    document.addEventListener('keydown', shortcuts);
    try {
      render(<ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />);
      await user.click(screen.getByRole('button', { name: /fill/i }));
      screen.getByRole('button', { name: 'Mock wheel' }).focus();
      await user.keyboard('{Delete}{ArrowLeft}');

      expect(reachedShortcuts).toEqual([]);
    } finally {
      document.removeEventListener('keydown', shortcuts);
    }
  });

  it('updates the stored color from the HSL sliders', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ColorPickerControl label="Fill" value="#ff000080" onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: /fill/i }));
    fireEvent.change(screen.getByLabelText('Fill hue'), {
      target: { value: '120' },
    });

    expect(onChange).toHaveBeenCalledWith('#00ff0080');
  });

  it('adapts wheel changes to the stored hex format', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ColorPickerControl label="Fill" value="#33669980" onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: /fill/i }));
    await user.click(screen.getByRole('button', { name: 'Mock wheel' }));

    expect(onChange).toHaveBeenCalledWith('#12345678');
  });

  it('supports a compact trigger variant without the inline label copy', async () => {
    const user = userEvent.setup();

    render(
      <ColorPickerControl
        label="Canvas background"
        value="#33669980"
        onChange={vi.fn()}
        variant="compact"
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Canvas background' });
    expect(trigger).toHaveClass('color-picker-trigger-compact');
    expect(screen.queryByText('Canvas background')).not.toBeInTheDocument();

    await user.click(trigger);
    expect(screen.getByLabelText('Canvas background hex')).toHaveValue('#33669980');
  });

  it('opens the picker and accepts color changes in inline mode', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ColorPickerControl
        label="Canvas background"
        value="#33669980"
        onChange={onChange}
        variant="compact"
        inline
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Canvas background' }));
    const input = screen.getByLabelText('Canvas background hex');
    expect(input).toHaveValue('#33669980');

    await user.clear(input);
    await user.type(input, '#aabbccff{Enter}');
    expect(onChange).toHaveBeenCalledWith('#aabbccff');
  });

  it('closes the picker when clicking outside the control', async () => {
    const user = userEvent.setup();

    render(
      <div>
        <ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />
        <button type="button">Outside</button>
      </div>,
    );

    await user.click(screen.getByRole('button', { name: /fill/i }));
    expect(screen.getByLabelText('Fill hex')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();
  });

  it('takes Escape wherever focus is, so the canvas shortcuts see it handled', async () => {
    const user = userEvent.setup();
    const seen: boolean[] = [];
    const recordDefaultPrevented = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen.push(event.defaultPrevented);
    };
    document.addEventListener('keydown', recordDefaultPrevented);

    try {
      render(<ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />);

      // Focus on the picker's button.
      await user.click(screen.getByRole('button', { name: /fill/i }));
      await user.keyboard('{Escape}');
      expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

      // Focus on the page body, as after a click on the wheel.
      await user.click(screen.getByRole('button', { name: /fill/i }));
      (document.activeElement as HTMLElement).blur();
      await user.keyboard('{Escape}');
      expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

      // Focus inside the panel.
      await user.click(screen.getByRole('button', { name: /fill/i }));
      screen.getByRole('button', { name: 'Mock wheel' }).focus();
      await user.keyboard('{Escape}');
      expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

      // Closed, the picker leaves Escape alone.
      await user.keyboard('{Escape}');
      expect(seen).toEqual([true, true, true, false]);
    } finally {
      document.removeEventListener('keydown', recordDefaultPrevented);
    }
  });

  it('leaves Escape alone once it is disabled while open', async () => {
    const user = userEvent.setup();
    const seen: boolean[] = [];
    const recordDefaultPrevented = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen.push(event.defaultPrevented);
    };
    document.addEventListener('keydown', recordDefaultPrevented);

    try {
      const { rerender } = render(
        <ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />,
      );
      await user.click(screen.getByRole('button', { name: /fill/i }));
      expect(screen.getByLabelText('Fill hex')).toBeInTheDocument();

      rerender(
        <ColorPickerControl disabled label="Fill" value="#33669980" onChange={vi.fn()} />,
      );
      expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

      await user.keyboard('{Escape}');
      expect(seen).toEqual([false]);
    } finally {
      document.removeEventListener('keydown', recordDefaultPrevented);
    }
  });

  it('still closes on an outside click once it is disabled while open', async () => {
    const user = userEvent.setup();
    const renderPicker = (disabled: boolean) => (
      <div>
        <ColorPickerControl disabled={disabled} label="Fill" value="#33669980" onChange={vi.fn()} />
        <button type="button">Outside</button>
      </div>
    );

    const { rerender } = render(renderPicker(false));
    await user.click(screen.getByRole('button', { name: /fill/i }));
    expect(screen.getByLabelText('Fill hex')).toBeInTheDocument();

    rerender(renderPicker(true));
    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();

    // Closed by the click, so enabling it again does not bring its panel back.
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    rerender(renderPicker(false));
    expect(screen.queryByLabelText('Fill hex')).not.toBeInTheDocument();
  });

  describe('history interaction bracketing', () => {
    beforeEach(() => {
      useEditorStore.setState({ editor: createDefaultEditorState() });
    });

    it('brackets HSL slider drags with begin/commit interaction', async () => {
      const user = userEvent.setup();

      render(
        <ColorPickerControl label="Fill" value="#ff000080" onChange={vi.fn()} />,
      );

      await user.click(screen.getByRole('button', { name: /fill/i }));
      const hueSlider = screen.getByLabelText('Fill hue');

      expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
      fireEvent.pointerDown(hueSlider);
      expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();

      fireEvent.change(hueSlider, { target: { value: '120' } });
      fireEvent.pointerUp(hueSlider);
      expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
    });

    it('brackets wheel drags via the wheel wrapper', async () => {
      const user = userEvent.setup();

      render(
        <ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} />,
      );

      await user.click(screen.getByRole('button', { name: /fill/i }));
      // The wheel wrapper is a sibling div around the mocked Wheel button; the
      // Wheel's container div carries the `color-picker-wheel` class.
      const wheelWrapper = screen
        .getByRole('button', { name: 'Mock wheel' })
        .closest('.color-picker-wheel') as HTMLElement;
      expect(wheelWrapper).not.toBeNull();

      fireEvent.pointerDown(wheelWrapper);
      expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();

      fireEvent.pointerUp(wheelWrapper);
      expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
    });
  });
});

describe('computePickerPosition', () => {
  const trigger = { top: 100, bottom: 130, left: 700, right: 800 };

  it('opens below the trigger when there is room', () => {
    const pos = computePickerPosition(trigger, 400, 1200, 900);
    expect(pos).toEqual({ top: 130, right: 400 });
  });

  it('opens to the left when the panel would overflow the bottom', () => {
    const pos = computePickerPosition(trigger, 400, 1200, 500);
    expect(pos).toEqual({ top: 100, right: 504 });
  });

  it('opens below when the panel exactly fits', () => {
    const pos = computePickerPosition(trigger, 770, 1200, 900);
    expect(pos).toEqual({ top: 130, right: 400 });
  });

  it('clamps top to 0 when the panel is taller than the viewport', () => {
    const pos = computePickerPosition(trigger, 600, 1200, 500);
    expect(pos).toEqual({ top: 0, right: 504 });
  });
});
