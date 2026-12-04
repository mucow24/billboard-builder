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
 * one that was only slow is not refused. Resolves when each has loaded or
 * failed again, with whether there were any.
 */
export async function retryBrokenImages(document: ProjectDocument): Promise<boolean> {
  const sources = broken(imageLayers(document).shown).map((image) => image.src);
  if (sources.length === 0) return false;
  await retryImages(sources);
  return true;
}

/**
 * When `document` shows a broken image, opens the broken images dialog for an
 * export that then does not happen, and resolves with true; `exportAgain` is
 * what removing them runs. Before it opens, the hidden images are tried once
 * (the canvas has not loaded them), so the dialog can say whether any of them
 * is broken too.
 */
export async function askToRemoveBrokenImages(
  document: ProjectDocument,
  exportAgain: () => Promise<boolean>,
): Promise<boolean> {
  const { shown, hidden } = imageLayers(document);
  const blocking = broken(shown);
  if (blocking.length === 0) return false;
  await retryImages(hidden.map((image) => image.src));
  useBrokenImagesRequest.setState({
    request: {
      images: blocking.map(({ id, name }) => ({ id, name })),
      hiddenCount: broken(hidden).length,
      exportAgain,
    },
  });
  return true;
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
  if (answer === 'cancel') {
    dispatch({ type: 'select_nodes', nodeIds });
    return false;
  }
  dispatch({ type: 'delete_nodes', nodeIds });
  return request.exportAgain();
}
