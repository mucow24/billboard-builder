import { act, render } from '@testing-library/react';
import { useCallback, useLayoutEffect, type RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetEditorStore } from '../test/editorStore';
import { countedPress, IGNORE_EFFECTS, leftDown, NO_KEYS, PLAIN_VIEWPORT, pointerMove, pointerUp, readPlainPan, runThrough } from '../test/scenePress';
import { answerBrokenImages, useBrokenImagesRequest } from '../editor/actions/brokenImages';
import { createDefaultProjectDocument, createRectangleItem } from '../editor/document/documentDefaults';
import type { CanvasItem } from '../editor/document/documentTypes';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
import { useCanvasInteraction, type CanvasInteraction } from '../editor/rendering/interaction/useCanvasInteraction';
import { useEditorStore } from '../editor/state/store';
import { BrokenImagesDialog } from '../editor/ui/BrokenImagesDialog';

// Escape cancels any drag, with a modal dialog that opens by itself during
// the drag (docs/reviews/progress/gestures.md). The broken images dialog
// opens in place of an export the user asked for, once the export has looked
// at the images, so it can come up while a drag runs. No browser test can
// open it mid-drag on cue, so this row mounts the two real listeners
// together: the interaction hook's capture-phase Escape on the document, and
// the dialog as App mounts it (useModalDialog's document listener and the
// dialog's own onKeyDown, on the real store of its question). The first
// Escape cancels the drag and the dialog stays open; the next closes it.

/** A canvas spanning 0 to 1000 on both axes, so a release on it commits. */
const stageRef: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () =>
      ({ getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0 }) }) as unknown as HTMLCanvasElement,
    exportToCanvas: async () => document.createElement('canvas'),
  },
};

/** The interaction hook on the real store, and the broken images dialog as App mounts it. */
function DragAndDialog({ interactionRef }: { interactionRef: { current: CanvasInteraction | null } }) {
  const document = useEditorStore((state) => state.editor.document);
  const selectedNodeIds = useEditorStore((state) => state.editor.session.selectedNodeIds);
  const dispatch = useEditorStore((state) => state.dispatch);
  const onUpdateItem = useCallback(
    (itemId: string, changes: Partial<CanvasItem>) => dispatch({ type: 'update_node', itemId, changes }),
    [dispatch],
  );
  const interaction = useCanvasInteraction({
    tool: 'select',
    document,
    documentId: 'document',
    selectedNodeIds,
    vertexSelection: null,
    spaceHeld: false,
    altHeld: false,
    viewport: PLAIN_VIEWPORT,
    readPan: readPlainPan,
    stageRef,
    run: runThrough({ ...IGNORE_EFFECTS, onUpdateItem }),
  });
  useLayoutEffect(() => {
    interactionRef.current = interaction;
  });
  const request = useBrokenImagesRequest((state) => state.request);
  return request ? <BrokenImagesDialog request={request} onAnswer={(answer) => void answerBrokenImages(answer)} /> : null;
}

/** Escape, sent where the browser sends a key: to the element with the focus. */
function pressEscape() {
  const target = window.document.activeElement ?? window.document.body;
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
}

const rectX = () => (useEditorStore.getState().editor.document.nodes[0] as CanvasItem).x;

describe('Escape during a drag with a dialog that opened by itself', () => {
  beforeEach(() => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    resetEditorStore({ document: { ...createDefaultProjectDocument(), nodes: [rect] }, session: { selectedNodeIds: ['rect'] } });
  });

  afterEach(() => {
    act(() => {
      useBrokenImagesRequest.setState({ request: null });
    });
  });

  it('KB-21 cancels the drag on the first Escape and leaves the dialog open; the next Escape closes the dialog', () => {
    const interactionRef: { current: CanvasInteraction | null } = { current: null };
    const view = render(<DragAndDialog interactionRef={interactionRef} />);
    act(() => countedPress(interactionRef.current!.press, { kind: 'item', itemId: 'rect', nodeId: 'rect' }, { x: 220, y: 140 }, leftDown()));
    act(() => pointerMove({ x: 300, y: 180 }, 1, NO_KEYS));
    expect(interactionRef.current!.view.session?.kind).toBe('drag');

    // An export asked for before the drag meets a broken image: its question opens now.
    let settled: boolean | null = null;
    act(() => {
      useBrokenImagesRequest.setState({
        request: { images: [{ id: 'broken', name: 'photo.png' }], hiddenCount: 0, exportAgain: async () => true, settle: (done) => { settled = done; } },
      });
    });
    const dialog = () => view.queryByRole('alertdialog');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.contains(window.document.activeElement)).toBe(true);

    pressEscape();
    expect(interactionRef.current!.view.session).toBeNull();
    expect(dialog()).not.toBeNull();
    act(() => pointerMove({ x: 340, y: 200 }, 1, NO_KEYS));
    act(() => pointerUp({ x: 340, y: 200 }, NO_KEYS));
    expect(rectX()).toBe(200);
    expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual(['rect']);

    pressEscape();
    expect(dialog()).toBeNull();
    expect(settled).toBe(false);
  });
});
