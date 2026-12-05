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

  type Item = { types: string[]; data: Record<string, Blob | Promise<Blob>> };
  const blob = new Blob(['png-bytes'], { type: 'image/png' });

  /** Stubs the clipboard, as FL-11 does: nothing reaches the machine's clipboard. */
  function stubClipboard(takesPromises: boolean) {
    globalThis.fetch = vi.fn(async () => ({ blob: async () => blob })) as unknown as typeof fetch;
    const writes: Item[][] = [];
    const write = vi.fn(async (items: Item[]) => void writes.push(items));
    Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = vi.fn(function (this: Item, data: Item['data']) {
      if (!takesPromises && Object.values(data).some((value) => value instanceof Promise)) {
        throw new TypeError('Failed to construct ClipboardItem: not a Blob');
      }
      this.types = Object.keys(data);
      this.data = data;
    });
    return { write, writes };
  }

  // B46: a browser may refuse a clipboard write that starts seconds after the
  // click, so the write starts at once with a promise of the picture.
  it('writes at once, as image/png, a promise of the PNG the picture will be', async () => {
    const { write, writes } = stubClipboard(true);
    let draw!: (dataUrl: string) => void;

    const written = copyPngToClipboard(new Promise((resolve) => (draw = resolve)));

    expect(write).toHaveBeenCalledOnce();
    expect(writes[0][0].types).toEqual(['image/png']);
    draw('data:image/png;base64,abc123');
    await written;
    expect(globalThis.fetch).toHaveBeenCalledWith('data:image/png;base64,abc123');
    await expect(writes[0][0].data['image/png']).resolves.toBe(blob);
  });

  it('where ClipboardItem takes no promise, writes the PNG once the picture is there', async () => {
    const { write, writes } = stubClipboard(false);
    let draw!: (dataUrl: string) => void;

    const written = copyPngToClipboard(new Promise((resolve) => (draw = resolve)));

    expect(write).not.toHaveBeenCalled();
    draw('data:image/png;base64,abc123');
    await written;
    expect(write).toHaveBeenCalledOnce();
    expect(writes[0][0].data['image/png']).toBe(blob);
  });

  // The stand-in write does not read the item, as a browser that refused the
  // write first would not: the picture's failure is then left to this code.
  it('makes the write once, and leaves no failure unhandled, when the picture fails', async () => {
    const { write, writes } = stubClipboard(true);

    await copyPngToClipboard(Promise.reject(new Error('No picture to copy.')));
    // A turn, in which a failure left unhandled is reported (and fails the run).
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(write).toHaveBeenCalledOnce();
    await expect(writes[0][0].data['image/png']).rejects.toThrow('No picture to copy.');
  });

  it('where ClipboardItem takes no promise, makes no write and fails with the picture when it fails', async () => {
    const { write } = stubClipboard(false);

    await expect(copyPngToClipboard(Promise.reject(new Error('No picture to copy.')))).rejects.toThrow('No picture to copy.');
    expect(write).not.toHaveBeenCalled();
  });
});
