import type { CanvasItem } from '../../document/documentTypes';
import { getDrawnSize } from '../../document/itemScale';
import { scaleImageSourceTransform } from '../../rendering/imagePresentation';
import { renderDimensionsField } from './selectionInspectorRenderers';
import { createCustomField, SECTION_ORDER } from './inspectorFieldHelpers';
import type { CustomFieldDescriptor } from './selectionInspectorModel';

export type DimensionAction =
  | { kind: 'absWidth'; value: number; locked: boolean }
  | { kind: 'absHeight'; value: number; locked: boolean }
  | { kind: 'pctWidth'; value: number; locked: boolean }
  | { kind: 'pctHeight'; value: number; locked: boolean }
  | { kind: 'setLock'; value: boolean }
  | { kind: 'resetOriginal' };

// W and H are the size the item is drawn at, width * scaleX by
// height * scaleY, and Width % and Height % are that scale (see itemScale.ts).
// Typing W or H sets the size outright: it goes into width or height and the
// scale of that axis goes back to 1, as after a resize by a handle.
// (Polygons and lines do not have this field: their size is their vertices.)
//
// An image has one ratio lock, its "Preserve aspect ratio" setting
// (`preserveAspectRatio`), which also covers its handles on the canvas and a
// group resize. The chain beside W and H shows and toggles that setting for
// an image, and a typed size follows it: `lockAspectRatio` and the `locked`
// of an action are for the other kinds only. In a mixed selection the widget
// sends one `locked` for every item, and an image still follows its own
// setting.

function hasLockedRatio(item: CanvasItem): boolean {
  return item.kind === 'image' ? item.preserveAspectRatio : item.lockAspectRatio;
}

export function createDimensionsField(): CustomFieldDescriptor {
  return createCustomField({
    buildChange: ({ item }, nextValue) => {
      const action = nextValue as DimensionAction;
      switch (action.kind) {
        case 'absWidth': {
          if (item.kind === 'image') {
            const oldW = item.width * item.scaleX;
            const ratioX = action.value / Math.max(oldW, 1);
            if (item.preserveAspectRatio) {
              const oldH = item.height * item.scaleY;
              return {
                width: action.value,
                height: oldH * ratioX,
                scaleX: 1,
                scaleY: 1,
                sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, ratioX),
              };
            }
            return {
              width: action.value,
              scaleX: 1,
              sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, 1),
            };
          }
          if (!action.locked) return { width: action.value, scaleX: 1 };
          const drawn = getDrawnSize(item);
          return {
            width: action.value,
            height: (drawn.height * action.value) / drawn.width,
            scaleX: 1,
            scaleY: 1,
          };
        }
        case 'absHeight': {
          if (item.kind === 'image') {
            const oldH = item.height * item.scaleY;
            const ratioY = action.value / Math.max(oldH, 1);
            if (item.preserveAspectRatio) {
              const oldW = item.width * item.scaleX;
              return {
                width: oldW * ratioY,
                height: action.value,
                scaleX: 1,
                scaleY: 1,
                sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioY, ratioY),
              };
            }
            return {
              height: action.value,
              scaleY: 1,
              sourceTransform: scaleImageSourceTransform(item.sourceTransform, 1, ratioY),
            };
          }
          if (!action.locked) return { height: action.value, scaleY: 1 };
          const drawn = getDrawnSize(item);
          return {
            width: (drawn.width * action.value) / drawn.height,
            height: action.value,
            scaleX: 1,
            scaleY: 1,
          };
        }
        case 'pctWidth': {
          const newScale = action.value / 100;
          if (item.kind === 'image') {
            const ratioX = newScale / (item.scaleX || 1);
            if (item.preserveAspectRatio) {
              const ratioY = newScale / (item.scaleY || 1);
              return {
                scaleX: newScale,
                scaleY: newScale,
                sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, ratioY),
              };
            }
            return {
              scaleX: newScale,
              sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, 1),
            };
          }
          return action.locked
            ? { scaleX: newScale, scaleY: newScale }
            : { scaleX: newScale };
        }
        case 'pctHeight': {
          const newScale = action.value / 100;
          if (item.kind === 'image') {
            const ratioY = newScale / (item.scaleY || 1);
            if (item.preserveAspectRatio) {
              const ratioX = newScale / (item.scaleX || 1);
              return {
                scaleX: newScale,
                scaleY: newScale,
                sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, ratioY),
              };
            }
            return {
              scaleY: newScale,
              sourceTransform: scaleImageSourceTransform(item.sourceTransform, 1, ratioY),
            };
          }
          return action.locked
            ? { scaleX: newScale, scaleY: newScale }
            : { scaleY: newScale };
        }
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
      }
    },
    fieldOrder: 30,
    getValue: (item) => getDrawnSize(item).width,
    label: 'Dimensions',
    propertyKey: 'dimensions',
    render: renderDimensionsField,
    sectionKey: 'geometry',
    sectionLabel: 'Geometry',
    sectionOrder: SECTION_ORDER.geometry,
    selectors: {
      height: (item) => getDrawnSize(item).height,
      scaleX: (item) => item.scaleX,
      scaleY: (item) => item.scaleY,
      lockAspectRatio: hasLockedRatio,
      originalWidth: (item) => (item.kind === 'image' ? item.originalWidth : null),
      originalHeight: (item) => (item.kind === 'image' ? item.originalHeight : null),
    },

    valueType: 'number',
  });
}
