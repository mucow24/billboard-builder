import { useEffect, type RefObject } from 'react';

import { useEditorStore } from '../state/store';
import { showPropertiesTab } from './shellStore';

/**
 * The canvas asked for a text's box (`textEditRequest`): the Properties tab
 * is shown, so that the box is there to take the focus. Wired once, in the
 * app, since the panel may be on another tab or folded away.
 */
export function useTextEditOpensProperties() {
  const request = useEditorStore((state) => state.textEditRequest);
  useEffect(() => {
    if (request) showPropertiesTab();
  }, [request]);
}

/**
 * The Text content box takes the focus the canvas asked for, once the
 * Properties panel shows the text it was asked for alone: the whole text
 * selected for a new text, the caret at the end for one double-clicked. A
 * request made during a press is taken when the press ends (`afterPress`),
 * and dropped if the press is cancelled instead.
 */
export function useTextEditFocus(boxRef: RefObject<HTMLTextAreaElement | null>) {
  const request = useEditorStore((state) => state.textEditRequest);
  const selectedNodeIds = useEditorStore((state) => state.editor.session.selectedNodeIds);
  const takeRequest = useEditorStore((state) => state.takeTextEditRequest);
  useEffect(() => {
    const box = boxRef.current;
    if (!request || !box || selectedNodeIds.length !== 1 || selectedNodeIds[0] !== request.itemId) return;
    const focusBox = () => {
      box.focus();
      if (request.selectAll) {
        box.select();
      } else {
        box.setSelectionRange(box.value.length, box.value.length);
      }
      takeRequest();
    };
    if (!request.afterPress) {
      focusBox();
      return;
    }
    // A press that ends any other way (cancelled, Escape, the window losing
    // the focus) drops the request: a later press must not set it off.
    const dropRequest = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      takeRequest();
    };
    const dropEvents = ['pointercancel', 'blur', 'keydown'] as const;
    window.addEventListener('pointerup', focusBox, { once: true });
    for (const type of dropEvents) window.addEventListener(type, dropRequest);
    return () => {
      window.removeEventListener('pointerup', focusBox);
      for (const type of dropEvents) window.removeEventListener(type, dropRequest);
    };
  }, [boxRef, request, selectedNodeIds, takeRequest]);
}
