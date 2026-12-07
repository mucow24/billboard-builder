import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyPngToClipboard, downloadPng, encodePng } from './exportPng';

describe('encodePng', () => {
  // B88: toBlob encodes away from the page's thread; toDataURL held it.
  it('encodes the canvas with toBlob, as a PNG, and never with toDataURL', async () => {
    const png = new Blob(['png-bytes'], { type: 'image/png' });
    const canvas = document.createElement('canvas');
    const toBlob = vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => callback(png));
    const toDataURL = vi.spyOn(canvas, 'toDataURL');

    await expect(encodePng(canvas)).resolves.toBe(png);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('fails when the browser gives no picture', async () => {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => callback(null));
    await expect(encodePng(canvas)).rejects.toThrow('The browser could not encode the picture.');
  });
});

describe('downloadPng', () => {
  it('downloads the PNG under the name given', () => {
    const originalCreateElement = document.createElement.bind(document);
    const anchor = originalCreateElement('a');
    const anchorClick = vi.spyOn(anchor, 'click').mockImplementation(() => {});
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tagName: string) => (tagName === 'a' ? anchor : originalCreateElement(tagName)));
    const createObjectURL = vi.fn(() => 'blob:png-url');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const png = new Blob(['png-bytes'], { type: 'image/png' });

    downloadPng(png, 'bb-export.png');

    expect(createObjectURL).toHaveBeenCalledWith(png);
    expect(anchor.href).toBe('blob:png-url');
    expect(anchor.download).toBe('bb-export.png');
    expect(anchorClick).toHaveBeenCalledOnce();

    createElementSpy.mockRestore();
  });
});

describe('copyPngToClipboard', () => {
  const originalClipboard = navigator.clipboard;
  const originalClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
    });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = originalClipboardItem;
  });

  type Item = { types: string[]; data: Record<string, Blob | Promise<Blob>> };
  const blob = new Blob(['png-bytes'], { type: 'image/png' });

  /** Stubs the clipboard, as FL-11 does: nothing reaches the machine's clipboard. */
  function stubClipboard(takesPromises: boolean) {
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
    let draw!: (png: Blob) => void;

    const written = copyPngToClipboard(new Promise((resolve) => (draw = resolve)));

    expect(write).toHaveBeenCalledOnce();
    expect(writes[0][0].types).toEqual(['image/png']);
    draw(blob);
    await written;
    await expect(writes[0][0].data['image/png']).resolves.toBe(blob);
  });

  it('where ClipboardItem takes no promise, writes the PNG once the picture is there', async () => {
    const { write, writes } = stubClipboard(false);
    let draw!: (png: Blob) => void;

    const written = copyPngToClipboard(new Promise((resolve) => (draw = resolve)));

    expect(write).not.toHaveBeenCalled();
    draw(blob);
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
