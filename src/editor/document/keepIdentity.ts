/**
 * Item identity: a node that an edit did not change stays the same object, so
 * whatever is keyed on it (the renderables, the memoised item views, a text's
 * raster, a generator's canvas) can skip it. The normalizer and the scene-graph
 * operations build new objects as they go; these say when the new one holds
 * what the old one did, so the old one can be returned instead.
 */

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/**
 * Whether `input` holds exactly what `output` holds: equal primitives
 * (`Object.is`), and arrays and objects with the same keys, in the same order,
 * holding the same values. The order counts so that `input` written out is
 * the same text as `output` would be; a key holding `undefined` counts as a
 * key. Shared objects are not walked, so comparing a node with one built from
 * it costs only the parts that were rebuilt.
 *
 * Not `valuesEqual` (`documentComparison.ts`), by which the reducer decides
 * whether an edit records an undo step: that one ignores key order, takes a key
 * holding `undefined` as missing and 0 as -0. So an edit that only reorders
 * keys makes a new object here but no undo step there. Merging the two would
 * change one or the other.
 */
export function isSameValue<T>(input: unknown, output: T): input is T {
  return sameValue(input, output);
}

function sameValue(input: unknown, output: unknown): boolean {
  if (Object.is(input, output)) return true;
  if (!isObject(input) || !isObject(output) || Array.isArray(input) !== Array.isArray(output)) return false;
  const inputKeys = Object.keys(input);
  const outputKeys = Object.keys(output);
  return (
    inputKeys.length === outputKeys.length &&
    inputKeys.every(
      (key, index) => key === outputKeys[index] && sameValue(Reflect.get(input, key), Reflect.get(output, key)),
    )
  );
}

/** `input` itself when it holds what `output` does (see `isSameValue`), otherwise `output`. */
export function keepIfSame<T>(input: unknown, output: T): T {
  return isSameValue(input, output) ? input : output;
}

/** Whether `target` already holds each of `changes`' values, so applying them changes nothing. */
export function holdsValues(target: object, changes: object): boolean {
  return Object.entries(changes).every(
    ([key, value]) => Object.hasOwn(target, key) && sameValue(Reflect.get(target, key), value),
  );
}

/** `nodes` itself when `update` returns every node unchanged, otherwise the updated list. */
export function mapKeepingIdentity<T>(nodes: T[], update: (node: T) => T): T[] {
  const updated = nodes.map(update);
  return updated.every((node, index) => node === nodes[index]) ? nodes : updated;
}
