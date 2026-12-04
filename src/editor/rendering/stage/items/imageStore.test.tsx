import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IMAGE_IDLE_MS, IMAGE_LOAD_DEADLINE_MS, imageTextureOf, useLoadedImage } from './imageStore';
import { isImageBroken, retryImages } from '../../../state/imageLoadStatus';
import { imagesSettled } from './pendingImages';

// Real <img> elements, which jsdom never loads: each test fires load or error itself.
let created: HTMLImageElement[] = [];
let serial = 0;
/** A source no other test has used: the store is module state. */
const fresh = (kind: 'png' | 'svg' = 'png') =>
  kind === 'svg' ? `data:image/svg+xml,<svg id="t${++serial}"/>` : `/image-${++serial}.png`;

const fire = (element: HTMLImageElement, type: 'load' | 'error') =>
  act(() => {
    element.dispatchEvent(new Event(type));
  });

/** Whether `promise` has settled by the time the microtasks run out. */
async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  const mark = () => {
    settled = true;
  };
  promise.then(mark, mark);
  await act(async () => {
    await Promise.resolve();
  });
  return settled;
}

beforeEach(() => {
  created = [];
  vi.useFakeTimers();
  vi.stubGlobal(
    'Image',
    function RecordingImage() {
      const element = document.createElement('img');
      created.push(element);
      return element;
    } as unknown as typeof Image,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useLoadedImage', () => {
  it('reports loading, then ready with the element', () => {
    const src = fresh();
    const { result } = renderHook(() => useLoadedImage(src));
    expect(result.current).toEqual({ status: 'loading' });
    fire(created[0], 'load');
    expect(result.current).toEqual({ status: 'ready', element: created[0] });
  });

  it('decodes an image once for every user, who share one texture', () => {
    const src = fresh();
    const first = renderHook(() => useLoadedImage(src));
    const second = renderHook(() => useLoadedImage(src));
    fire(created[0], 'load');
    expect(created).toHaveLength(1);
    expect(second.result.current).toBe(first.result.current);
    const texture = imageTextureOf(src);
    expect(texture).not.toBeNull();
    expect(imageTextureOf(src)).toBe(texture);
  });

  it('reports an error for a failed load, and warns once however many show it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const first = renderHook(() => useLoadedImage(src));
    renderHook(() => useLoadedImage(src));
    fire(created[0], 'error');
    expect(first.result.current).toEqual({ status: 'error' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('could not be loaded');
    expect(imageTextureOf(src)).toBeNull();
  });

  it('reports an error for an image that fires nothing within the deadline, and ready if it loads later', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const { result } = renderHook(() => useLoadedImage(src));
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS - 1);
    });
    expect(result.current.status).toBe('loading');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.status).toBe('error');
    expect(String(warn.mock.calls[0][0])).toContain(`did not load within ${IMAGE_LOAD_DEADLINE_MS / 1000} s`);

    fire(created[0], 'load');
    expect(result.current.status).toBe('ready');
  });

  it('records a broken image for the exports, until it loads late or is dropped', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const { unmount } = renderHook(() => useLoadedImage(src));
    expect(isImageBroken(src)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS);
    });
    expect(isImageBroken(src)).toBe(true);
    fire(created[0], 'load');
    expect(isImageBroken(src)).toBe(false);

    const failed = fresh();
    renderHook(() => useLoadedImage(failed)).unmount();
    fire(created[1], 'error');
    expect(isImageBroken(failed)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS);
    });
    expect(isImageBroken(failed)).toBe(false);
    unmount();
  });

  it('counts an empty source as broken, and loads nothing', () => {
    const { result } = renderHook(() => useLoadedImage(''));
    expect(result.current).toEqual({ status: 'error' });
    expect(created).toHaveLength(0);
  });
});

describe('dropping images nothing shows', () => {
  it('drops an entry, its texture and its SVG element after the idle period with no user', () => {
    const src = fresh('svg');
    const { unmount } = renderHook(() => useLoadedImage(src));
    const [element] = created;
    expect(element.isConnected).toBe(true);
    fire(element, 'load');
    // An SVG has no texture of the store's: it is drawn from a raster of its own.
    const raster = fresh();
    const rasterUser = renderHook(() => useLoadedImage(raster));
    fire(created[1], 'load');
    const texture = imageTextureOf(raster);

    unmount();
    rasterUser.unmount();
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS - 1);
    });
    expect(element.isConnected).toBe(true);
    expect(texture?.destroyed).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(element.isConnected).toBe(false);
    expect(texture?.destroyed).toBe(true);
    expect(imageTextureOf(raster)).toBeNull();

    // Shown again, it loads anew.
    const again = renderHook(() => useLoadedImage(raster));
    expect(again.result.current.status).toBe('loading');
    expect(created).toHaveLength(3);
  });

  it('keeps an image a user comes back to within the idle period', () => {
    const src = fresh();
    const { unmount } = renderHook(() => useLoadedImage(src));
    fire(created[0], 'load');
    unmount();
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS - 1);
    });
    const back = renderHook(() => useLoadedImage(src));
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS);
    });
    expect(back.result.current.status).toBe('ready');
    expect(created).toHaveLength(1);
  });

  it('leaves no SVG element in the light host when its user goes before it loads (bug B)', () => {
    const src = fresh('svg');
    const { unmount } = renderHook(() => useLoadedImage(src));
    const [element] = created;
    unmount();
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS);
    });
    expect(element.isConnected).toBe(false);
    expect(element.onload).toBeNull();
  });

  it('takes a failed SVG out of the light host at once', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh('svg');
    renderHook(() => useLoadedImage(src));
    fire(created[0], 'error');
    expect(created[0].isConnected).toBe(false);
  });

  it('keeps one entry under strict mode, which subscribes twice', () => {
    const src = fresh();
    const { result } = renderHook(() => useLoadedImage(src), { wrapper: StrictMode });
    fire(created[0], 'load');
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS);
    });
    expect(result.current.status).toBe('ready');
    expect(created).toHaveLength(1);
  });
});

describe('the pending-image set an export waits on', () => {
  it('holds an image that is shown from the start of its load until it loads', async () => {
    const src = fresh();
    renderHook(() => useLoadedImage(src));
    const settled = imagesSettled();
    expect(await hasSettled(settled)).toBe(false);
    fire(created[0], 'load');
    await expect(settled).resolves.toBe(true);
  });

  it('lets it go when the load fails, or fires nothing within the deadline', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderHook(() => useLoadedImage(fresh()));
    const failed = imagesSettled();
    fire(created[0], 'error');
    await expect(failed).resolves.toBe(true);

    renderHook(() => useLoadedImage(fresh()));
    const hung = imagesSettled();
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS);
    });
    await expect(hung).resolves.toBe(true);
  });

  it('lets it go when nothing shows it any more, before either event', async () => {
    const { unmount } = renderHook(() => useLoadedImage(fresh()));
    const settled = imagesSettled();
    unmount();
    await expect(settled).resolves.toBe(true);
    await expect(imagesSettled()).resolves.toBe(false);
  });

  it('holds nothing for an image already loaded', async () => {
    const src = fresh();
    renderHook(() => useLoadedImage(src));
    fire(created[0], 'load');
    renderHook(() => useLoadedImage(src));
    await expect(imagesSettled()).resolves.toBe(false);
  });
});

describe('retryImages', () => {
  it('loads a failed image anew, and the image shows if it loads this time', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const { result } = renderHook(() => useLoadedImage(src));
    fire(created[0], 'error');
    const retried = retryImages([src]);
    expect(created).toHaveLength(2);
    expect(await hasSettled(retried)).toBe(false);
    // The marker stays while it is tried.
    expect(result.current).toEqual({ status: 'error' });
    fire(created[1], 'load');
    expect(await hasSettled(retried)).toBe(true);
    expect(result.current).toEqual({ status: 'ready', element: created[1] });
    expect(isImageBroken(src)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('settles when the image fails again, still broken, without warning again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const { result } = renderHook(() => useLoadedImage(src));
    fire(created[0], 'error');
    const before = result.current;
    const retried = retryImages([src]);
    fire(created[1], 'error');
    expect(await hasSettled(retried)).toBe(true);
    expect(result.current).toBe(before);
    expect(isImageBroken(src)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gives an image that fired nothing in time the deadline again, waiting for its first load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const slow = fresh();
    const late = fresh();
    renderHook(() => useLoadedImage(slow));
    renderHook(() => useLoadedImage(late));
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS);
    });
    const slowRetry = retryImages([slow]);
    const lateRetry = retryImages([late]);
    expect(created).toHaveLength(2);
    fire(created[0], 'load');
    expect(await hasSettled(slowRetry)).toBe(true);
    expect(isImageBroken(slow)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS - 1);
    });
    expect(await hasSettled(lateRetry)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(await hasSettled(lateRetry)).toBe(true);
    expect(isImageBroken(late)).toBe(true);
  });

  it('loads an image no item shows once, to know whether it is broken, and drops it later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const src = fresh();
    const retried = retryImages([src, src]);
    expect(created).toHaveLength(1);
    fire(created[0], 'error');
    expect(await hasSettled(retried)).toBe(true);
    expect(isImageBroken(src)).toBe(true);
    // Nothing draws it: the console says it was only checked.
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `An image of a hidden layer, loaded only to check it before an export, could not be loaded (the browser fired an error). Its source is a URL of ${src.length} characters: ${src}`,
    );
    // Shown later, it is drawn as a broken image, and says so.
    renderHook(() => useLoadedImage(src)).unmount();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1][0])).toContain('so it is drawn as a broken image');
    act(() => {
      vi.advanceTimersByTime(IMAGE_IDLE_MS);
    });
    expect(isImageBroken(src)).toBe(false);
  });

  it('settles at once for a ready image and an empty source', async () => {
    const src = fresh();
    renderHook(() => useLoadedImage(src));
    fire(created[0], 'load');
    expect(await hasSettled(retryImages([src, '']))).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('says on the console why an image is broken, and what its source is', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dataUrl = `data:image/png;base64,${'AAAA'.repeat(++serial)}AA==`;
    renderHook(() => useLoadedImage(dataUrl));
    fire(created[0], 'error');
    expect(String(warn.mock.calls[0][0])).toBe(
      `An image could not be loaded (the browser fired an error), so it is drawn as a broken image. ` +
        `Its source is a data URL (image/png;base64) of ${3 * serial + 1} bytes: ${dataUrl.slice(0, 64)}...`,
    );
    const url = fresh();
    renderHook(() => useLoadedImage(url));
    act(() => {
      vi.advanceTimersByTime(IMAGE_LOAD_DEADLINE_MS);
    });
    expect(String(warn.mock.calls[1][0])).toBe(
      `An image did not load within 10 s (the browser fired neither load nor error), so it is drawn as a broken image. ` +
        `Its source is a URL of ${url.length} characters: ${url}`,
    );
  });
});