import { describe, expect, it } from 'vitest';

import { beginImageLoad, imagesSettled } from './pendingImages';

/**
 * Whether `promise` has resolved once the microtasks queued so far have run.
 * A rejection is not one: the test awaits the promise itself, and sees it there.
 */
async function hasResolved(promise: Promise<unknown>): Promise<boolean> {
  let resolved = false;
  promise.then(
    () => {
      resolved = true;
    },
    () => {},
  );
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  return resolved;
}

describe('pendingImages', () => {
  it('reports that it waited for nothing when no image is loading', async () => {
    await expect(imagesSettled()).resolves.toBe(false);
  });

  it('waits for every image loading, then reports that it waited', async () => {
    const settleFirst = beginImageLoad();
    const settleSecond = beginImageLoad();
    const settled = imagesSettled();

    expect(await hasResolved(settled)).toBe(false);
    settleFirst();
    expect(await hasResolved(settled)).toBe(false);
    settleSecond();
    await expect(settled).resolves.toBe(true);
  });

  it('also waits for an image that starts loading while it waits', async () => {
    const settleFirst = beginImageLoad();
    const settled = imagesSettled();

    const settleLater = beginImageLoad();
    settleFirst();
    expect(await hasResolved(settled)).toBe(false);
    settleLater();
    await expect(settled).resolves.toBe(true);
  });

  it('settles a load once however often it is told', async () => {
    const settle = beginImageLoad();
    settle();
    settle();
    await expect(imagesSettled()).resolves.toBe(false);
  });
});
