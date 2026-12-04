/**
 * A stand-in for `navigator.locks` (the Web Locks API), which jsdom lacks.
 * Exclusive locks only: requests for a name are granted one at a time, in the
 * order they were made, and each is held until its callback's promise settles.
 * `test/setup.ts` installs one per test file; a test that plays two tabs makes
 * its own and passes it where a `LockManager` is taken.
 */
export class FakeLockManager {
  private readonly queues = new Map<string, Array<() => void>>();
  /** The name of every request made, in order. */
  readonly requested: string[] = [];

  request<T>(name: string, ...rest: unknown[]): Promise<T> {
    const callback = rest.at(-1) as (lock: { name: string; mode: 'exclusive' }) => T | Promise<T>;
    this.requested.push(name);
    const queue = this.queues.get(name) ?? [];
    this.queues.set(name, queue);
    return new Promise<T>((resolve, reject) => {
      const grant = () => {
        Promise.resolve()
          .then(() => callback({ name, mode: 'exclusive' }))
          .then(resolve, reject)
          .finally(() => {
            queue.shift();
            queue[0]?.();
          });
      };
      queue.push(grant);
      if (queue.length === 1) {
        grant();
      }
    });
  }

  /** This manager, typed as the browser's. */
  asLockManager(): LockManager {
    return this as unknown as LockManager;
  }
}
