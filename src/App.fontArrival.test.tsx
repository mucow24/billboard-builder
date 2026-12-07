// B72: a font that arrives changes the font list in the store, which the editor
// around the canvas reads and is rendered again for. The stage draws its texts
// again by itself when their fonts arrive (`PixiTextContent` subscribes to the
// registry), so it has nothing to render for the list. Counted by its one call
// of `useCanvasInteraction` a render, the real hook passed through.
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { listAvailableFont } from './editor/fonts/fontRegistry';
import { useEditorStore } from './editor/state/store';
import { renderApp, setUpAppTests } from './test/renderApp';

const stageRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('./editor/rendering/interaction/useCanvasInteraction'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useCanvasInteraction: (...args: Parameters<typeof actual.useCanvasInteraction>) => {
      stageRenders.count += 1;
      return actual.useCanvasInteraction(...args);
    },
  };
});

describe('App when a font arrives', () => {
  setUpAppTests();

  it('does not render the canvas stage again for a font that joins the font list', async () => {
    await renderApp();
    const before = stageRenders.count;
    const listed = useEditorStore.getState().editor.session.availableFonts;

    act(() => {
      listAvailableFont({ family: 'Arrival Sans', sourceName: 'ArrivalSans-Regular.ttf', weight: '400', style: 'normal', kind: 'bundled' });
      listAvailableFont({ family: 'Arrival Serif', sourceName: 'ArrivalSerif-Regular.ttf', weight: '400', style: 'normal', kind: 'bundled' });
    });

    // The editor around the stage did see both arrive.
    const after = useEditorStore.getState().editor.session.availableFonts;
    expect(after).not.toBe(listed);
    expect(after.map((font) => font.family)).toEqual(expect.arrayContaining(['Arrival Sans', 'Arrival Serif']));
    expect(stageRenders.count).toBe(before);
  });
});
