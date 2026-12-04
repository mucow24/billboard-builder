import type { CanvasItem, ImageAdjustments } from '../../../document/documentTypes';
import {
  buildImageMirrorChange,
  buildResetImageCropChange,
  isImageCropped,
} from '../../../geometry/imagePresentation';
import {
  BLUR_SECTION,
  closedSection,
  openSection,
  POSITION_X_FIELD,
  POSITION_Y_FIELD,
  ROTATION_FIELD,
  SHADOW_SECTION,
} from './commonFields';
import { DIMENSIONS_FIELD } from './dimensionsField';
import type { NumberField, NumberSettings, Section } from './fieldTypes';

/** One of the image's adjustments; the write keeps the item's own others. */
function adjustmentChange(item: CanvasItem, changes: Partial<ImageAdjustments>): Partial<CanvasItem> {
  return item.kind === 'image' ? { adjustments: { ...item.adjustments, ...changes } } : {};
}

function adjustmentField(
  key: 'brightness' | 'contrast' | 'tintStrength',
  label: string,
  tooltip: string,
  settings: NumberSettings,
): NumberField {
  return {
    widget: 'number',
    key,
    label,
    tooltip,
    digits: 0,
    min: 0,
    slider: true,
    ...settings,
    get: (item) => (item.kind === 'image' ? item.adjustments[key] : 0),
    set: (item, value) => adjustmentChange(item, { [key]: value }),
  };
}

const isCroppedImage = (item: CanvasItem) => item.kind === 'image' && isImageCropped(item);

export const IMAGE_SECTIONS: readonly Section[] = [
  openSection('image', 'Image', [
    {
      // Flips what the frame shows, not the picture inside its own footprint.
      widget: 'toggle',
      key: 'mirrorHorizontal',
      label: 'Mirror',
      tooltip: 'Flip the image left to right.',
      get: (item) => item.kind === 'image' && item.mirrorHorizontal,
      set: (item, mirrored) =>
        item.kind === 'image' ? buildImageMirrorChange(item, mirrored) : { mirrorHorizontal: mirrored },
    },
    {
      widget: 'checkbox',
      key: 'preserveAspectRatio',
      label: 'Preserve aspect ratio',
      tooltip:
        "Keep the image's proportions however it is resized: by its handles on the canvas, with a group, or by typing a width or height. The lock beside W and H is this same setting.",
      get: (item) => item.kind === 'image' && item.preserveAspectRatio,
      set: (_item, preserveAspectRatio) => ({ preserveAspectRatio }),
    },
    adjustmentField('brightness', 'Brightness', 'Lighten or darken the image. 100 leaves it unchanged.', {
      max: 200,
      sliderDetentThreshold: 3,
      sliderDetentValue: 100,
    }),
    adjustmentField('contrast', 'Contrast', 'Difference between light and dark areas. 50 leaves the image unchanged.', {
      max: 100,
      sliderDetentThreshold: 2,
      sliderDetentValue: 50,
    }),
    {
      widget: 'number',
      key: 'opacity',
      label: 'Opacity',
      tooltip: 'Transparency of the image, from 0 (invisible) to 1 (solid).',
      digits: 1,
      max: 1,
      min: 0,
      slider: true,
      step: 0.1,
      get: (item) => item.opacity,
      set: (_item, opacity) => ({ opacity }),
    },
    {
      widget: 'color',
      key: 'tintColor',
      label: 'Tint color',
      tooltip: 'Color blended over the image. Has no effect while Tint strength is 0.',
      get: (item) => (item.kind === 'image' ? item.adjustments.tintColor : ''),
      set: (item, tintColor) => adjustmentChange(item, { tintColor }),
    },
    adjustmentField(
      'tintStrength',
      'Tint strength',
      'How strongly the tint color covers the image, from 0 (none) to 100 (solid color).',
      { max: 100 },
    ),
    {
      widget: 'action',
      look: 'text',
      key: 'resetCrop',
      label: 'Reset crop',
      tooltip:
        'Undo the crop: fit the whole image into its current box, stretching it if the box has different proportions. Only available while the image is cropped.',
      disabled: (items) => !items.some(isCroppedImage),
      get: isCroppedImage,
      apply: (item) => (item.kind === 'image' && isImageCropped(item) ? buildResetImageCropChange(item) : {}),
    },
  ]),
  closedSection('geometry', 'Geometry', [POSITION_X_FIELD, POSITION_Y_FIELD, DIMENSIONS_FIELD, ROTATION_FIELD]),
  BLUR_SECTION,
  SHADOW_SECTION,
];
