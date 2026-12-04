import type { CanvasItem } from '../../../document/documentTypes';
import { getDrawnSize } from '../../../document/itemScale';
import { resizeItemTo, type SizeTarget } from '../../../geometry/imagePresentation';
import type { DimensionAction, DimensionsField } from './fieldTypes';

// W and H are the size the item is drawn at, width * scaleX by
// height * scaleY, and Width % and Height % are that scale (see itemScale.ts).
// Typing W or H sets the size outright: it goes into width or height and the
// scale of that axis goes back to 1, as after a resize by a handle.
// (Polygons and lines do not have this field: their size is their vertices.)
//
// A typed size keeps an item's proportions when that item's own ratio lock is
// on, and the chain beside W and H shows and toggles that lock: the other side
// follows, and a typed percentage sets both percentages. With several items
// selected each one follows its own lock, whatever the others hold.
//
// An image has one ratio lock, its "Preserve aspect ratio" setting
// (`preserveAspectRatio`), which also covers its handles on the canvas and a
// group resize: `lockAspectRatio` is for the other kinds only.

function hasLockedRatio(item: CanvasItem): boolean {
  return item.kind === 'image' ? item.preserveAspectRatio : item.lockAspectRatio;
}

type Axis = 'width' | 'height';

/** A target that changes one axis only. */
const along = (mode: SizeTarget['mode'], axis: Axis, value: number): SizeTarget =>
  axis === 'width' ? { mode, width: value, height: null } : { mode, width: null, height: value };

/** The size W, H, Width % or Height % asks the item to be drawn at. */
function targetSize(item: CanvasItem, action: Exclude<DimensionAction, { kind: 'resetOriginal' | 'setLock' }>): SizeTarget {
  const [axis, other]: [Axis, Axis] =
    action.kind === 'absWidth' || action.kind === 'pctWidth' ? ['width', 'height'] : ['height', 'width'];
  const locked = hasLockedRatio(item);
  if (action.kind === 'pctWidth' || action.kind === 'pctHeight') {
    const scale = action.value / 100;
    return locked ? { mode: 'scale', width: scale, height: scale } : along('scale', axis, scale);
  }
  if (!locked) return along('size', axis, action.value);
  const drawn = getDrawnSize(item);
  const follows = drawn[axis] > 0 ? (drawn[other] * action.value) / drawn[axis] : drawn[other];
  return axis === 'width'
    ? { mode: 'size', width: action.value, height: follows }
    : { mode: 'size', width: follows, height: action.value };
}

export const DIMENSIONS_FIELD: DimensionsField = {
  widget: 'dimensions',
  key: 'dimensions',
  label: 'Dimensions',
  get: (item) => getDrawnSize(item).width,
  parts: {
    height: (item) => getDrawnSize(item).height,
    scaleX: (item) => item.scaleX,
    scaleY: (item) => item.scaleY,
    lockAspectRatio: hasLockedRatio,
    isImage: (item) => item.kind === 'image',
    originalWidth: (item) => (item.kind === 'image' ? item.originalWidth : null),
    originalHeight: (item) => (item.kind === 'image' ? item.originalHeight : null),
  },
  apply: (item, action) => {
    switch (action.kind) {
      case 'setLock':
        return item.kind === 'image'
          ? { preserveAspectRatio: action.value }
          : { lockAspectRatio: action.value };
      case 'resetOriginal':
        if (item.kind !== 'image') return {};
        return {
          width: item.originalWidth,
          height: item.originalHeight,
          scaleX: 1,
          scaleY: 1,
          sourceTransform: {
            x: 0,
            y: 0,
            width: item.originalWidth,
            height: item.originalHeight,
            rotation: 0,
          },
        };
      default:
        return resizeItemTo(item, targetSize(item, action));
    }
  },
};
