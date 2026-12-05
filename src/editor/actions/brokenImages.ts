import { create } from 'zustand';

import type { CanvasItem, ImageCanvasItem, ProjectDocument } from '../document/documentTypes';
import { collectLeafItems, flattenVisibleLeafNodes } from '../document/sceneGraph';
import { isImageBroken, retryImages } from '../state/imageLoadStatus';
import { useEditorStore } from '../state/store';

/**
 * An export that meets a shown image the canvas could not load
 * (`isImageBroken`, which the image store keeps) refuses to write it, and asks
 * instead, in the broken images dialog, whether to remove the broken images
 * and export without them. A hidden image is not exported, so a broken one
 * neither blocks an export nor is removed.
 */
export interface BrokenImagesRequest {
  /** The shown broken image layers, in layer order: what blocks the export. */
  images: Array<{ id: string; name: string }>;
  /** How many hidden image layers could not be loaded either. */
  hiddenCount: number;
  /** The export the user asked for, run again once the images are removed. */
  exportAgain: () => Promise<boolean>;
  /** True once the export no longer wants the answer (its clipboard write was refused, B46). */
  stopped?: () => boolean;
  /** Ends the wait of the export that asked, with what the answer did. */
  settle: (done: boolean) => void;
}

/** The broken images dialog's question, while it is open. */
export const useBrokenImagesRequest = create<{ request: BrokenImagesRequest | null }>(() => ({ request: null }));

const isImage = (item: CanvasItem): item is ImageCanvasItem => item.kind === 'image';
const broken = (images: ImageCanvasItem[]) => images.filter((image) => isImageBroken(image.src));

function imageLayers(document: ProjectDocument) {
  const shown = flattenVisibleLeafNodes(document.nodes)
    .map(({ item }) => item)
    .filter(isImage);
  const shownIds = new Set(shown.map((image) => image.id));
  const hidden = document.nodes
    .flatMap(collectLeafItems)
    .filter(isImage)
    .filter((image) => !shownIds.has(image.id));
  return { shown, hidden };
}

/**
 * Tries each broken image `document` shows once more (`retryImages`), so that
 * one that was only slow is not refused, and when there is one, loads the
 * hidden images too (the canvas has not loaded them), so the dialog can say
 * whether any of them is broken. All in one go: the wait is one load
 * deadline at most. Resolves when each has loaded or failed again, with
 * whether a shown image was broken.
 */
export async function retryBrokenImages(document: ProjectDocument): Promise<boolean> {
  const { shown, hidden } = imageLayers(document);
  const sources = broken(shown).map((image) => image.src);
  if (sources.length === 0) return false;
  await retryImages([...sources, ...hidden.map((image) => image.src)]);
  return true;
}

/**
 * Null when `document` shows no broken image: the export goes ahead. Else
 * opens the broken images dialog in place of the export, and resolves once
 * it is answered, with what the answer did: false on cancel, and on remove
 * what `exportAgain` did. A dialog still open for an earlier export is
 * replaced, and that export resolves false: the dialog runs the export asked
 * for last. The hidden images it counts are those known to be broken
 * (`retryBrokenImages` loads them). Once `stopped`, "remove" closes the
 * dialog and does nothing else.
 */
export function askToRemoveBrokenImages(
  document: ProjectDocument,
  exportAgain: () => Promise<boolean>,
  stopped?: () => boolean,
): Promise<boolean | null> {
  const { shown, hidden } = imageLayers(document);
  const blocking = broken(shown);
  if (blocking.length === 0) return Promise.resolve(null);
  useBrokenImagesRequest.getState().request?.settle(false);
  return new Promise<boolean>((settle) => {
    useBrokenImagesRequest.setState({
      request: {
        images: blocking.map(({ id, name }) => ({ id, name })),
        hiddenCount: broken(hidden).length,
        exportAgain,
        stopped,
        settle,
      },
    });
  });
}

/**
 * The answer to the broken images dialog. "remove" deletes the images it
 * names, in one step that undo takes back, then runs the export the user
 * asked for, and resolves with what it did. "cancel" selects them, so the
 * user sees where they are.
 */
export async function answerBrokenImages(answer: 'remove' | 'cancel'): Promise<boolean> {
  const { request } = useBrokenImagesRequest.getState();
  if (!request) return false;
  useBrokenImagesRequest.setState({ request: null });
  const nodeIds = request.images.map((image) => image.id);
  const { dispatch } = useEditorStore.getState();
  let done = false;
  try {
    if (answer === 'cancel') {
      dispatch({ type: 'select_nodes', nodeIds });
      return false;
    }
    if (request.stopped?.()) return false;
    dispatch({ type: 'delete_nodes', nodeIds });
    done = await request.exportAgain();
    return done;
  } finally {
    request.settle(done);
  }
}
