import type { ComponentProps, ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newDocument } from '../../actions/documentLibrary';
import { resetDocumentLibrarySession } from '../../actions/documentLibrarySession';
import { createRectangleItem } from '../../document/documentDefaults';
import { useEditorStore } from '../../state/store';
import { putInEditor } from '../../../test/renderInspector';

import { ColorPickerControl } from '../ColorPickerControl';
import { FontFamilyPicker } from '../FontFamilyPicker';
import { Toolbar } from '../Toolbar';
import { ToolPalette } from '../ToolPalette';

vi.mock(import('../../actions/documentLibrary'), async (importOriginal) => ({
  ...(await importOriginal()),
  newDocument: vi.fn(async () => true),
}));

// The contract of the five popovers: each `it` is a cell of the "Proposed"
// column of docs/design/d4-popover-table.md, named by its table and row.

vi.mock(import('@uiw/react-color'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    // Like the library's: a Tab stop that takes no keys, and a press on it
    // takes the focus off whatever had it and gives it to nothing.
    Wheel: (({ onChange }: { onChange?: (color: { hexa: string }) => void }) => (
      <div
        data-testid="colour-wheel"
        tabIndex={0}
        onMouseDown={(event) => {
          (document.activeElement as HTMLElement | null)?.blur();
          event.preventDefault();
        }}
        onClick={() => onChange?.({ hexa: '#12345678' })}
      />
    )) as unknown as typeof actual.Wheel,
  };
});

const button = (name: string) => screen.getByRole('button', { name });
const queryButton = (name: string) => screen.queryByRole('button', { name });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const focus = (element: HTMLElement) => act(() => element.focus());
const blurToNowhere = () => act(() => (document.activeElement as HTMLElement | null)?.blur());

/** Whether each Escape that reached the document was taken (`defaultPrevented`), as the canvas shortcuts see it. */
let escapesTaken: boolean[] = [];
function recordEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') escapesTaken.push(event.defaultPrevented);
}
beforeEach(() => {
  escapesTaken = [];
  document.addEventListener('keydown', recordEscape);
});
afterEach(() => document.removeEventListener('keydown', recordEscape));

function renderToolbar(inspector: ReactNode = null) {
  putInEditor({ nodes: [], canvasSize: { width: 2048, height: 1024, presetId: 'landscape' } });
  // A canvas never saved, with a change: Save is on.
  useEditorStore.setState((state) => ({
    ...state,
    setCanvasSize: vi.fn(),
    editor: { ...state.editor, document: { ...state.editor.document, nodes: [createRectangleItem()] } },
  }));
  onTestFinished(() => resetDocumentLibrarySession());
  vi.mocked(newDocument).mockClear();
  const props: ComponentProps<typeof Toolbar> = {
    canvasFocusActive: false,
    inspectorPanel: inspector ?? (
      <>
        <button type="button">Inspector field</button>
        <ColorPickerControl label="Fill" value="#33669980" onChange={vi.fn()} variant="compact" />
      </>
    ),
    onCanvasFocusToggle: vi.fn(),
    onExportPng: vi.fn(async () => true),
    onExportIntentChange: vi.fn(),
    onExportToClipboard: vi.fn(async () => true),
    onLoadFromJson: vi.fn(),
    onLoadFromLibrary: vi.fn(),
  };
  render(<Toolbar {...props} />);
  return { ...props, onCanvasSizeChange: useEditorStore.getState().setCanvasSize };
}

const canvasMenuIsOpen = () => queryButton('New') !== null;
const exportMenuIsOpen = () => queryButton('PNG') !== null;
const nameDisplay = () => screen.getByTestId('canvas-name-display');

describe('1. Toolbar menus (Canvas, Export)', () => {
  it('Tab on the trigger, menu open: focus goes to the first item and the menu stays open', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.tab();
    expect(button('New')).toHaveFocus();
    await user.click(button('Export'));
    await user.tab();
    expect(button('PNG')).toHaveFocus();
  });

  it('Tab inside the menu, and past its last stop: browser order, then closes and goes on from the trigger', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    for (const name of ['New', 'Make a copy', 'Load', 'Save', 'Canvas background', 'Size']) {
      await user.tab();
      expect(button(name)).toHaveFocus();
    }
    await user.tab();
    expect(canvasMenuIsOpen()).toBe(false);
    expect(nameDisplay()).toHaveFocus();

    await user.click(button('Export'));
    await user.tab();
    await user.tab();
    await user.tab();
    expect(button('To clipboard')).toHaveFocus();
    await user.tab();
    expect(exportMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();
  });

  it('Shift+Tab: on the first item closes and focuses the trigger; on the trigger focus leaves and it closes', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.tab();
    await user.tab({ shift: true });
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();

    await user.click(button('Canvas'));
    await user.tab({ shift: true });
    expect(button('Export')).toHaveFocus();
    expect(canvasMenuIsOpen()).toBe(false);
  });

  it('Escape: closes, focus to the trigger, and the key is taken', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.tab();
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();

    await user.click(button('Export'));
    await user.keyboard('{Escape}');
    expect(exportMenuIsOpen()).toBe(false);
    expect(button('Export')).toHaveFocus();

    // Wherever the focus is: on the body too (a click that does not focus its button, as in Safari).
    await user.click(button('Canvas'));
    blurToNowhere();
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();
    expect(escapesTaken).toEqual([true, true, true]);
  });

  it('Escape with a nested popover open: the innermost the keyboard is in; hover-only nesting closes whole', async () => {
    const user = userEvent.setup();
    renderToolbar();
    // A flyout entered from the keyboard closes alone, then the menu.
    await user.click(button('Canvas'));
    await user.tab();
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');
    await user.tab();
    expect(button('From library...')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(queryButton('From library...')).toBeNull();
    expect(button('Load')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();

    // A flyout opened only by hover, with the focus on an item of the menu.
    // (The colour panel nested in the menu: table 3.)
    await user.click(button('Canvas'));
    focus(button('New'));
    await user.hover(button('Load'));
    expect(button('From library...')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
    expect(escapesTaken).toEqual([true, true, true]);
  });

  it('Click outside: a press outside trigger and menu closes, without moving focus; the press reaches its target', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Inspector field'));
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Inspector field')).toHaveFocus();

    await user.click(button('Canvas'));
    await user.click(button('Canvas focus (F)'));
    expect(canvasMenuIsOpen()).toBe(false);
    expect(props.onCanvasFocusToggle).toHaveBeenCalledTimes(1);

    await user.click(button('Canvas'));
    fireEvent.pointerDown(document.body);
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();
  });

  it('Focus leaving: focus moving outside closes it; focus that goes nowhere keeps it open', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    blurToNowhere();
    expect(canvasMenuIsOpen()).toBe(true);
    focus(nameDisplay());
    expect(canvasMenuIsOpen()).toBe(false);
  });

  it('Pointer leaving / hovering a trigger: no hover opening; hovering Export drives the export-bounds cue', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.hover(button('Canvas'));
    expect(canvasMenuIsOpen()).toBe(false);
    await user.hover(button('Export'));
    expect(exportMenuIsOpen()).toBe(false);
    expect(props.onExportIntentChange).toHaveBeenLastCalledWith(true);
    await user.unhover(button('Export'));
    expect(props.onExportIntentChange).toHaveBeenLastCalledWith(false);
  });

  it('Re-clicking the trigger: toggles closed; closing Export by click blurs its trigger so the cue clears', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Canvas'));
    expect(canvasMenuIsOpen()).toBe(false);

    await user.click(button('Export'));
    await user.click(button('Export'));
    expect(exportMenuIsOpen()).toBe(false);
    expect(button('Export')).not.toHaveFocus();
    await user.unhover(button('Export'));
    expect(props.onExportIntentChange).toHaveBeenLastCalledWith(false);
  });

  it('Opening a sibling popover: the other trigger swaps them; an inspector popover closes the menu', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Export'));
    expect(canvasMenuIsOpen()).toBe(false);
    expect(exportMenuIsOpen()).toBe(true);

    await user.click(button('Fill'));
    expect(exportMenuIsOpen()).toBe(false);
    expect(screen.getByLabelText('Fill hex')).toBeVisible();
  });

  it('Opening by keyboard: Enter or Space opens; focus stays on the trigger', async () => {
    const user = userEvent.setup();
    renderToolbar();
    focus(button('Canvas'));
    await user.keyboard('{Enter}');
    expect(canvasMenuIsOpen()).toBe(true);
    expect(button('Canvas')).toHaveFocus();
    focus(button('Export'));
    await user.keyboard(' ');
    expect(exportMenuIsOpen()).toBe(true);
    expect(button('Export')).toHaveFocus();
  });

  it('Choosing an item: closes, then acts; from the keyboard, Canvas gives focus back to its trigger and Export does not', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('New'));
    expect(canvasMenuIsOpen()).toBe(false);
    expect(newDocument).toHaveBeenCalledTimes(1);

    await user.click(button('Canvas'));
    await user.tab();
    await user.keyboard('{Enter}');
    expect(newDocument).toHaveBeenCalledTimes(2);
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();

    await user.click(button('Export'));
    await user.tab();
    await user.keyboard('{Enter}');
    expect(props.onExportPng).toHaveBeenCalledTimes(1);
    expect(exportMenuIsOpen()).toBe(false);
    expect(button('Export')).not.toHaveFocus();
  });
});

describe('2. Canvas menu flyouts (Load, Save, Size)', () => {
  /** Opens the Canvas menu and puts the focus on the Load trigger from the keyboard. */
  async function focusLoad(user: ReturnType<typeof userEvent.setup>) {
    await user.click(button('Canvas'));
    await user.tab();
    await user.tab();
    await user.tab();
    expect(button('Load')).toHaveFocus();
  }

  it('Tab on the trigger, flyout open: focus enters its first item', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard('{Enter}');
    await user.tab();
    expect(button('From library...')).toHaveFocus();
  });

  it('Tab inside the flyout, and past its last stop: Load closes, focus to the next menu item; Size closes both', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard('{Enter}');
    await user.tab();
    await user.tab();
    expect(button('From JSON...')).toHaveFocus();
    await user.tab();
    expect(queryButton('From JSON...')).toBeNull();
    expect(button('Save')).toHaveFocus();
    expect(canvasMenuIsOpen()).toBe(true);

    await user.hover(button('Size'));
    await user.click(screen.getByLabelText('Canvas height'));
    await user.tab();
    expect(canvasMenuIsOpen()).toBe(false);
    expect(nameDisplay()).toHaveFocus();
  });

  it('Shift+Tab: on the first item closes the flyout and focuses its trigger; on the trigger it closes', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard('{Enter}');
    await user.tab();
    await user.tab({ shift: true });
    expect(queryButton('From library...')).toBeNull();
    expect(button('Load')).toHaveFocus();

    await user.keyboard('{Enter}');
    await user.tab({ shift: true });
    expect(button('Make a copy')).toHaveFocus();
    expect(queryButton('From library...')).toBeNull();
    expect(canvasMenuIsOpen()).toBe(true);
  });

  it('Escape: with focus in the flyout or on its trigger, the flyout alone closes, focus to its trigger', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    expect(queryButton('From library...')).toBeNull();
    expect(button('Load')).toHaveFocus();
    expect(canvasMenuIsOpen()).toBe(true);
    expect(escapesTaken).toEqual([true]);
  });

  // Escape with a nested popover open: not applicable, nothing opens from inside a flyout.

  it('Click outside: a press outside its trigger and panel closes it', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Load'));
    fireEvent.pointerDown(button('Make a copy'));
    expect(queryButton('From library...')).toBeNull();
    expect(canvasMenuIsOpen()).toBe(true);
  });

  it('Focus leaving: focus moving outside its trigger and panel closes it; to nowhere keeps it', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard('{Enter}');
    await user.tab();
    blurToNowhere();
    expect(button('From library...')).toBeVisible();
    focus(button('Make a copy'));
    expect(queryButton('From library...')).toBeNull();
    expect(canvasMenuIsOpen()).toBe(true);
  });

  it('Pointer: opens at once when no sibling is open, switches after 250 ms, closes 250 ms after leaving unless focus is inside', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.hover(button('Load'));
    expect(button('From library...')).toBeVisible();

    await user.hover(button('Save'));
    await sleep(100);
    expect(button('From library...')).toBeVisible();
    expect(queryButton('To library')).toBeNull();
    await sleep(250);
    expect(queryButton('From library...')).toBeNull();
    expect(button('To library')).toBeVisible();

    await user.hover(nameDisplay());
    await sleep(350);
    expect(queryButton('To library')).toBeNull();

    await user.hover(button('Size'));
    await user.click(screen.getByLabelText('Canvas width'));
    await user.hover(nameDisplay());
    await sleep(350);
    expect(screen.getByLabelText('Canvas width')).toHaveFocus();
  });

  it('Re-clicking the trigger: a click only opens, never closes', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Load'));
    await user.click(button('Load'));
    expect(button('From library...')).toBeVisible();
  });

  it('Opening a sibling popover: at most one open flyout per menu', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Load'));
    await user.click(button('Save'));
    expect(queryButton('From library...')).toBeNull();
    expect(button('To library')).toBeVisible();
  });

  it('Opening by keyboard: Enter or Space opens; focus stays on the trigger', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await focusLoad(user);
    await user.keyboard(' ');
    expect(button('From library...')).toBeVisible();
    expect(button('Load')).toHaveFocus();
  });

  it('Choosing an item: Load and Save items close the menu, then act; Size presets close nothing', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Load'));
    await user.click(button('From library...'));
    expect(canvasMenuIsOpen()).toBe(false);
    expect(props.onLoadFromLibrary).toHaveBeenCalledTimes(1);

    await user.click(button('Canvas'));
    await user.click(button('Size'));
    await user.click(button('1024 x 1024'));
    expect(props.onCanvasSizeChange).toHaveBeenCalledWith({ width: 1024, height: 1024, presetId: 'square-sm' });
    expect(button('1024 x 1024')).toBeVisible();
  });
});

describe('4. Add generator popup', () => {
  function renderPalette() {
    putInEditor({ nodes: [] });
    render(
      <div>
        <ToolPalette onImageUpload={vi.fn()} />
        <button type="button">After</button>
      </div>,
    );
    return { trigger: button('Add generator') };
  }
  /** How many generators the palette has added to the canvas. */
  const generatorsAdded = () =>
    useEditorStore.getState().editor.document.nodes.filter((node) => node.kind === 'generator').length;
  const generators = () => within(screen.getByRole('group', { name: 'Generator types' })).getAllByRole('button');
  const isOpen = () => screen.queryByRole('group', { name: 'Generator types' }) !== null;

  it('Tab on the trigger, popup open: focus enters the first generator', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.tab();
    expect(generators()[0]).toHaveFocus();
  });

  it('Tab inside the popup, and past its last stop: closes; focus goes where the browser puts it', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    focus(generators().at(-1)!);
    await user.tab();
    expect(isOpen()).toBe(false);
    expect(button('After')).toHaveFocus();
  });

  it('Shift+Tab: on the first generator closes and focuses the trigger; on the trigger focus leaves and it closes', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.tab();
    await user.tab({ shift: true });
    expect(isOpen()).toBe(false);
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.tab({ shift: true });
    expect(button('Add image')).toHaveFocus();
    expect(isOpen()).toBe(false);
  });

  it('Escape: closes, focus to the trigger, and the key is taken', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.tab();
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(trigger).toHaveFocus();

    // Wherever the focus is: on the body too.
    await user.click(trigger);
    blurToNowhere();
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(trigger).toHaveFocus();
    expect(escapesTaken).toEqual([true, true]);
  });

  // Escape with a nested popover open: not applicable.

  it('Click outside: a press outside trigger and popup closes, without moving focus', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    fireEvent.pointerDown(button('After'));
    expect(isOpen()).toBe(false);
    expect(trigger).toHaveFocus();
  });

  it('Focus leaving: focus moving outside closes it; to nowhere keeps it', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    blurToNowhere();
    expect(isOpen()).toBe(true);
    focus(button('After'));
    expect(isOpen()).toBe(false);
  });

  it('Pointer leaving / hovering a trigger: no hover', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.hover(trigger);
    expect(isOpen()).toBe(false);
  });

  it('Re-clicking the trigger: toggles', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.click(trigger);
    expect(isOpen()).toBe(false);
  });

  it('Opening a sibling popover: by press it closes; by keyboard it closed when focus left it', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.click(button('After'));
    expect(isOpen()).toBe(false);
    await user.click(trigger);
    focus(button('Select (V)'));
    expect(isOpen()).toBe(false);
  });

  it('Opening by keyboard: Enter or Space opens; focus stays on the trigger', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    focus(trigger);
    await user.keyboard('{Enter}');
    expect(isOpen()).toBe(true);
    expect(trigger).toHaveFocus();
  });

  it('Choosing an item: adds the generator, then closes; from the keyboard, focus back to the trigger', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPalette();
    await user.click(trigger);
    await user.click(generators()[0]);
    expect(generatorsAdded()).toBe(1);
    expect(isOpen()).toBe(false);

    await user.click(trigger);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(generatorsAdded()).toBe(2);
    expect(isOpen()).toBe(false);
    expect(trigger).toHaveFocus();
  });
});

describe('3. Colour panel', () => {
  /** Portaled pickers after another inspector control. */
  function renderPickers() {
    const onChange = vi.fn();
    const view = render(
      <div>
        <button type="button">Before</button>
        <ColorPickerControl label="Fill" value="#33669980" onChange={onChange} variant="compact" />
        <ColorPickerControl label="Stroke" value="#000000ff" onChange={vi.fn()} variant="compact" />
      </div>,
    );
    return { onChange, rerender: view.rerender, trigger: button('Fill') };
  }
  const hex = (label = 'Fill') => screen.queryByLabelText(`${label} hex`);
  const panelIsOpen = (label = 'Fill') => hex(label) !== null;

  it('Tab on the trigger, panel open: focus goes to the first stop, the hex box', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPickers();
    await user.click(trigger);
    expect(trigger).toHaveFocus();
    await user.tab();
    expect(hex()).toHaveFocus();
    // Portaled: drawn on the body, and the editor's own, so keys there are not the canvas's.
    expect(hex()!.closest('[data-editor-interactive="true"]')?.parentElement).toBe(document.body);
  });

  it('Tab inside the panel: the hex blur commits and does not close; the wheel is skipped; Tab on alpha closes', async () => {
    const user = userEvent.setup();
    const { onChange, trigger } = renderPickers();
    await user.click(trigger);
    await user.tab();
    await user.clear(hex()!);
    await user.type(hex()!, '#abcdef33');
    for (const channel of ['hue', 'saturation', 'lightness', 'alpha']) {
      await user.tab();
      expect(screen.getByLabelText(`Fill ${channel}`)).toHaveFocus();
    }
    expect(onChange).toHaveBeenCalledWith('#abcdef33');
    await user.tab();
    expect(panelIsOpen()).toBe(false);
    expect(button('Stroke')).toHaveFocus();
  });

  it('Tab inside the inline panel: Tab on alpha closes it, focus to Size, the Canvas menu stays', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Canvas'));
    await user.click(button('Canvas background'));
    await user.tab();
    expect(hex('Canvas background')).toHaveFocus();
    focus(screen.getByLabelText('Canvas background alpha'));
    await user.tab();
    expect(panelIsOpen('Canvas background')).toBe(false);
    expect(button('Size')).toHaveFocus();
    expect(canvasMenuIsOpen()).toBe(true);
  });

  it('Shift+Tab: on the first stop closes and focuses the trigger; on the trigger focus leaves and it closes', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPickers();
    await user.click(trigger);
    await user.tab();
    await user.tab({ shift: true });
    expect(panelIsOpen()).toBe(false);
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.tab({ shift: true });
    expect(button('Before')).toHaveFocus();
    expect(panelIsOpen()).toBe(false);
  });

  it('Escape: closes; the hex draft is put back; focus to the trigger only when it was inside', async () => {
    const user = userEvent.setup();
    const { onChange, rerender, trigger } = renderPickers();
    await user.click(trigger);
    await user.tab();
    await user.type(hex()!, 'zz');
    await user.keyboard('{Escape}');
    expect(panelIsOpen()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();

    // After a press on the wheel the focus is on the body, and stays there.
    await user.click(trigger);
    await user.click(screen.getByTestId('colour-wheel'));
    await user.keyboard('{Escape}');
    expect(panelIsOpen()).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(escapesTaken).toEqual([true, true]);

    // Disabled while open: no Escape is taken.
    await user.click(trigger);
    rerender(
      <div>
        <ColorPickerControl disabled label="Fill" value="#33669980" onChange={onChange} variant="compact" />
      </div>,
    );
    await user.keyboard('{Escape}');
    expect(escapesTaken).toEqual([true, true, false]);
  });

  it('Escape with a nested popover open: in the Canvas menu, the panel the keyboard is in closes alone', async () => {
    const user = userEvent.setup();
    renderToolbar();
    // Focus in the panel: it closes, focus to the Color item, the menu stays.
    await user.click(button('Canvas'));
    await user.click(button('Canvas background'));
    await user.tab();
    await user.keyboard('{Escape}');
    expect(panelIsOpen('Canvas background')).toBe(false);
    expect(button('Canvas background')).toHaveFocus();
    expect(canvasMenuIsOpen()).toBe(true);

    // A press on the wheel, with the focus on the body: the panel alone.
    await user.click(button('Canvas background'));
    await user.click(screen.getByTestId('colour-wheel'));
    expect(document.activeElement).toBe(document.body);
    await user.keyboard('{Escape}');
    expect(panelIsOpen('Canvas background')).toBe(false);
    expect(canvasMenuIsOpen()).toBe(true);
    // The panel leaves the focus on the body; the menu's Escape then gives it to the Canvas trigger.
    expect(document.activeElement).toBe(document.body);
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
    expect(button('Canvas')).toHaveFocus();

    // Opened only by hover, with the focus elsewhere in the menu: the menu closes whole.
    await user.click(button('Canvas'));
    focus(button('New'));
    await user.hover(button('Canvas background'));
    expect(panelIsOpen('Canvas background')).toBe(true);
    await user.keyboard('{Escape}');
    expect(canvasMenuIsOpen()).toBe(false);
  });

  it('Click outside: a press outside the control and panel closes, without moving focus, also while disabled', async () => {
    const user = userEvent.setup();
    const picker = (disabled: boolean) => (
      <div>
        <button type="button">Before</button>
        <ColorPickerControl disabled={disabled} label="Fill" value="#33669980" onChange={vi.fn()} variant="compact" />
      </div>
    );
    const { rerender } = render(picker(false));
    await user.click(button('Fill'));
    fireEvent.pointerDown(button('Before'));
    expect(panelIsOpen()).toBe(false);
    expect(button('Fill')).toHaveFocus();

    await user.click(button('Fill'));
    rerender(picker(true));
    fireEvent.pointerDown(button('Before'));
    rerender(picker(false));
    expect(panelIsOpen()).toBe(false);
  });

  it('Focus leaving: the hex blur only commits; presses on a slider and the wheel keep it; focus outside closes it', async () => {
    const user = userEvent.setup();
    const { onChange, trigger } = renderPickers();
    await user.click(trigger);
    await user.tab();
    await user.clear(hex()!);
    await user.type(hex()!, '#abcdef33');
    await user.click(screen.getByLabelText('Fill hue'));
    expect(onChange).toHaveBeenCalledWith('#abcdef33');
    await user.click(screen.getByTestId('colour-wheel'));
    expect(panelIsOpen()).toBe(true);
    focus(button('Before'));
    expect(panelIsOpen()).toBe(false);
  });

  it('Pointer: the inline panel opens on hover and closes 250 ms after, unless focus is inside; portaled ones have no hover', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.hover(button('Fill'));
    expect(panelIsOpen()).toBe(false);

    await user.click(button('Canvas'));
    await user.hover(button('Canvas background'));
    expect(panelIsOpen('Canvas background')).toBe(true);
    await user.hover(nameDisplay());
    await sleep(350);
    expect(panelIsOpen('Canvas background')).toBe(false);

    // From an open Size flyout, the switch waits the delay.
    await user.hover(button('Size'));
    await user.hover(button('Canvas background'));
    expect(panelIsOpen('Canvas background')).toBe(false);
    await sleep(350);
    expect(panelIsOpen('Canvas background')).toBe(true);
    expect(screen.queryByLabelText('Canvas width')).toBeNull();

    await user.click(hex('Canvas background')!);
    await user.hover(nameDisplay());
    await sleep(350);
    expect(hex('Canvas background')).toHaveFocus();
  });

  it('Re-clicking the trigger: portaled toggles; the inline one only opens', async () => {
    const user = userEvent.setup();
    renderToolbar();
    await user.click(button('Fill'));
    await user.click(button('Fill'));
    expect(panelIsOpen()).toBe(false);

    await user.click(button('Canvas'));
    await user.click(button('Canvas background'));
    await user.click(button('Canvas background'));
    expect(panelIsOpen('Canvas background')).toBe(true);
  });

  it('Opening a sibling popover: by press this one closes; by keyboard it closed when focus left it', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPickers();
    await user.click(trigger);
    await user.click(button('Stroke'));
    expect(panelIsOpen()).toBe(false);
    expect(panelIsOpen('Stroke')).toBe(true);

    focus(trigger);
    expect(panelIsOpen('Stroke')).toBe(false);
  });

  it('Opening by keyboard: focus goes to the hex box; opening by pointer leaves it on the trigger', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPickers();
    focus(trigger);
    await user.keyboard('{Enter}');
    expect(hex()).toHaveFocus();
    await user.keyboard('{Escape}');
    await user.click(trigger);
    expect(trigger).toHaveFocus();
  });

  it('Choosing: Enter in the hex box commits, closes and focuses the trigger; the wheel applies live', async () => {
    const user = userEvent.setup();
    const { onChange, trigger } = renderPickers();
    await user.click(trigger);
    await user.click(screen.getByTestId('colour-wheel'));
    expect(onChange).toHaveBeenLastCalledWith('#12345678');
    expect(panelIsOpen()).toBe(true);

    await user.clear(hex()!);
    await user.type(hex()!, '#abcdef33{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('#abcdef33');
    expect(panelIsOpen()).toBe(false);
    expect(trigger).toHaveFocus();
  });
});

describe('5. Font menu and weight submenu', () => {
  function renderPicker() {
    const onChange = vi.fn();
    render(
      <div>
        <span id="font-family-label">Font family</span>
        <FontFamilyPicker
          fonts={['Arial', 'Barlow', 'Barlow Black', 'Barlow Light', 'Georgia'].map((family) => ({
            family,
            sourceName: family,
            kind: 'bundled' as const,
          }))}
          labelId="font-family-label"
          onChange={onChange}
          value="Arial"
        />
        <button type="button">After</button>
      </div>,
    );
    return { onChange, trigger: button('Font family') };
  }
  const list = () => screen.queryByRole('listbox', { name: 'All fonts' });
  const submenu = () => screen.queryByRole('listbox', { name: 'Barlow weights' });
  /** The menu's filter field: its first stop, which has the focus when it opens. */
  const search = () => screen.getByRole('textbox', { name: 'Search fonts' });

  it('Tab on the trigger, menu open: goes to the first stop; focus leaving the control closes', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    await user.click(button('Next font'));
    expect(list()).toBeInTheDocument();
    focus(trigger);
    await user.tab();
    expect(search()).toHaveFocus();
    focus(button('After'));
    expect(list()).toBeNull();
  });

  it('Tab inside the menu, and past its last stop: closes, focus to Next font', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    expect(search()).toHaveFocus();
    await user.tab();
    expect(button('All fonts')).toHaveFocus();
    await user.tab();
    expect(list()).toHaveFocus();
    await user.tab();
    expect(list()).toBeNull();
    expect(button('Next font')).toHaveFocus();
  });

  it('Shift+Tab: past the first stop, closes and focuses the trigger', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    expect(search()).toHaveFocus();
    await user.tab({ shift: true });
    expect(list()).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('Escape: closes, focus to the trigger, and the key is taken', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(list()).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(escapesTaken).toEqual([true]);
  });

  it('Escape with the weight submenu open: from the list only the submenu closes; from a header the whole menu', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    // From the filter field: Down to the family, Enter opens its weights.
    await user.keyboard('{ArrowDown}{Enter}');
    expect(submenu()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(submenu()).toBeNull();
    expect(search()).toHaveFocus();
    // From the list.
    focus(list()!);
    await user.keyboard('{ArrowLeft}');
    expect(submenu()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(submenu()).toBeNull();
    expect(list()).toHaveFocus();

    await user.hover(screen.getByRole('option', { name: 'Barlow' }));
    expect(submenu()).toBeInTheDocument();
    focus(button('All fonts'));
    await user.keyboard('{Escape}');
    expect(list()).toBeNull();
    expect(trigger).toHaveFocus();
    expect(escapesTaken).toEqual([true, true, true]);
  });

  it('Click outside: a press outside the control, menu and submenu closes, without moving focus', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    await user.hover(screen.getByRole('option', { name: 'Barlow' }));
    fireEvent.pointerDown(screen.getByRole('option', { name: 'Barlow Black' }));
    fireEvent.pointerDown(button('Previous font'));
    expect(list()).toBeInTheDocument();
    fireEvent.pointerDown(button('After'));
    expect(list()).toBeNull();
    expect(trigger).not.toHaveFocus();
  });

  it('Focus leaving: to an element outside closes; to the trigger or nowhere keeps it open', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    focus(trigger);
    blurToNowhere();
    expect(list()).toBeInTheDocument();
    focus(button('After'));
    expect(list()).toBeNull();
  });

  it('Pointer: the weight submenu opens at once, gives way after 200 ms, and the menu has no hover', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.hover(trigger);
    expect(list()).toBeNull();
    await user.click(trigger);
    await user.hover(screen.getByRole('option', { name: 'Barlow' }));
    expect(submenu()).toBeInTheDocument();
    await user.hover(screen.getByRole('option', { name: 'Georgia' }));
    expect(submenu()).toBeInTheDocument();
    await sleep(300);
    expect(submenu()).toBeNull();
  });

  it('Re-clicking the trigger: closes; focus stays on the trigger', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    await user.click(trigger);
    await user.click(trigger);
    expect(list()).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('Opening a sibling popover: a press on Previous or Next font is inside; the menu stays and the font steps', async () => {
    const user = userEvent.setup();
    const { onChange, trigger } = renderPicker();
    await user.click(trigger);
    await user.click(button('Next font'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(list()).toBeInTheDocument();
  });

  it('Opening by keyboard: Enter, Space, ArrowDown or ArrowUp; the filter field takes the focus', async () => {
    const user = userEvent.setup();
    const { trigger } = renderPicker();
    for (const key of ['{Enter}', ' ', '{ArrowDown}', '{ArrowUp}']) {
      focus(trigger);
      await user.keyboard(key);
      expect(list()).toBeInTheDocument();
      expect(search()).toHaveFocus();
      await user.keyboard('{Escape}');
    }
  });

  it('Choosing an item: closes, focus to the trigger', async () => {
    const user = userEvent.setup();
    const { onChange, trigger } = renderPicker();
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Georgia' }));
    expect(onChange).toHaveBeenCalledWith('Georgia');
    expect(list()).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
    // Its panels are drawn on the body and are the editor's own.
    await user.click(trigger);
    expect(list()!.closest('.font-family-picker-popover')).toHaveAttribute('data-editor-interactive', 'true');
  });
});
