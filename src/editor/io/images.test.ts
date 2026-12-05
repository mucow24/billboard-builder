import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeClipboardData, makeClipboardItem } from '../../test/clipboard';
import {
  getFirstImageFileFromClipboardData,
  getSvgMarkupFileFromClipboardData,
  IMPORT_IMAGE_LOAD_DEADLINE_MS,
  importImageFile,
  PASTED_SVG_FILE_NAME,
} from './images';

class MockFileReader {
  onerror: null | (() => void) = null;
  onload: null | (() => void) = null;
  result: string | ArrayBuffer | null = null;

  readAsDataURL(file: File) {
    if (file.name === 'broken-read.png') {
      this.onerror?.();
      return;
    }

    // The named cases reach MockImage through the source, which carries the name.
    this.result = ['broken-preview.png', 'never-loads.png', 'slow-load.png', 'slow-error.png'].includes(file.name)
      ? file.name
      : `data:${file.type || 'image/png'};base64,AAA`;
    this.onload?.();
  }
}

class MockImage {
  onerror: null | (() => void) = null;
  onload: null | (() => void) = null;
  naturalWidth = 640;
  naturalHeight = 320;

  set src(value: string) {
    if (value.includes('broken-preview')) {
      this.onerror?.();
      return;
    }
    if (value.includes('never-loads')) {
      return;
    }
    if (value.includes('slow-load')) {
      setTimeout(() => this.onload?.(), IMPORT_IMAGE_LOAD_DEADLINE_MS - 1);
      return;
    }
    if (value.includes('slow-error')) {
      setTimeout(() => this.onerror?.(), IMPORT_IMAGE_LOAD_DEADLINE_MS - 1);
      return;
    }

    this.onload?.();
  }
}

describe('image IO helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('FileReader', MockFileReader);
    vi.stubGlobal('Image', MockImage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the first image file from clipboard items', () => {
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(null, 'text/plain'), makeClipboardItem(imageFile)],
    });

    expect(getFirstImageFileFromClipboardData(clipboardData)).toBe(imageFile);
  });

  it('falls back to clipboard files when items are unusable', () => {
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(null)],
      files: [imageFile],
    });

    expect(getFirstImageFileFromClipboardData(clipboardData)).toBe(imageFile);
  });

  it('ignores clipboard data without images', () => {
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(null, 'text/plain')],
      files: [new File(['text'], 'clipboard.txt', { type: 'text/plain' })],
    });

    expect(getFirstImageFileFromClipboardData(clipboardData)).toBeNull();
  });

  it('accepts typeless clipboard files with an .svg extension', () => {
    const svgFile = new File(['<svg/>'], 'dropped.svg', { type: '' });
    const fromItems = makeClipboardData({ items: [makeClipboardItem(svgFile, '')] });
    const fromFiles = makeClipboardData({ files: [svgFile] });

    expect(getFirstImageFileFromClipboardData(fromItems)).toBe(svgFile);
    expect(getFirstImageFileFromClipboardData(fromFiles)).toBe(svgFile);
  });

  it('still ignores typeless clipboard files without an .svg extension', () => {
    const unknownFile = new File(['data'], 'archive.zip', { type: '' });
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(unknownFile, '')],
      files: [unknownFile],
    });

    expect(getFirstImageFileFromClipboardData(clipboardData)).toBeNull();
  });

  it('imports image metadata from a file upload', async () => {
    const imageFile = new File(['image'], 'poster.png');

    await expect(importImageFile(imageFile)).resolves.toEqual({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      width: 640,
      height: 320,
      sourceName: 'poster.png',
    });
  });

  it('rejects when the file cannot be read', async () => {
    const imageFile = new File(['image'], 'broken-read.png', { type: 'image/png' });

    await expect(importImageFile(imageFile)).rejects.toThrow('“broken-read.png” could not be read.');
  });

  it('rejects when the image preview cannot be loaded', async () => {
    const imageFile = new File(['image'], 'broken-preview.png', { type: 'image/png' });

    await expect(importImageFile(imageFile)).rejects.toThrow('“broken-preview.png” is not an image the browser can open.');
  });

  describe('load deadline', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('rejects at the deadline an image that fires neither load nor error', async () => {
      const result = importImageFile(new File(['image'], 'never-loads.png', { type: 'image/png' }));
      let settled = false;
      result.then(() => (settled = true), () => (settled = true));

      await vi.advanceTimersByTimeAsync(IMPORT_IMAGE_LOAD_DEADLINE_MS - 1);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await expect(result).rejects.toThrow(
        `“never-loads.png” did not finish loading within ${IMPORT_IMAGE_LOAD_DEADLINE_MS / 1000} s.`,
      );
    });

    it('rejects at the deadline an SVG whose load check never finishes', async () => {
      const file = new File(['<svg/>'], 'never-loads.svg', { type: 'image/svg+xml' });
      Object.defineProperty(file, 'text', {
        configurable: true,
        value: () => Promise.resolve('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'),
      });
      const neverFires = { onload: null, onerror: null, naturalWidth: 0, naturalHeight: 0, src: '' };
      vi.stubGlobal('Image', function NeverFiringImage() {
        return neverFires;
      });

      const result = importImageFile(file);
      const assertion = expect(result).rejects.toThrow('“never-loads.svg” did not finish loading within');
      await vi.advanceTimersByTimeAsync(IMPORT_IMAGE_LOAD_DEADLINE_MS);
      await assertion;
    });

    it('accepts a slow image that loads before the deadline, and clears the deadline', async () => {
      const result = importImageFile(new File(['image'], 'slow-load.png', { type: 'image/png' }));

      await vi.advanceTimersByTimeAsync(IMPORT_IMAGE_LOAD_DEADLINE_MS - 1);
      await expect(result).resolves.toMatchObject({ width: 640, height: 320, sourceName: 'slow-load.png' });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('reports the load error of an image that fails before the deadline, and clears the deadline', async () => {
      const result = importImageFile(new File(['image'], 'slow-error.png', { type: 'image/png' }));
      const assertion = expect(result).rejects.toThrow('“slow-error.png” is not an image the browser can open.');

      await vi.advanceTimersByTimeAsync(IMPORT_IMAGE_LOAD_DEADLINE_MS - 1);
      await assertion;
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  // SVG imports parse the file's text, read with File.text() rather than the
  // mocked FileReader (the Image load-check keeps using MockImage). jsdom has
  // no Blob.text(), so each file is given one.
  describe('SVG imports', () => {
    function svgFile(text: string, name: string, type = 'image/svg+xml') {
      const file = new File([text], name, { type });
      Object.defineProperty(file, 'text', { configurable: true, value: () => Promise.resolve(text) });
      return file;
    }

    it('rejects an SVG file that cannot be read', async () => {
      const unreadable = new File(['<svg/>'], 'unreadable.svg', { type: 'image/svg+xml' });
      Object.defineProperty(unreadable, 'text', {
        configurable: true,
        value: () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')),
      });

      await expect(importImageFile(unreadable)).rejects.toThrow('“unreadable.svg” could not be read.');
    });

    it('imports SVG files with dimensions parsed from the markup, not the browser-reported natural size', async () => {
      const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect fill="#111827"/></svg>';
      const asset = await importImageFile(svgFile(svgText, 'logo.svg'));

      // MockImage reports 640×320; SVG sizing must come from the parsed viewBox.
      expect(asset).toMatchObject({
        mimeType: 'image/svg+xml',
        width: 160,
        height: 90,
        sourceName: 'logo.svg',
      });
      expect(asset.src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    });

    it('routes typeless .svg files through the SVG importer', async () => {
      const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"/>';
      await expect(importImageFile(svgFile(svgText, 'typeless.svg', ''))).resolves.toMatchObject({
        mimeType: 'image/svg+xml',
        width: 48,
        height: 24,
      });
    });

    it('rejects SVG files that are not renderable SVG documents', async () => {
      await expect(importImageFile(svgFile('<svg', 'broken.svg'))).rejects.toThrow('The file is not well-formed SVG.');
    });
  });
});

describe('SVG markup on the clipboard', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>';

  it.each([
    ['plain text', { 'text/plain': svg }],
    ['image/svg+xml text', { 'image/svg+xml': svg }],
    ['text led by blank lines', { 'text/plain': `\n  ${svg}` }],
    ['text with a byte order mark', { 'text/plain': `${String.fromCharCode(0xfeff)}${svg}` }],
    [
      'a full document with a declaration, comment and doctype',
      {
        'text/plain': [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<!-- Generator: a design tool -->',
          '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [',
          '  <!ENTITY ns_svg "http://www.w3.org/2000/svg">',
          ']>',
          svg,
        ].join('\n'),
      },
    ],
  ])('is an .svg file to import when it comes as %s', async (_label, initialData) => {
    const file = getSvgMarkupFileFromClipboardData(makeClipboardData({ initialData }));

    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe(PASTED_SVG_FILE_NAME);
    expect(file?.type).toBe('image/svg+xml');
    expect((await file?.text())?.trimStart().endsWith(svg)).toBe(true);
  });

  it.each([
    ['prose', 'An svg is a vector image.'],
    ['prose that mentions the tag', 'Paste <svg> here'],
    ['HTML holding an SVG', `<div>${svg}</div>`],
    ['an element that only starts like svg', '<svgx/>'],
    ['nothing', ''],
    // A run of comments took time exponential in its length to reject; this ran for hours.
    ['a run of comments and then prose', '<!--a-->'.repeat(40) + 'hello'],
  ])('is null for %s', (_label, text) => {
    expect(getSvgMarkupFileFromClipboardData(makeClipboardData({ initialData: { 'text/plain': text } }))).toBeNull();
  });

  it('is null without clipboard data', () => {
    expect(getSvgMarkupFileFromClipboardData(null)).toBeNull();
  });
});
