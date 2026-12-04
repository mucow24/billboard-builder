/** One recorded call or property set: its name, then its arguments or the value set. */
export type RecordedCall = [name: string, ...args: unknown[]];

export interface Recorder<T> {
  /** Stands in for the target: use it where the code under test wants a `T`. */
  target: T;
  /** Every method called on `target` and every property set on it, in order. */
  calls: RecordedCall[];
}

/**
 * Records what is done to an object: a 2D canvas context, a Pixi `Graphics`, or
 * anything else that is driven by method calls and property sets.
 *
 * Each method call is recorded as `[name, ...args]` and each property set as
 * `[name, value]`; property reads are not recorded. Both go on to `base`, so
 * what a method returns (`getTransform`, `createRadialGradient`, a value set
 * earlier) is what `base` returns. A method that returns `base` itself, as
 * Pixi's chained `Graphics` methods do, returns the recorder instead, so the
 * rest of the chain is recorded too. A method `base` lacks records its call
 * and returns the recorder, which serves chains on an empty `base`.
 *
 * For a 2D context, record over the test setup's fake one:
 * `createRecorder(createFakeContext2D())`.
 */
export function createRecorder<T extends object>(base: T = {} as T): Recorder<T> {
  const calls: RecordedCall[] = [];
  const methods = new Map<PropertyKey, (...args: unknown[]) => unknown>();

  const proxy: T = new Proxy(base, {
    get(object, key) {
      const value = Reflect.get(object, key, object) as unknown;
      // `then` is never recorded: a thenable recorder would never settle when awaited.
      if (typeof key === 'symbol' || key === 'then') return value;
      if (value !== undefined && typeof value !== 'function') return value;
      let method = methods.get(key);
      if (!method) {
        method = (...args: unknown[]) => {
          calls.push([key, ...args]);
          const own = Reflect.get(object, key, object) as unknown;
          if (typeof own !== 'function') return proxy;
          const result = (own as (...a: unknown[]) => unknown).apply(object, args);
          return result === object ? proxy : result;
        };
        methods.set(key, method);
      }
      return method;
    },
    set(object, key, value) {
      if (typeof key !== 'symbol') calls.push([key, value]);
      return Reflect.set(object, key, value, object);
    },
  });

  return { target: proxy, calls };
}

/** The recorded calls named `name`, each as its arguments. */
export function callsNamed(calls: readonly RecordedCall[], name: string): unknown[][] {
  return calls.filter(([called]) => called === name).map(([, ...args]) => args);
}
