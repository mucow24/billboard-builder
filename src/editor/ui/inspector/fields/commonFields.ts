import type { CanvasItem } from '../../../document/documentTypes';
import { isOpenArc } from '../../../document/ellipseArc';
import { getRenderBox } from '../../../geometry/renderBox';
import { localToStage, rotateVector } from '../../../geometry/transform2d';
import type {
  ColorField,
  Field,
  GradientFillField,
  NumberField,
  NumberSettings,
  Section,
} from './fieldTypes';

/** A section that starts open: what most of the inspector is. */
export function openSection(key: string, label: string, fields: readonly Field[]): Section {
  return { key, label, startsOpen: true, fields };
}

/** Geometry, Advanced text, Blur and Shadow start closed. */
export function closedSection(key: string, label: string, fields: readonly Field[]): Section {
  return { key, label, startsOpen: false, fields };
}

/**
 * Opacity of the whole item: one control, in one place, for any item or any
 * mix of them. Every kind lists it directly above Blur, so Opacity, Blur and
 * Shadow read as the sections that apply to the whole item.
 */
export const OPACITY_SECTION = openSection('opacity', 'Opacity', [
  {
    widget: 'number',
    key: 'opacity',
    label: 'Opacity',
    tooltip: 'Transparency of the whole item, from 0 (invisible) to 1 (solid).',
    // As Group Opacity: the panel's two Opacity controls move alike.
    digits: 2,
    max: 1,
    min: 0,
    slider: true,
    step: 0.01,
    get: (item) => item.opacity,
    set: (_item, opacity) => ({ opacity }),
  },
]);

export const POSITION_X_FIELD: NumberField = {
  widget: 'number',
  key: 'x',
  label: 'X',
  tooltip: "Horizontal position of the item's top-left corner, in pixels from the left edge of the canvas.",
  digits: 1,
  step: 0.1,
  get: (item) => item.x,
  set: (_item, x) => ({ x }),
};

export const POSITION_Y_FIELD: NumberField = {
  widget: 'number',
  key: 'y',
  label: 'Y',
  tooltip: "Vertical position of the item's top-left corner, in pixels from the top edge of the canvas.",
  digits: 1,
  step: 0.1,
  get: (item) => item.y,
  set: (_item, y) => ({ y }),
};

/** A slider of -180 to 180 degrees that snaps to 0, with a box that takes any angle. */
const ANGLE_SETTINGS: NumberSettings = {
  digits: 0,
  max: 180,
  min: -180,
  slider: true,
  sliderDetentThreshold: 5,
  sliderDetentValue: 0,
  step: 1,
  textMax: Infinity,
  textMin: -Infinity,
};

export const ROTATION_FIELD: NumberField = {
  widget: 'number',
  key: 'rotation',
  label: 'Rotation',
  tooltip: 'Angle of the item in degrees, turning around its center. Positive values turn clockwise.',
  ...ANGLE_SETTINGS,
  get: (item) => item.rotation,
  // Turns around the centre: the top-left corner moves so the centre stays.
  set: (item, rotation) => {
    const renderBox = getRenderBox(item);
    const half = { x: renderBox.width / 2, y: renderBox.height / 2 };
    const center = localToStage(half, renderBox, item.rotation);
    const newHalf = rotateVector(half, rotation);
    return { x: center.x - newHalf.x, y: center.y - newHalf.y, rotation };
  },
};

const fillOf = (item: CanvasItem) => ('fill' in item ? item.fill : '');
const secondaryFillOf = (item: CanvasItem) => ('secondaryFill' in item ? item.secondaryFill : '');
const hasGradient = (item: CanvasItem) => 'gradientEnabled' in item && item.gradientEnabled;

const GRADIENT_FILL_FIELD: GradientFillField = {
  widget: 'gradientFill',
  key: 'gradientFill',
  label: 'Fill',
  // An open ellipse is its curve alone, never filled (its Closed box).
  disabled: (items) => items.every(isOpenArc),
  get: fillOf,
  parts: {
    secondaryFill: secondaryFillOf,
    gradientEnabled: hasGradient,
  },
  apply: (item, action) => {
    switch (action.kind) {
      case 'primaryColor':
        return { fill: action.value };
      case 'secondaryColor':
        return { secondaryFill: action.value };
      case 'swap':
        return { fill: secondaryFillOf(item), secondaryFill: fillOf(item) };
      case 'toggleGradient':
        return { gradientEnabled: action.value };
    }
  },
};

const GRADIENT_ANGLE_FIELD: NumberField = {
  widget: 'number',
  key: 'gradientAngle',
  label: 'Gradient angle',
  tooltip:
    'Direction of the gradient in degrees. 0 runs top to bottom and 90 left to right. Only available while the gradient is on.',
  ...ANGLE_SETTINGS,
  disabled: (items) => items.every((item) => !hasGradient(item) || isOpenArc(item)),
  get: (item) => ('gradientAngle' in item ? item.gradientAngle : 0),
  set: (_item, gradientAngle) => ({ gradientAngle }),
};

/** The Fill section of a text, a shape or a closed polygon. */
export const FILL_SECTION = openSection('fill', 'Fill', [GRADIENT_FILL_FIELD, GRADIENT_ANGLE_FIELD]);

interface StrokeOptions {
  colorTooltip: string;
  /** Lowest width the slider reaches. */
  min: number;
  /** Lowest width the text box takes, below the slider's; the slider's when left out. */
  textMin?: number;
  widthTooltip: string;
}

/**
 * The Stroke section's colour and width, shared by text, lines, polygons and
 * shapes. Each item reads its stroke through its own table, so a text and a
 * rectangle of the same stroke read the same in either order.
 */
export function strokeSection({ colorTooltip, min, textMin, widthTooltip }: StrokeOptions): Section {
  const color: ColorField = {
    widget: 'color',
    key: 'stroke',
    label: 'Color',
    tooltip: colorTooltip,
    generic: { tooltip: 'Color of the outline, or of the line itself.' },
    get: (item) => ('stroke' in item ? item.stroke : ''),
    set: (_item, stroke) => ({ stroke }),
  };
  const width: NumberField = {
    widget: 'number',
    key: 'strokeWidth',
    label: 'Width',
    tooltip: widthTooltip,
    generic: { tooltip: 'Thickness of the outline, or of the line itself, in pixels.' },
    digits: 1,
    max: 50,
    min,
    slider: true,
    step: 1,
    textMax: Infinity,
    textMin,
    get: (item) => ('strokeWidth' in item ? item.strokeWidth : 0),
    set: (_item, strokeWidth) => ({ strokeWidth }),
  };
  return openSection('stroke', 'Stroke', [color, width]);
}

export const BLUR_SECTION = closedSection('blur', 'Blur', [
  {
    widget: 'number',
    key: 'blurRadius',
    label: 'Radius',
    tooltip: 'How much the item is blurred, in pixels. 0 is sharp.',
    digits: 0,
    max: 100,
    min: 0,
    slider: true,
    step: 1,
    textMax: Infinity,
    get: (item) => item.blurRadius,
    set: (_item, blurRadius) => ({ blurRadius }),
  },
]);

type ShadowNumberKey = 'blur' | 'offsetX' | 'offsetY' | 'opacity';

/** One number of the drop shadow; the write keeps the rest of the item's own shadow. */
function shadowNumberField(
  key: ShadowNumberKey,
  label: string,
  tooltip: string,
  settings: NumberSettings,
): NumberField {
  return {
    widget: 'number',
    key,
    label,
    tooltip,
    ...settings,
    get: (item) => item.shadow[key],
    set: (item, value) => ({ shadow: { ...item.shadow, [key]: value } }),
  };
}

/** A slider of -100 to 100 pixels that snaps to 0, with a box that takes any offset. */
const OFFSET_SETTINGS: NumberSettings = {
  digits: 1,
  max: 100,
  min: -100,
  slider: true,
  sliderDetentThreshold: 2,
  sliderDetentValue: 0,
  step: 1,
  textMax: Infinity,
  textMin: -Infinity,
};

export const SHADOW_SECTION = closedSection('shadow', 'Shadow', [
  shadowNumberField('opacity', 'Opacity', 'Transparency of the shadow, from 0 (no shadow) to 1 (solid).', {
    digits: 1,
    max: 1,
    min: 0,
    slider: true,
    step: 0.1,
  }),
  {
    widget: 'color',
    key: 'color',
    label: 'Color',
    tooltip: 'Color of the drop shadow.',
    get: (item) => item.shadow.color,
    set: (item, color) => ({ shadow: { ...item.shadow, color } }),
  },
  shadowNumberField('blur', 'Blur Radius', "How soft the shadow's edge is, in pixels. 0 gives a hard edge.", {
    digits: 1,
    max: 100,
    min: 0,
    slider: true,
    step: 1,
    textMax: Infinity,
  }),
  shadowNumberField(
    'offsetX',
    'Offset X',
    'How far the shadow sits to the right of the item, in pixels. Negative values move it left.',
    OFFSET_SETTINGS,
  ),
  shadowNumberField(
    'offsetY',
    'Offset Y',
    'How far the shadow sits below the item, in pixels. Negative values move it up.',
    OFFSET_SETTINGS,
  ),
]);
