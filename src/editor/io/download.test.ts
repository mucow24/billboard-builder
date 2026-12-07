import { afterEach, describe, expect, it, vi } from 'vitest';

import { DOWNLOAD_URL_LIFETIME_MS, downloadBlob, downloadUrl } from './download';

function stubAnchor() {
  const originalCreateElement = document.createElement.bind(document);
  const anchor = originalCreateElement('a');
  const click = vi.spyOn(anchor, 'click').mockImplementation(() => {});
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
    tag === 'a' ? anchor : originalCreateElement(tag),
  );
  return { anchor, click };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('downloadUrl', () => {
  it('clicks a download link to the address, named as asked', () => {
    const { anchor, click } = stubAnchor();

    downloadUrl('data:image/png;base64,abc', 'banner.png');

    expect(anchor.href).toBe('data:image/png;base64,abc');
    expect(anchor.download).toBe('banner.png');
    expect(click).toHaveBeenCalledOnce();
  });
});

describe('downloadBlob', () => {
  it('downloads the blob through an object URL, and gives the URL back once the download has had time to start (B90)', () => {
    vi.useFakeTimers();
    const { anchor, click } = stubAnchor();
    const createObjectURL = vi.fn(() => 'blob:stub');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const blob = new Blob(['<svg/>'], { type: 'image/svg+xml' });

    downloadBlob(blob, 'banner.svg');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(anchor.href).toContain('blob:stub');
    expect(anchor.download).toBe('banner.svg');
    expect(click).toHaveBeenCalledOnce();
    // Still live after the click, so the browser can read it.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOWNLOAD_URL_LIFETIME_MS - 1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stub');
  });

  it('gives the URL back at once when the download fails', () => {
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') throw new Error('no anchors');
      return originalCreateElement(tag);
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:stub', revokeObjectURL });

    expect(() => downloadBlob(new Blob(['x']), 'x.txt')).toThrow('no anchors');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stub');
  });
});
