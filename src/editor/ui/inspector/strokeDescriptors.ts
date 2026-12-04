import { createColorField, createNumberField, SECTION_ORDER } from './inspectorFieldHelpers';
import type { InspectorFieldDescriptor } from './selectionInspectorModel';

interface StrokeDescriptorOptions {
  colorTooltip: string;
  /** Lowest width the slider reaches. */
  min: number;
  /** Lowest width the text box takes, below the slider's; the slider's when left out. */
  textMin?: number;
  widthTooltip: string;
}

/**
 * The Stroke section's colour and width, shared by text, lines, polygons and
 * shapes. A multi-selection reads every item through the first item's
 * descriptors, so the getters read any item that has a stroke, whatever its
 * kind: a text and a rectangle of the same stroke read the same in either order.
 */
export function createStrokeDescriptors({
  colorTooltip,
  min,
  textMin,
  widthTooltip,
}: StrokeDescriptorOptions): InspectorFieldDescriptor[] {
  return [
    createColorField({
      buildChange: (_context, nextValue) => ({ stroke: nextValue }),
      fieldOrder: 10,
      getValue: (item) => ('stroke' in item ? item.stroke : ''),
      label: 'Color',
      tooltip: colorTooltip,
      propertyKey: 'stroke',
      sectionKey: 'stroke',
      sectionLabel: 'Stroke',
      sectionOrder: SECTION_ORDER.stroke,

      valueType: 'color',
    }),
    createNumberField({
      buildChange: (_context, nextValue) => ({ strokeWidth: nextValue }),
      digits: 1,
      fieldOrder: 20,
      getValue: (item) => ('strokeWidth' in item ? item.strokeWidth : 0),
      label: 'Width',
      tooltip: widthTooltip,
      max: 50,
      min,
      propertyKey: 'strokeWidth',
      sectionKey: 'stroke',
      sectionLabel: 'Stroke',
      sectionOrder: SECTION_ORDER.stroke,
      slider: true,
      step: 1,
      textMax: Infinity,
      textMin,

      valueType: 'number',
    }),
  ];
}
