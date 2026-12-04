import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';

/**
 * Where a set-aside value was stored before it was found unreadable:
 * - `working-copy`: the autosaved canvas (`current`, with `current-library-id`);
 * - `favorites`: the favorites library in localStorage;
 * - `legacy-favorites`: the favorites library of older builds, which called them templates;
 * - `favorite-fonts`: the fonts starred in the font menu, in localStorage;
 * - `crashed-working-copy`: the working copy too, but readable: it was set
 *   aside from the error screen (Start blank), in case it is what broke the editor;
 * - `favorite-record`: one favorite, a `favorite:<id>` record in IndexedDB;
 * - `favorite-font-record`: one favorite font, a `favorite-font:<name>` record in IndexedDB;
 * - `favorite-order-record`: the order of the favorites, the `favorite-order` record in IndexedDB;
 * - `uploaded-font-record`: one imported font file, an `uploaded:<file name>` record in IndexedDB.
 */
export type SetAsideSource =
  | 'working-copy'
  | 'favorites'
  | 'legacy-favorites'
  | 'favorite-fonts'
  | 'crashed-working-copy'
  | 'favorite-record'
  | 'favorite-font-record'
  | 'favorite-order-record'
  | 'uploaded-font-record';

/**
 * A stored value that could not be read (or, for `crashed-working-copy`, that
 * the user moved out of the way), set aside instead of deleted. It is kept
 * until the user discards it.
 */
export interface SetAsideRecord {
  id: string;
  source: SetAsideSource;
  /** When it was set aside, as an ISO date. */
  at: string;
  /** Why it could not be read. */
  reason: string;
  /** For a working copy: the id of the library document it was a working copy of, if stored. */
  documentId: string | null;
  /** What the user knows it by, when its key says: the name of a favorite font, or of an imported font file. */
  name?: string;
  /** The value exactly as it was stored: usually a string. */
  raw: unknown;
}

/** A set-aside record without its value, which can be large: what the banner lists. */
export type SetAsideSummary = Omit<SetAsideRecord, 'raw'>;

/** What is about to be set aside. */
export type SetAsideInput = Omit<SetAsideRecord, 'id' | 'at'>;

// Records share the `canvas` object store with the working copy and the
// library, under their own prefix, for the reason given in documentLibraryStore.ts.
const SET_ASIDE_KEY_PREFIX = 'unreadable:';
const MAX_REASON_LENGTH = 500;

function setAsideKey(id: string): string {
  return `${SET_ASIDE_KEY_PREFIX}${id}`;
}

function summarize(record: SetAsideRecord): SetAsideSummary {
  return {
    id: record.id,
    source: record.source,
    at: record.at,
    reason: record.reason,
    documentId: record.documentId,
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
  };
}

/** Why `error` made a value unreadable, short enough to store. */
export function describeUnreadable(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > MAX_REASON_LENGTH ? `${message.slice(0, MAX_REASON_LENGTH)}...` : message;
}

/**
 * Queues the record for `input` in `store`, a transaction on the `canvas`
 * store: for a caller that removes the value in the same transaction.
 */
export function putSetAsideRecord(
  store: IDBObjectStore,
  input: SetAsideInput,
  now: Date = new Date(),
): SetAsideSummary {
  const at = now.toISOString();
  const record: SetAsideRecord = { ...input, id: `${at}:${crypto.randomUUID()}`, at };
  store.put(record, setAsideKey(record.id));
  return summarize(record);
}

/**
 * Queues, in `store`, a transaction on the `canvas` store, the move of the
 * record at `key`, which holds `raw` and could not be read (`error`), into a
 * set-aside record: the set-aside record is written and the one at `key`
 * deleted in that transaction, so both happen or neither does. `name` is what
 * the user knows it by, if its key says.
 */
export function moveRecordAside(
  store: IDBObjectStore,
  key: string,
  source: SetAsideSource,
  raw: unknown,
  error: unknown,
  name?: string,
): SetAsideSummary {
  const summary = putSetAsideRecord(store, {
    source,
    raw,
    documentId: null,
    ...(name === undefined ? {} : { name }),
    // The key first: a long reason is cut short.
    reason: describeUnreadable(`The record "${key}" could not be read: ${describeUnreadable(error)}`),
  });
  store.delete(key);
  return summary;
}

function isSetAsideRecord(value: unknown): value is SetAsideRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SetAsideRecord).id === 'string' &&
    typeof (value as SetAsideRecord).at === 'string'
  );
}

/** Every key that starts with the prefix: U+FFFF sorts after any character an id holds. */
function setAsideKeys(): IDBKeyRange {
  return IDBKeyRange.bound(SET_ASIDE_KEY_PREFIX, `${SET_ASIDE_KEY_PREFIX}${String.fromCharCode(0xffff)}`);
}

/** What is set aside, oldest first, without the values. Rejects when storage fails. */
export async function listSetAside(): Promise<SetAsideSummary[]> {
  const records = await runTransaction<unknown[]>(CANVAS_STORE_NAME, 'readonly', (store) =>
    store.getAll(setAsideKeys()),
  );
  return records
    .filter(isSetAsideRecord)
    .map(summarize)
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** The set-aside record `id`, value included; null if there is none. */
export async function readSetAside(id: string): Promise<SetAsideRecord | null> {
  const record = await runTransaction<unknown>(CANVAS_STORE_NAME, 'readonly', (store) =>
    store.get(setAsideKey(id)),
  );
  return isSetAsideRecord(record) ? record : null;
}

/** Deletes the set-aside record `id` for good: the user's decision, never the app's. */
export async function discardSetAside(id: string): Promise<void> {
  await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    store.delete(setAsideKey(id));
  });
}

/**
 * Values being set aside, by source: a second request for the same value
 * while the first is under way (StrictMode runs effects twice) waits for the
 * first instead of storing a second record. Once the first is done, the value
 * is gone from where it was, so nothing reads it to ask again.
 */
const settingAside = new Map<string, Promise<void>>();

/**
 * Sets aside a value read from somewhere other than IndexedDB, such as
 * localStorage: the record is written first, and only once it has committed is
 * the value removed from where it was, and only if it is still `input.raw`
 * there (`readCurrent`), so a value written since is never removed. Rejects,
 * leaving the value where it was, when the record cannot be written.
 */
export function moveAside(
  input: SetAsideInput,
  readCurrent: () => unknown,
  remove: () => void,
): Promise<void> {
  const requestKey = `${input.source}\u0000${String(input.raw)}`;
  const pending = settingAside.get(requestKey);
  if (pending) {
    return pending;
  }
  const moved = runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    putSetAsideRecord(store, input);
  }).then(() => {
    if (readCurrent() === input.raw) {
      remove();
    }
  });
  settingAside.set(requestKey, moved);
  const forget = () => {
    settingAside.delete(requestKey);
  };
  moved.then(forget, forget);
  return moved;
}
