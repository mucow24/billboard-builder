import type { TextCanvasItem } from '../../../document/documentTypes';

/** What a text draws, apart from where: equal keys lay out and draw alike. */
export const textContentKey = (item: TextCanvasItem) => JSON.stringify({ ...item, x: 0, y: 0, rotation: 0 });
