import type { CanvasItem } from '../../../document/documentTypes';
import { isLineItem } from '../../../document/polygonVertices';
import type { Section } from './fieldTypes';
import { generatorSections } from './generatorFields';
import { IMAGE_SECTIONS } from './imageFields';
import {
  ELLIPSE_SECTIONS,
  LINE_SECTIONS,
  NGON_SECTIONS,
  POLYGON_SECTIONS,
  RECTANGLE_SECTIONS,
} from './shapeFields';
import { TEXT_SECTIONS } from './textFields';

/**
 * The inspector's sections for one item, in display order. A function, not a
 * table by kind: an open polygon is a line and gets the line's sections, and a
 * generator's limits depend on its settings and on the size of the canvas.
 */
export function sectionsFor(
  item: CanvasItem,
  canvasSize?: { height: number; width: number },
): readonly Section[] {
  switch (item.kind) {
    case 'text':
      return TEXT_SECTIONS;
    case 'image':
      return IMAGE_SECTIONS;
    case 'rectangle':
      return RECTANGLE_SECTIONS;
    case 'ellipse':
      return ELLIPSE_SECTIONS;
    case 'ngon':
      return NGON_SECTIONS;
    case 'polygon':
      return isLineItem(item) ? LINE_SECTIONS : POLYGON_SECTIONS;
    case 'generator':
      return generatorSections(item, canvasSize);
    default:
      return [];
  }
}
