import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyPngToClipboard, downloadPng } from './exportPng';

describe('downloadPng', () => {
  it('downloads the PNG under the name given', () => {
    const originalCreateElement = document.createElement.bind(document);
    const anchor = originalCreateElement('a');
    const anchorClick = vi.spyOn(anchor, 'click').mockImplementation(() => {});
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tagName: string) => (tagName === 'a' ? anchor : originalCreateElement(tagName)));

    downloadPng('data:image/png;base64,abc123', 'bb-export.png');

    expect(anchor.href).toBe('data:image/png;base64,abc123');
    expect(anchor.download).toBe('bb-export.png');
    expect(anchorClick).toHaveBeenCalledOnce();

    createElementSpy.mockRestore();
  });
});

describe('copyPngToClipboard', () => {
  const originalClipboard = navigator.clipboard;
  const originalClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
    });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = originalClipboardItem;
    globalThis.fetch = originalFetch;
  });

  it('writes the PNG to the system clipboard as image/png', async () => {
    const blob = new Blob(['png-bytes'], { type: 'image/png' });
    globalThis.fetch = vi.fn(async () => ({ blob: async () => blob })) as unknown as typeof fetch;

    const writes: unknown[][] = [];
    const write = vi.fn(async (items: unknown[]) => {
      writes.push(items);
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { write },
      configurable: true,
    });

    type ClipboardItemCtor = new (data: Record<string, Blob>) => { types: string[]; data: Record<string, Blob> };
    const ClipboardItemMock = vi.fn(function (this: { types: string[]; data: Record<string, Blob> }, data: Record<string, Blob>) {
      this.types = Object.keys(data);
      this.data = data;
    }) as unknown as ClipboardItemCtor;
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = ClipboardItemMock;

    await copyPngToClipboard('data:image/png;base64,abc123');

    expect(globalThis.fetch).toHaveBeenCalledWith('data:image/png;base64,abc123');
    expect(write).toHaveBeenCalledOnce();
    const items = writes[0] as Array<{ types: string[]; data: Record<string, Blob> }>;
    expect(items).toHaveLength(1);
    expect(items[0].types).toEqual(['image/png']);
    expect(items[0].data['image/png']).toBe(blob);
  });
});
