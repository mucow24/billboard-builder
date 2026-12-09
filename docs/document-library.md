# Document library

The editor edits one document at a time; the library holds the others.

- **Working copy and saved version.** The document in the editor is the *working copy*. It is autosaved shortly after every change and survives a reload, unsaved changes included. A *saved version* is what the library holds for a document; it is written only by Canvas > Save, by answering "Save" on leaving a document, by Canvas > Make a copy, and by Duplicate in the library; the last two write the saved version of a new document. A working copy that differs from its saved version has unsaved changes (`hasUnsavedChanges` in `src/editor/document/documentComparison.ts`), with one exception: font references the editor corrected (one added that was missing, or one dropped to a bundled weight no text is drawn in) do not count. The saved version is corrected against the same fonts (`reconcileFontReferences`) before the two are compared, and font lists are compared as sets, so such a document asks nothing on leaving it, and Save and Revert stay unavailable; the correction is written with the next real save.
- **`documentLibrarySession`** (`src/editor/actions/documentLibrarySession.ts`) is a second Zustand store, next to the editor store. It holds what ties the two together:
  - `currentId`: the id of the document in the editor. The library has an entry for it only once it was saved.
  - `savedDocument`: the saved version of that document, or `null` if it was never saved. A never-saved document has unsaved changes as soon as it is not blank.
  - `entries`, `entriesKnown`, `previews`: what the library lists, whether that list is complete, and the preview images read so far.
  - `busy`, `leaveRequest`: a library operation is under way, and the question it waits on before a document with unsaved changes is replaced.
  - `switching`: another document is being put in the editor. The editor store holds it before `currentId` names it, so the entry that follows the open document's name (`startDocumentLibrary`) is left alone meanwhile.
  - `storageKeepAsked`: the browser has been asked this session to keep the site's storage (see below).
- **Keeping the storage.** After the first library save that worked, the browser is asked once a session to keep the site's storage rather than clear it under storage pressure (`navigator.storage.persist()`, from `storeInLibrary`, so Save, Make a copy and Duplicate all count). Nothing of ours is shown: Chromium decides silently, Firefox asks the user. A browser without the request, or one that turns it down or throws, saves as before.
- **Make a copy.** Canvas > Make a copy saves the working copy, unsaved changes included, as a new library document and switches `currentId` to it. The original is left like any other document: its unsaved changes are asked about first.
- **`documentLibrary`** (`src/editor/actions/documentLibrary.ts`) is the only writer of the library and of that store after startup: plain functions, one per operation. The editor store knows nothing about the library.

## Storage layout

Everything lives in the `canvas` object store of the `billboard-builder` IndexedDB database:

| Key | Value |
| --- | --- |
| `current` | The working copy, serialized. |
| `current-library-id` | `currentId` for that working copy. |
| `library-entry:<id>` | Name, dates and fonts of a library document. Small, read at startup. |
| `library-document:<id>` | The saved version, serialized. Read when the document is opened or exported. |
| `library-preview:<id>` | The preview image. Read when the library dialog opens. |
| `favorite:<id>` | One favorite object: its nodes, fonts, name and colour (`src/editor/persistence/favoriteLibraryService.ts`). |
| `favorite-order` | The ids of the favorites, in their order. A favorite it does not list comes last, oldest first. One that cannot be read is set aside, and the favorites are listed oldest first until a save, delete or reorder stores an order; a rename or recolour does not. |
| `favorite-font:<name>` | One font starred in the font menu, by the name of its row, with the imported files it keeps (`src/editor/persistence/favoriteFontsService.ts`). |
| `unreadable:<id>` | Something stored that could not be read, set aside (`src/editor/persistence/setAsideStore.ts`): the value exactly as stored, where it was (the working copy, with its `current-library-id`; a `favorite:`, `favorite-font:` or `favorite-order` record; an imported font file of the `uploaded-fonts` store; an older build's favorites, legacy templates or favorite fonts in localStorage), when and why. Start blank on the error screen sets a readable working copy aside the same way (`crashed-working-copy`). Kept until the user discards it. |

A favorite, or a favorite font, is a record of its own: a change writes only the records it changes, and a record that cannot be read is never written over: the read that finds it sets it aside. Older builds kept them in localStorage (`billboard-builder:favorites:v1`, `billboard-builder:templates:v1`, `billboard-builder:favorite-fonts:v1`). At startup each of those keys is copied in, record by record and never over a record already stored, and removed only once the copy has committed. A payload that cannot all be read has what can be read copied, and is then set aside whole. A templates payload beside a favorites one is set aside without being copied: older builds read the templates key only while the favorites key was empty, so one beside it is left over from a copy they had made.

The uploaded font files are in the `uploaded-fonts` store of the same database, keyed `uploaded:<file name>`. Small UI preferences (font menu sections, favorites view, library sort) stay in localStorage.

The library shares the store with the working copy on purpose. A store of its own would need a new database version, and a build that still opens the old version cannot open the database at all.

The database is at version 3. Every upgrade only creates the stores that are missing and never deletes or rewrites a record; version 3 exists to repair version-2 databases that lacked `uploaded-fonts`. Each connection closes when a newer version asks for the database. Builds from before version 3 do not, so while a tab of one is open the upgrade waits: the app then shows a notice asking to close its other tabs, and goes on by itself once they are closed (`onUpgradeBlockedChange`).

Every read and write goes through `runTransaction` (`src/editor/persistence/indexedDbEditorDatabase.ts`): one transaction on one store (on several with `runTransactionOnStores`, as when an imported font file is set aside), resolved only once it has committed, with the database closed whether it commits, fails or aborts. Unit tests run it on `fake-indexeddb` with real timers: every test file gets one (`src/test/setup.ts`), and `freshIndexedDbPerTest` gives each test an empty one (`src/test/fakeIndexedDb.ts`).

There is no fallback for a browser without IndexedDB: every read and write rejects. Startup then starts blank with autosave off and says why, and the library cannot be used.

## Invariants

- `current` and `current-library-id` are written, and set aside, in one transaction. A working copy is never stored beside another document's id.
- Unsaved changes are never dropped, and never saved over the saved version, without the user saying so. Before another document replaces one that has them, the user is asked: Save, Discard or Cancel. A failed save calls the switch off. At startup too: a working copy that cannot be read is set aside, not dropped.
- Nothing stored is deleted because it cannot be read. The working copy, and a `favorite:`, `favorite-font:` or `favorite-order` record, are set aside instead, in the transaction that reads them: the `unreadable:<id>` record is written and the original deleted together, or neither is (`moveRecordAside` for the favorites). So is an imported font file that cannot be read, or that holds another font than its key names, whenever it is loaded or the prune finds it (`setAsideIfUnreadable` in `src/editor/persistence/uploadedFontPersistenceService.ts`): the prune never deletes one. An older build's favorites, legacy templates and favorite fonts in localStorage are set aside too: the `unreadable:<id>` record is stored before the value is removed from where it was, and until then nothing is saved over it. A banner (`SetAsideBanner`) lists what is set aside at every start, with Download and Discard; only Discard deletes it.
- Nothing is autosaved in a session that could not read the saved canvas (`selectAutosaveEnabled` in `src/editor/actions/appStatus.ts`): when storage failed to read it, for the whole session, since it may still be stored; when it was set aside, while that record is kept. A working copy set aside in an earlier session does not stop autosave.
- The top bar says, beside the canvas name, whether the canvas is stored in this browser (`AutosaveStatus`; "stored", never "saved", which means the library): an icon while it is, its words in the tooltip and as its name; "Not stored" in red when it is not. A write that fails shows a red banner with Save to JSON until a later write succeeds (`autosaveWorkingCopy` in `src/editor/actions/autosave.ts`).
- No promise is dropped: lint requires each to be awaited, returned or caught (`no-floating-promises` with `ignoreVoid: false`). A failure nothing else handles is caught with `reportFailure` (`src/editor/actions/appStatus.ts`), which puts it on the app's error surface.
- Library operations are exclusive. While one runs (`busy`), the others do nothing and the editor takes no input other than the answer to that question.
- The entry's name is authoritative. Renaming is immediate, is written straight to the entry, and is not an unsaved change; the name inside a stored document is ignored. A rename is written only while the document is stored, so one that comes after a delete leaves no entry behind.
- One tab at a time works on the working copy and the library. Startup reads nothing until the tab holds the Web Lock `billboard-builder-editor`, which it keeps for the life of the page (`holdEditorTabLock` in `src/app/editorTabLock.ts`, asked for once, so StrictMode's second mount does not wait for the first). A second tab shows a notice in place of the editor, after a short delay so a reload does not flash it, and starts by itself when the first tab closes.
- Stored uploaded fonts are pruned only when the library is fully known (`entriesKnown`). An entry that cannot be read is left out of the list, but its document may be the only user of a font. For the same reason nothing is pruned in a session that could not read the saved canvas, the favorites or the favorite fonts, nor while anything is set aside (`selectAllStorageRead`).
- Startup reads the library, and lists what is set aside, before the editor is shown (`runEditorStartup`), because the editor autosaves and prunes fonts from its first render.
- An editor that throws while rendering is replaced by an error screen (`EditorErrorBoundary` in `src/app`) with Reload, Download working copy and Start blank. Start blank sets the working copy aside, never deletes it, and reloads; the editor, and with it autosave, is unmounted by then, so nothing writes the canvas back. Errors thrown outside rendering, such as from the canvas's drawing loop, which stops after one, and unhandled rejections are shown by `listenForUncaughtErrors`.
