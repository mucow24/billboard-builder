import type {
  CanvasItem,
  ImageCanvasItem,
  ImageCropRect,
  ImageSourceTransform,
} from '../document/documentTypes';
import { getDrawnSize } from '../document/itemScale';

const MIN_SCALE = 0.0001;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface ImageNodePresentation {
  height: number;
  rotation: number;
  scaleX: number;
  width: number;
  x: number;
  y: number;
}

/** Degrees within which a picture's turn counts as a whole number of quarter turns. */
const QUARTER_TURN_EPSILON = 0.001;

/** The number of quarter turns (0 to 3) in `degrees`, or null when it is not a whole number of them. */
function quarterTurnsOf(degrees: number): number | null {
  const quarters = degrees / 90;
  const whole = Math.round(quarters);
  if (Math.abs(quarters - whole) * 90 > QUARTER_TURN_EPSILON) return null;
  return ((whole % 4) + 4) % 4;
}

/**
 * The picture's placement after its frame is stretched by `ratioX` across and
 * `ratioY` down. Its top-left corner, (x, y), is a point of the frame and is
 * stretched with it; its width and height run along the picture's own axes.
 *
 * - Unturned or turned half way, the picture's axes are the frame's.
 * - Turned a quarter either way, the picture's width runs down the frame and
 *   its height across, so each is stretched by the other ratio.
 * - Turned by any other angle, the picture cannot be stretched unevenly
 *   without shearing it. It is scaled evenly instead, by the larger ratio,
 *   about the point of the frame its centre is stretched to. That keeps it as
 *   large as the stretch along either axis, but it does not always keep the
 *   frame covered: when the frame sits off the picture's centre, the stretch
 *   can carry a corner of the frame past the picture's edge and leave that
 *   part of the frame empty. Covering it exactly would take the frame's size,
 *   which this function is not given.
 */
export function scaleImageSourceTransform(
  sourceTransform: ImageSourceTransform,
  ratioX: number,
  ratioY: number,
): ImageSourceTransform {
  const quarters = quarterTurnsOf(sourceTransform.rotation);
  if (ratioX === ratioY || quarters === 0 || quarters === 2) {
    return {
      ...sourceTransform,
      x: sourceTransform.x * ratioX,
      y: sourceTransform.y * ratioY,
      width: sourceTransform.width * ratioX,
      height: sourceTransform.height * ratioY,
    };
  }
  if (quarters !== null) {
    return {
      ...sourceTransform,
      x: sourceTransform.x * ratioX,
      y: sourceTransform.y * ratioY,
      width: sourceTransform.width * ratioY,
      height: sourceTransform.height * ratioX,
    };
  }

  const scale = Math.max(ratioX, ratioY);
  const angle = (sourceTransform.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // From the picture's top-left corner to its centre, in the frame's axes.
  const halfX = (sourceTransform.width / 2) * cos - (sourceTransform.height / 2) * sin;
  const halfY = (sourceTransform.width / 2) * sin + (sourceTransform.height / 2) * cos;
  const centreX = (sourceTransform.x + halfX) * ratioX;
  const centreY = (sourceTransform.y + halfY) * ratioY;
  return {
    ...sourceTransform,
    x: centreX - halfX * scale,
    y: centreY - halfY * scale,
    width: sourceTransform.width * scale,
    height: sourceTransform.height * scale,
  };
}

/**
 * A size to draw an item at, along each axis it changes: a drawn size that
 * goes into the box at scale 1 ('size', as W and H give it) or a scale to draw
 * the box at ('scale', as Width % and Height % give it). An axis that is null
 * keeps its box and its scale.
 */
export interface SizeTarget {
  mode: 'size' | 'scale';
  width: number | null;
  height: number | null;
}

/** The factor that takes `previous` to `next`; 1 where there is nothing to scale. */
const growth = (next: number, previous: number) => (previous > 0 ? next / previous : 1);

/**
 * The change that draws `item` at `target`. An image's picture is stretched
 * with its frame, along each axis by as much as the frame's drawn size grows.
 */
export function resizeItemTo(item: CanvasItem, target: SizeTarget): Partial<CanvasItem> {
  const drawn = getDrawnSize(item);
  const change: Partial<Record<'height' | 'scaleX' | 'scaleY' | 'width', number>> = {};
  const ratio = { width: 1, height: 1 };
  for (const [size, scale] of [['width', 'scaleX'], ['height', 'scaleY']] as const) {
    const value = target[size];
    if (value === null) continue;
    if (target.mode === 'size') {
      change[size] = value;
      change[scale] = 1;
      ratio[size] = growth(value, drawn[size]);
    } else {
      change[scale] = value;
      ratio[size] = growth(value, item[scale]);
    }
  }
  if (item.kind !== 'image') return change;
  return { ...change, sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratio.width, ratio.height) };
}

/** Slack, in canvas pixels, for the rounding left behind by resizes. */
const UNCROPPED_TOLERANCE = 0.01;

/**
 * Where the whole picture has to sit to fill the item's frame exactly: no
 * empty space inside the frame and no picture outside it.
 */
function getFrameFillingSourceTransform(item: ImageCanvasItem): ImageSourceTransform {
  return {
    x: 0,
    y: 0,
    width: item.width * item.scaleX,
    height: item.height * item.scaleY,
    rotation: 0,
  };
}

/** Whether any of the picture is cut off by the frame, or any of the frame is left empty. */
export function isImageCropped(item: ImageCanvasItem): boolean {
  const filling = getFrameFillingSourceTransform(item);
  const current = item.sourceTransform;
  return (
    Math.abs(current.x - filling.x) > UNCROPPED_TOLERANCE ||
    Math.abs(current.y - filling.y) > UNCROPPED_TOLERANCE ||
    Math.abs(current.width - filling.width) > UNCROPPED_TOLERANCE ||
    Math.abs(current.height - filling.height) > UNCROPPED_TOLERANCE ||
    Math.abs(current.rotation - filling.rotation) > UNCROPPED_TOLERANCE
  );
}

/**
 * Undoes the crop without moving or resizing the item: the whole picture is
 * squeezed into the frame as it stands, whatever that does to its proportions.
 */
export function buildResetImageCropChange(
  item: ImageCanvasItem,
): Pick<ImageCanvasItem, 'crop' | 'sourceTransform'> {
  return {
    crop: { x: 0, y: 0, width: item.originalWidth, height: item.originalHeight },
    sourceTransform: getFrameFillingSourceTransform(item),
  };
}

/**
 * How the picture's wrapper is placed in the item's frame: scaled by `scaleX`,
 * then turned by `rotation` degrees, then moved to (`x`, `y`).
 *
 * The picture is turned about its own top-left corner, (`sourceTransform.x`,
 * `sourceTransform.y`). A mirrored picture flips about its own vertical axis
 * and keeps its footprint, so its wrapper starts at the picture's top-right
 * corner: the top-left one moved along the picture's turned width.
 */
export function getImageNodePresentation(
  sourceTransform: ImageSourceTransform,
  mirrorHorizontal: boolean,
): ImageNodePresentation {
  const angle = (sourceTransform.rotation * Math.PI) / 180;
  return {
    x: mirrorHorizontal
      ? sourceTransform.x + sourceTransform.width * Math.cos(angle)
      : sourceTransform.x,
    y: mirrorHorizontal
      ? sourceTransform.y + sourceTransform.width * Math.sin(angle)
      : sourceTransform.y,
    width: sourceTransform.width,
    height: sourceTransform.height,
    rotation: sourceTransform.rotation,
    scaleX: mirrorHorizontal ? -1 : 1,
  };
}

/**
 * Mirror on or off, flipping what the frame shows left to right in place.
 *
 * Mirroring flips the picture about its own vertical axis, inside its own
 * footprint (see getImageNodePresentation). To flip what the frame shows
 * instead, the picture also moves to the far side of the frame and its turn
 * is reversed: the frame's flip, x to frameWidth - x, takes the top-left
 * corner (x, y) of the picture turned by r to the top-left corner
 * (frameWidth - x - width * cos r, y + width * sin r) of the picture turned
 * by -r. The same part of the picture stays in view, so the crop is kept.
 */
export function buildImageMirrorChange(
  item: ImageCanvasItem,
  mirrorHorizontal: boolean,
): Partial<Pick<ImageCanvasItem, 'mirrorHorizontal' | 'sourceTransform'>> {
  if (item.mirrorHorizontal === mirrorHorizontal) {
    return { mirrorHorizontal };
  }
  const st = item.sourceTransform;
  const frameWidth = item.width * item.scaleX;
  const angle = (st.rotation * Math.PI) / 180;
  return {
    mirrorHorizontal,
    sourceTransform: {
      ...st,
      x: frameWidth - st.x - st.width * Math.cos(angle),
      y: st.y + st.width * Math.sin(angle),
      // Never -0, which would read as a turned picture to a strict comparison.
      rotation: st.rotation === 0 ? 0 : -st.rotation,
    },
  };
}

export function buildVisibleImageCropFromSourceTransform(
  item: ImageCanvasItem,
  sourceTransform: ImageSourceTransform,
): ImageCropRect {
  if (Math.abs(sourceTransform.rotation) > 0.001) {
    return item.crop;
  }

  const scaleX = sourceTransform.width / Math.max(item.originalWidth, 1);
  const scaleY = sourceTransform.height / Math.max(item.originalHeight, 1);
  const safeScaleX = Math.max(scaleX, MIN_SCALE);
  const safeScaleY = Math.max(scaleY, MIN_SCALE);
  const width = clamp(item.width / safeScaleX, 1, item.originalWidth);
  const height = clamp(item.height / safeScaleY, 1, item.originalHeight);
  const x = item.mirrorHorizontal
    ? clamp(
        item.originalWidth - width + sourceTransform.x / safeScaleX,
        0,
        item.originalWidth - width,
      )
    : clamp(
        -sourceTransform.x / safeScaleX,
        0,
        item.originalWidth - width,
      );
  const y = clamp(
    -sourceTransform.y / safeScaleY,
    0,
    item.originalHeight - height,
  );

  return {
    x,
    y,
    width,
    height,
  };
}
