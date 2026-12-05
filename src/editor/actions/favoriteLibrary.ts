import { isLineItem } from '../document/polygonVertices';
import { parseRichText } from '../document/richText';
import {
  cloneCanvasNode,
  DUPLICATE_ITEM_OFFSET,
  isGroupNode,
  unlockCanvasNode,
} from '../document/sceneGraph';
import type { CanvasNode } from '../document/documentTypes';
import type { StoredFavorite } from '../persistence/favoriteLibraryService';

/** The words a text shows, as one line: its markup tags are not part of its name. */
function normalizeFavoriteTextContent(text: string): string {
  const compactText = parseRichText(text).plain.trim().replace(/\s+/g, ' ');
  if (!compactText) {
    return 'Empty text';
  }
  return compactText.length > 40 ? `${compactText.slice(0, 40)}...` : compactText;
}

function getSingleNodeFavoriteLabel(node: CanvasNode): string {
  if (isGroupNode(node)) {
    return node.name || 'Group';
  }

  switch (node.kind) {
    case 'rectangle':
      return 'Rectangle';
    case 'ellipse':
      return 'Ellipse';
    case 'ngon':
      return 'N-gon';
    case 'polygon':
      return isLineItem(node) ? 'Line' : 'Polygon';
    case 'text':
      return `Text:${normalizeFavoriteTextContent(node.text)}`;
    case 'image':
      return 'Image';
    case 'generator':
      return node.name || 'Generator';
  }
}

export function buildDefaultFavoriteName(nodes: readonly CanvasNode[]): string {
  if (nodes.length === 1) {
    const label = getSingleNodeFavoriteLabel(nodes[0]!);
    return label.startsWith('Text:') ? label : `${label} favorite`;
  }
  return `${nodes.length} items favorite`;
}

export function uniquifyFavoriteName(
  baseName: string,
  favorites: readonly Pick<StoredFavorite, 'name'>[],
): string {
  const existingNames = new Set(favorites.map((favorite) => favorite.name));
  if (!existingNames.has(baseName)) {
    return baseName;
  }

  let nextIndex = 2;
  let nextName = `${baseName} (${nextIndex})`;
  while (existingNames.has(nextName)) {
    nextIndex += 1;
    nextName = `${baseName} (${nextIndex})`;
  }

  return nextName;
}

/**
 * Copies of a favorite's nodes to place on the canvas, offset a step further
 * on each time. Like a pasted copy, a placed one starts unlocked, whatever
 * the favorite was saved from.
 */
export function instantiateFavoriteNodes(
  nodes: readonly CanvasNode[],
  repeatCount: number,
): CanvasNode[] {
  return nodes.map((node) =>
    unlockCanvasNode(cloneCanvasNode(node, DUPLICATE_ITEM_OFFSET * repeatCount))
  );
}
