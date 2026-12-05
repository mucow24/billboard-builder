import { describe, expect, it } from 'vitest';

import {
  APP_CLIPBOARD_MIME_TYPE,
  readSelectionFromClipboardData,
  writeSelectionToClipboardData,
} from './clipboard';
import { createRectangleItem } from '../editor/document/documentDefaults';
import { normalizeProjectDocument } from '../editor/document/documentNormalizer';
import { makeClipboardData } from '../test/clipboard';
import { everyItemKindDocument } from '../test/everyItemKind';

const clipboardWith = (initialData: Record<string, string> = {}) => makeClipboardData({ initialData });

describe('clipboard helpers', () => {
  it('writes a valid single-item selection payload', () => {
    const clipboardData = clipboardWith();
    const item = createRectangleItem({ id: 'item-1' });

    const didWrite = writeSelectionToClipboardData(clipboardData, [item]);

    expect(didWrite).toBe(true);
    expect(JSON.parse(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE))).toEqual({
      version: 2,
      nodes: [item],
    });
  });

  it('reads a valid single-item selection payload', () => {
    const item = createRectangleItem({ id: 'item-1' });
    const clipboardData = clipboardWith({
      [APP_CLIPBOARD_MIME_TYPE]: JSON.stringify({
        version: 2,
        nodes: [item],
      }),
    });

    expect(readSelectionFromClipboardData(clipboardData)).toEqual([item]);
  });

  it('reads a valid multi-item selection payload', () => {
    const firstItem = createRectangleItem({ id: 'item-1' });
    const secondItem = createRectangleItem({ id: 'item-2', x: 320, y: 240 });
    const clipboardData = clipboardWith({
      [APP_CLIPBOARD_MIME_TYPE]: JSON.stringify({
        version: 2,
        nodes: [firstItem, secondItem],
      }),
    });

    expect(readSelectionFromClipboardData(clipboardData)).toEqual([firstItem, secondItem]);
  });

  // Group 5 of UT/T4 (plan to A): every field of every item kind, and of a
  // group, survives a copy and a paste. A generator layer's size is the
  // canvas's: the clipboard is read with no canvas, and the paste fits the
  // layer to the canvas it lands on, so the nodes are compared as pasted.
  it('copies and pastes every item kind in a group, keeping every field', () => {
    const document = normalizeProjectDocument(everyItemKindDocument());
    const clipboardData = clipboardWith();

    expect(writeSelectionToClipboardData(clipboardData, document.nodes)).toBe(true);
    const read = readSelectionFromClipboardData(clipboardData);
    expect(read).not.toBeNull();
    expect(normalizeProjectDocument({ ...document, nodes: read! }).nodes).toEqual(document.nodes);
  });

  it('returns null for unsupported or invalid clipboard payloads', () => {
    const invalidPayloads = [
      '',
      '{',
      JSON.stringify({ version: 2, items: [] }),
      JSON.stringify({ version: 2, nodes: [{ id: '' }] }),
    ];

    for (const payload of invalidPayloads) {
      const clipboardData = clipboardWith({
        [APP_CLIPBOARD_MIME_TYPE]: payload,
      });

      expect(readSelectionFromClipboardData(clipboardData)).toBeNull();
    }
  });
});
