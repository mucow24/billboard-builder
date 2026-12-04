# Architecture and code health review

Reviewed 2026-12-03 at commit `6c1d49c` (main, after PR 253).

## How this was done, and how far to trust it

- 14 reviewers each read one area: layering, data model, canvas interaction, Pixi stage and text, SVG export and fonts, app shell and persistence, UI, docs, tooling, three unit-test areas and two halves of the e2e specs.
- They reported 206 findings. Several areas found the same thing, so about 160 are distinct.
- A second agent tried to refute every claimed bug, misleading test, invariant violation and high-severity finding: 82 in all. 59 were confirmed, 23 were confirmed in substance with corrections, none was refuted. The corrections are printed under each finding in the appendix and take precedence over the finding's own text.
- The other 124 findings (mostly duplication, dead code, structure and test gaps) were not second-checked. Each cites the lines it rests on.
- I checked nine of the main claims against the code myself: the inert `import/no-cycle` settings, the empty `.claude/settings.json`, the silent `store.clear()` on a document that fails to parse, the uncaught autosave, the scanlines normalizer, the `sceneGraph`/`documentDefaults` cycle, the CI workflow, the Shape Types toggle and the crop overlay's double-press. All were as reported.
- Nothing was run: no lint, unit tests, build or e2e. The one exception is a strict `tsc --noEmit` over `e2e/`, which a reviewer ran and which reported 60 errors. Every bug below was found by reading and tracing, not by reproducing it in the app.
- Corrected after the owner read it: the review treated "CI runs no e2e" as an oversight and proposed adding it. E2E cannot run on GitHub CI, because free-tier runners have no usable GPU; the pre-push gate is the deliberate substitute. The real finding is that the repository says so nowhere. The affected passages are marked.
- Not covered in depth: generator draw bodies, the custom Pixi filters, `rasteriseVectorOutline` internals, roughly half of the e2e spec bodies (read by title and assertion only), and most CSS beyond scripted checks.

Finding ids are `AREA/ID`, for example `MOD/BUG-2`. Areas: LAY layering, MOD data model, INT interaction, STG stage and text, IO export and fonts, APP app and persistence, UI, DOC, TOOL, TR/TD/TA unit tests (rendering, domain, app and UI), EA/EB e2e.

## Scorecard

| Area | Grade | One line |
| --- | --- | --- |
| Layering and disk layout | C+ | Sound spine (`document` → `core` → `state`); tangled periphery; the lint rules meant to guard it do not work |
| Data model, reducer, store | B- | Good shape, pure reducer; every field declared four times; whole document normalized twice per edit |
| Canvas interaction | C+ | Pure maths is good and well tested; the 1,481-line hook around it is an accretion of refs and flags |
| Pixi stage and text | C+ | Pure text modules B+; `PixiItemLayer.tsx` is a 1,712-line sink; test plumbing D |
| SVG export and fonts | B- | Careful and measured, but a second text renderer, in an import cycle with the first |
| App shell and persistence | B | Library flows are well built; the working copy and autosave fail silently |
| UI | B- | Careful, but heavier than needed; five hand-rolled popovers; a 1,096-line font picker |
| Docs | C+ | Invariant bullets accurate; README and layer rules stale; the interaction matrix overclaims |
| Tooling and CI | C+ | Tidy scripts; several guards are placebo; CI and the local gate differ |
| Unit tests: rendering | B | Pure layer dense and honest; Pixi layer untested; a few assertions under strong titles |
| Unit tests: domain | B+ | Behaviour-level, real fonts; IndexedDB and seven generators untested |
| Unit tests: app and UI | B | Library and startup strong; "integration" file mocks more than the unit file |
| E2E, first half | B- | Broad; three ways to drive the canvas, and some titles name paths the harness bypasses |
| E2E, second half | B | Tight pixel specs; older specs loose; hook overlay takes real presses |

Overall: B-. The core is better than the grade suggests. The periphery and the guard rails pull it down.

## Architectural quality

### Is the structure lean and simple? How dumb can it get?

The spine is lean. The rest has accreted. The largest avoidable complexity, in order:

1. **Text is rendered by two engines that import each other.** `io/svg` imports 14 `rendering` modules; `rendering/stage/vectorTextOutline.ts` imports `io/svg` back, runs the SVG string serializer with a stub rasterizer, throws the string away and regex-parses path data out of the callback (`IO/IO-1`, `LAY/ARCH-1`, `STG/ARCH-3`, `IO/IO-7`). The shared text engine has no directory of its own.
2. **Two full text paths on the canvas.** Plain text lets Pixi wrap; rich text uses our breaker. The plain path exists only so Pixi can wrap, which is why a port of Pixi's `wordWrap` must match Pixi forever (`STG/ARCH-2`). Much of the text code corrects Pixi Text: padding snapped to 16 texels, half-stroke offsets, three stacked texts per item.
3. **A test harness that is a second input path.** About 1,700 lines (`CanvasTestHooks`, `canvasTestApi`, `useCanvasDebugSnapshot`) ship in the production bundle behind `?bb-test=1`. The DOM hook divs take real mouse presses and call `beginResize` and friends directly, so specs call `setCanvasTestHooksEnabled(false)` 86 times to get past them (`STG/TEST-1`, `TOOL/TOOL-12`, `EB/E2E-1`).
4. **A relay controller on top of a store.** `useEditorController` subscribes to the whole store with no selector and returns about 104 fields, which `App.tsx` drills into `Toolbar` (about 46 props) and `PropertiesPanel` (about 35). `CanvasStage` already reads the store by selector (`LAY/ARCH-4`, `APP/APP-4`).
5. **Gesture decisions in a hook.** The session union and its resolve and commit functions are pure. Deciding which gesture a press starts is not: about 600 lines of callbacks, 9 refs, 40 `useCallback`s, with `updateSession(null)` written 13 times (`INT/ARCH-1`).
6. **Item identity is thrown away on every edit.** The reducer normalizes the whole document twice per command and `renderAdapter` spreads every item, so `memo` never hits and every text item is laid out and re-rasterised on any document or selection change (`MOD/ARCH-1`, `STG/PERF-1`).

What can be deleted with no behaviour change: about 280 lines of modules nothing imports, about 270 lines of unused e2e helpers, about 45 CSS classes, `pointerSource` threaded through some 20 signatures and never read, a modifier-key hook whose output is always overridden, `poc/`, six `test.skip` lines for browsers the suite never runs, and a dozen store and reducer members only tests call (batch 14 below).

### Do we respect our abstractions and invariants?

Mostly yes for the document invariants, no for the layer rules.

Held, checked in code:
- One normalization path: reducer, persistence, import, clipboard and favourites all reach `normalizeProjectDocument`.
- Legacy line conversion in one place; `isStraightLine` is the single gate.
- `breakLinesLikePixi` is the only line breaker; `drawnText`, `getDrawnFontItem` and `textDecoration.ts` are respected.
- The library invariants: one transaction for `current` and its id, `busy` reset in a `finally`, fonts pruned only when `entriesKnown`, library read before the editor is shown, one writer of the session store.

Broken:
- **Layer rules** (`LAY/LAYER-1`, `DOC/DOC-2`). `core` imports `fonts`; `rendering/stage` imports `app/useKeyHeld`; `ui/inspector` imports `app/pointerFocus`; `rendering` and `io` import each other; `document`, `fonts` and `generators` import each other.
- **"State must not add business rules"** (`MOD/INV-2`, `LAY/ARCH-5`). Nudge, vertex delete and duplicate are domain logic inline in `store.ts`.
- **"No optional fallback APIs"** (`INT/FALLBACK-1`, `IO/IO-8`). Production interfaces carry optional members and `??` fallbacks that exist for test fakes and jsdom.
- **"No compatibility copies"** (`INT/STRUCT-1`). `transformGeometry.ts` re-exports two modules "for backward compatibility", which creates two import cycles.
- **Text gates** (`STG/INV-1`, `IO/IO-9`). `wantsVectorOutline` reads `stroke`/`strokeWidth` itself; height measurement omits `hasTextDecoration`. Neither changes behaviour today.
- **"Unsaved changes are never dropped without asking"** (`APP/APP-1`). A working copy that fails to parse is deleted at startup. The verifier notes the invariant is worded around switching documents, and the clear is deliberate and tested, so this is a design decision to revisit more than a breach.
- **"A generator covers the canvas"** is half-enforced: the normalizer keeps a generator's x, y and rotation, and three consumers compensate (`MOD/INV-1`).

The reason the layer rules rot: the lint that should guard them cannot. `import/no-cycle` is configured but skips every `.ts` file, because the plugin's valid extensions default to `.js` (`LAY/TOOL-1`). The `no-restricted-imports` patterns are relative strings that match one directory depth, and 42 of 72 rendering files sit deeper (`LAY/LAYER-1`).

### Does the structure make logical sense?

- Dependency cycles at directory level: `document` ↔ `fonts`, `document` ↔ `generators`, `rendering` ↔ `io`, `app` ↔ `rendering`. At file level: `sceneGraph` ↔ `documentDefaults`, `transformGeometry` ↔ `selectionGeometry` ↔ `groupTransforms`, `inspectorFieldHelpers` ↔ `dimensionsField`.
- Duplication worth removing: rotation, point-mapping and bounds helpers written two to four times (`INT/DUP-1`); handle-to-edges logic five times (`INT/DUP-2`); two snapping implementations (`INT/SNAP-1`); the transform-box overlay twice (`STG/DUP-1`); font outline loading twice (`IO/IO-3`); five popover dismiss implementations (`UI/POP-1`); three or four hex colour parsers with different fallbacks (`TD/UT-13`); two IndexedDB helpers, one of which leaks connections (`APP/APP-11`); tool hotkeys in two lists (`APP/APP-12`).
- The document model is declared four times per field (types, schema, normalizer, defaults), and the schema's output is cast to the strict type, so a missing default is invisible to the compiler. It has drifted once already (`MOD/ARCH-2`, `MOD/BUG-2`).

### Is code structured sanely on disk?

Partly. `src/editor/rendering` is historical: 30 source files flat, mixing interaction, the text engine, image helpers and DOM utilities; `geometry/` holds a minority of the geometry; `stage/` mixes components, filters, viewport, text raster and the test harness (`LAY/STRUCT-1`). Keyboard and DOM helpers are split between `app/` and `rendering/`, which is what causes both upward imports (`LAY/STRUCT-2`). `transformGeometry.test.ts` is 749 lines for a 47-line module because 20 of its 22 tests exercise other modules through the re-export (`TR/RT-4`). Stray: `poc/`, a 2-line `noop.ts`, half-used barrels, and a git-ignored emitted `vite.config.js` at the root, which Vite prefers over `vite.config.ts` (`TOOL/TOOL-2`).

### Given carte blanche, what would I do?

Keep: the `document` → `core` → `state` spine, the two stores, `runEditorStartup`, the pure geometry and session functions with their tests, the generator spec registry, the descriptor-driven inspector, `useModalDialog`, the Google Fonts module, the per-run e2e server.

Change:

1. **One-way layers, enforced by one lint block.** `color` < `geometry` < `document` < `core` < `state` < `fonts`, `text`, `generators`, `persistence` < `io` < `rendering` < `ui` < `app`, as `import/no-restricted-paths` zones, with `no-cycle` actually on.
2. **`src/editor/text/` owns text.** Line breaking, rich layout, measurement, fonts-as-drawn, glyph outlines, and one layout function that returns positioned data. The canvas and SVG export are thin consumers; neither imports the other.
3. **Stop using Pixi Text.** Rasterise each text item (fragments, stroke, decorations, shadow) into one 2D canvas and show it as one sprite, keyed by content. That gives one text path, one texture per item, no layer alignment problem, no `wordWrap` port to keep equal to Pixi, and no special case for faked-bold outlines. This is the single largest simplification available, and the riskiest: it needs the before/after PNG diff on every text feature.
4. **Document types flow one way.** A lenient Zod schema describes the file, shape only. Its inferred type is the normalizer's input; hand-written strict types are its output. The normalizer is the only place a default or limit lives and returns its input when nothing changes. The reducer normalizes at the boundaries and the touched item only, so untouched nodes keep identity and undo equality is `===`. Nothing derived is stored (`zIndex`, font references).
5. **One pure gesture machine.** `step(state, event, ctx) → { state, effects }` over a single union that includes pending-click and crop sub-states. The hook shrinks to about 150 lines that feed events and run effects.
6. **Components read stores by selector.** Controllers remain only for IO (library, files, fonts, favourites) and become plain module functions over `getState()`.
7. **Tests drive the real canvas only.** A lazily loaded harness exposes one typed `window.__BB_TEST__`; each overlay publishes what it mounted as data attributes, as the hover outline already does. No DOM hook divs. E2E is type-checked and imports its types from `src`.
8. **Persistence never deletes what it cannot read.** One IndexedDB helper, unreadable data set aside under another key, an error boundary with "download working copy", a visible autosave status, and a Web Lock so one tab owns the working copy.
9. **One gate, honestly described.** E2E cannot run on GitHub CI (free-tier runners have no usable GPU), so the pre-push gate is the only place rendering is exercised, by design. CI runs everything that needs no GPU, the gate's result is visible on the pull request, and the constraint is written down, which it is not today.

## Code quality

### Is the code simple and straightforward?

Line by line, mostly yes: small functions, discriminated unions, few suppressions (13 `eslint-disable`, no `@ts-ignore`, no `as any` in source). The exceptions are structural: the behaviour sinks (`PixiItemLayer.tsx` 1,712 lines with eight jobs, `useCanvasInteractionSession.ts` 1,481, `FontFamilyPicker.tsx` 1,096), solvers with 8 to 11 positional parameters, nine `as never` casts where `CanvasStage` hands sessions to stage modules (`INT/TYPE-1`), and modifiers smuggled onto sessions through casts (`INT/MOD-2`).

### Good, clean idioms?

Generally. The recurring problems:
- Memoisation defeated by identity churn, then patched with string signatures: `JSON.stringify` of font families in `App.tsx`, `fontsSignature` under an `eslint-disable` in the picker (`UI/INS-3`).
- `use*` "controllers" that call no hook and rebuild closures each render, which makes the shortcut listeners re-bind on every render (`APP/APP-10`).
- Three texture-lifetime patterns; gradient textures built per draw and never destroyed (`STG/RES-1`).
- About 15 module-level font caches invalidated by import-time subscriptions (`IO/FONT-1`).
- Production code that sniffs for jsdom and returns a differently shaped estimate (`STG/TEST-3`).
- Accessibility: in the font menu, the import commands, section toggles and favourite stars cannot be reached by keyboard (`UI/A11Y-1`).

### Is it documented, and are the documents current?

- Code comments are the best part of the repo. They explain why, cite the failure that motivated a rule, and there is not one TODO, FIXME or HACK.
- `ARCHITECTURE.md`'s invariant bullets are accurate: all 66 files and identifiers it names exist as described. Its shape is wrong: 72% of its words are text-rendering decisions, and it has no data flow, no store shape, and omits `fonts`, `io`, `persistence`, `generators` and `color` (`DOC/DOC-8`).
- Stale: README and "Layer ownership" still say Konva, eight months after the migration (`DOC/DOC-1`). README shortcuts and features are wrong in five places (`DOC/DOC-9`). `ARCHITECTURE.md` describes one shadow per rich-text fragment; the code casts one shadow for all (`STG/DOC-1`).
- `CLAUDE.md` says `.claude/settings.json` runs the preflight on `git push` and `gh pr create`. The committed file is `{}` (`DOC/DOC-3`).
- `reviewer-prompt.md` tells the reviewer that CI already ran e2e. CI runs lint, typecheck and unit tests only (`DOC/DOC-7`).
- The interaction matrix claims coverage that does not exist: 4 of 20 spot-checked rows (ST-03, ST-14, CB-04, VP-05), plus GT-06/07/08 and PI-05 found by the e2e reviewers. 35 rows ask for a cross-browser subset the Playwright config cannot run (`DOC/DOC-4`, `DOC/DOC-5`, `EA/E2E-5`, `EB/E2E-4`).

### Are errors handled appropriately?

This is the weakest answer. Dialogs and library flows surface failures well. The paths that protect the user's work do not:
- An unreadable working copy is deleted, with no message (`APP/APP-1`). If the read rejects instead, a blank canvas is autosaved over it 150 ms after mount.
- A failed autosave is an unhandled rejection. The user is never told their work has stopped being stored. Documents embed images as data URLs, so quota is reachable (`APP/APP-2`).
- One favourite that fails to parse deletes all favourites (`APP/APP-7`).
- There is no error boundary and no `unhandledrejection` handler. A render crash leaves a blank page, and a working copy that crashes rendering crashes every reload with no route to export (`APP/APP-3`).
- PNG export failure is an uncaught promise (`IO/IO-6`). An invalid project file shows a raw Zod JSON dump (`IO/IO-5`). SVG export blames "system fonts" for every failure (`IO/IO-4`) and writes wrong text without warning for RTL text and missing glyphs (`IO/IO-2`).
- An image that fails to load looks like one that is loading forever (`STG/ERR-1`).
- No e2e test ever sees the app's error banner (`EB/E2E-5`), and uncaught page errors pass silently (`EB/E2E-12`).

### Are tests comprehensive?

The pure layers are: geometry, sessions, hit testing, snapping, line breaking, the normalizer, the reducer, SVG export, the library controller and startup are dense, behaviour-level and honest. There is no `.skip`, `.only` or `.todo` anywhere, one snapshot, and no test that mocks its own unit.

Gaps:
- The Pixi layer (about 3,500 lines of `stage/Pixi*.tsx`) has no unit test, and CI cannot run e2e (no usable GPU on free-tier runners, a constraint written down nowhere), so CI never exercises rendering (`TOOL/TOOL-3`, `TR/RT-8`, `TR/RT-9`).
- Seven of nine generators have no draw test (`TD/UT-6`). Two of three IndexedDB stores are never instantiated; the third runs against a hand-rolled mock (`TD/UT-2`).
- No round-trip or idempotence test over every item kind, so a field missing from the schema is stripped silently with the suite green (`MOD/TEST-1`).
- Favourite delete, rename and recolour, seven shortcut branches, and most toolbar callbacks are never asserted (`TA/TEST-3`, `TA/TEST-7`, `TA/TEST-11`).
- `e2e/` is in no tsconfig: 60 type errors, among them a helper that passes a `steps` argument to a two-parameter function, so those drags are a single jump (`TOOL/TOOL-4`).

### Tests that claim one thing and test another

33 findings of this kind, some covering several tests; a small share of the suite. The appendix has each one. The ones that matter most:

- **E2E "middle-drag pans" tests a branch inside the harness.** `beginGroupHandleDrag` itself decides that button 1 means pan; production routing is never reached (`EA/E2E-1`).
- **"Selection UI visible" assertions read invisible hook divs**, not what Pixi draws. The test passes if the Pixi overlay disappears (`EA/E2E-2`).
- **"Real canvas interaction" tests ST-08/ST-09 press a hook div**, not the Pixi handle (`EB/E2E-2`).
- **`App.integration.test.tsx` mocks more modules (11) than `App.test.tsx` (6)**, Pixi included. It does mount the real `CanvasStage`, which the other file replaces (`TA/TEST-1`).
- **"keeps rotated group preview frames aligned across all resize handles"** asserts only that a frame is truthy (`TR/RT-1`). Its sibling "keeps previews tight" checks a min/max frame against the same min/max (`TR/RT-2`).
- **`store.test.ts` lines 30 to 317 retest the reducer**; one asserts on a global store nothing touched, two are verbatim copies (`TD/UT-5`).
- **"rejects unsupported document versions"** parses `{ version: 3 }` alone, which fails for four missing fields whatever the version rule is (`TD/UT-7`).
- **"reorders favorites and persists the new order"** uses `arrayContaining`, which ignores order (`TA/TEST-4`).
- **"ignores stale missing-font references"** passes because the fixture helper strips them before the controller mounts (`TA/TEST-5`).
- **"drops stale capture when switching directly"** neither switches directly nor takes a capture (`EA/E2E-3`).
- **Crop "hook sizing stable"** compares a hard-coded 16px div with itself (`EB/E2E-7`).
- **PI-05 "updates shared opacity"** edits Rotation (`EB/E2E-4`).
- **`lint:e2e-hooks`** prints "All user-flow e2e tests use real interactions" while checking one helper name, and nothing runs it (`TOOL/TOOL-7`).

## Bugs found along the way

None was reproduced in the app; all were traced in code and, except where noted, confirmed by a second read.

| Id | Bug | Severity |
| --- | --- | --- |
| `UI/BUG-1` | With two Shapes generators selected, clicking a Shape Types toggle writes `{[key]: true}` as the whole set. The document then fails the schema, and on the next load the working copy is deleted silently. Duplicates made in the same session share the params object and are not affected until reload. | High |
| `APP/APP-1` | An unreadable working copy is deleted, or overwritten by a blank canvas, at startup, with no message. Deliberate and tested today. | High |
| `APP/APP-2` | Autosave failure is swallowed. | High |
| `STG/BUG-1` | Crop mode commits on any two presses within 400 ms, including two quick pan drags or presses in different places. | Medium |
| `APP/APP-7` | One unreadable favourite deletes all favourites; a failed font restore makes Insert do nothing. | Medium |
| `TD/UT-3` | `withEditorObjectStore` resolves a font write before the transaction commits and leaves the database open on error or abort. | Medium |
| `MOD/BUG-1` | Every scanlines layer gets new params on every edit, so it is redrawn and re-uploaded each time. | Medium |
| `UI/BUG-2` | With a text and a shape selected, stroke colour and width read "Mixed" or not depending on selection order. Display only. | Medium |
| `IO/IO-2` | SVG export writes wrong text with no warning: RTL reversed, missing glyphs as `.notdef`, a failed emoji fallback skipped. | Medium |
| `IO/IO-4`, `IO/IO-5`, `IO/IO-6` | SVG export blames system fonts for every failure; an invalid project file shows a Zod dump; PNG export failure is uncaught. | Medium |
| `MOD/BUG-2` | Text loaded without `verticalAlign` keeps it undefined; the inspector reads undefined. | Low |
| `MOD/BUG-3` | `moveNode` can drop the moved node when the target is a single-child group. Needs a file, paste or favourite that holds such a group. | Low |
| `MOD/BUG-4` | `updateSelectionItems` does nothing when the selection is a group with exactly one leaf. Same precondition. | Low |
| `MOD/BUG-5` | N-gons contribute no colour to a favourite's swatch. | Low |
| `STG/BUG-2` | An SVG image being cropped is rasterised for 100% zoom. | Low |
| `IO/IO-11` | Item ids from an imported file are written into SVG attributes unescaped. Needs a hand-edited file. | Low |
| `APP/APP-8` | A rename racing a delete can leave an orphan library entry. Practically unreachable by hand. | Low |
| `TOOL/TOOL-1` | `import/no-cycle` checks nothing on TypeScript. | Tooling |
| `TOOL/TOOL-2` | A stray emitted `vite.config.js` shadows `vite.config.ts` locally. Currently equivalent, so latent. | Tooling |
| `EB/E2E-6` | `dragCanvasHookToPoint` drops its `steps` argument; every such drag is one pointermove. | Test helper |

One open question, not a bug: group rotation snaps to 15° relative, single items to 22.5° absolute (`TR/RT-3`). Is that intended?

## Fix plan

Each batch is sized as one PR. Ids point at the appendix, where every finding has its files, evidence and concrete fix. Sizes: S under half a day, M a day or two, L more.

### Do first: data safety and real bugs

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 1 | Shape Types toggle: commit `{key, value}` and merge per item; give each option its own mixed state; fill missing `shapeTypes` keys in the normalizer | `UI/BUG-1` | S |
| 2 | Never delete unreadable data: set the working copy aside under another key and show a banner with a download; parse favourites one at a time | `APP/APP-1`, `MOD/ERR-1`, `TD/UT-4`, `APP/APP-7` | M |
| 3 | Surface autosave failure in a persistent banner; catch the other voided promises (font prune, PNG export, favourite insert) | `APP/APP-2`, `TA/ERR-1`, `IO/IO-6` | S |
| 4 | Error boundary around the editor with Reload, Download working copy, Start blank; an `unhandledrejection` logger | `APP/APP-3` | S |
| 5 | One IndexedDB transaction helper that resolves on commit and closes on every path | `TD/UT-3`, `APP/APP-11` | S |
| 6 | Crop: pair presses with `isItemDoubleClick`; pass zoom and device pixel ratio to the crop content | `STG/BUG-1`, `STG/BUG-2` | S |
| 7 | Small model fixes: `verticalAlign` default, `moveNode`, single-leaf group update, n-gon swatch, scanlines identity, generators pinned to origin | `MOD/BUG-2`, `MOD/BUG-3`, `MOD/BUG-4`, `MOD/BUG-5`, `MOD/BUG-1`, `TD/UT-1`, `MOD/INV-1` | S |
| 8 | Inspector stroke descriptors shared by all four kinds | `UI/BUG-2` | S |
| 9 | Export messages: word SVG warnings by reason; warn on text that cannot be vectorized; readable project-file errors; SVG ids from a counter | `IO/IO-4`, `IO/IO-2`, `IO/IO-5`, `IO/IO-11` | M |

### Then: make the guard rails real

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 10 | Turn `import/no-cycle` on for TypeScript and break the three file cycles | `LAY/TOOL-1`, `TOOL/TOOL-1`, `INT/STRUCT-1`, `TR/RT-4` | S |
| 11 | Replace the layer patterns with `import/no-restricted-paths` zones for all ten editor directories; move `useKeyHeld`, `pointerFocus`, `shortcutKey`, `domUtils`, `useModifierKeys` to `src/editor/input/` | `LAY/LAYER-1`, `TOOL/TOOL-6`, `APP/APP-6`, `DOC/DOC-2`, `LAY/STRUCT-2`, `TA/ARCH-1` | S |
| 12 | Type-check `e2e/` and `playwright.config.ts`; fix the 60 errors; import harness types from `src` | `TOOL/TOOL-4`, `LAY/TOOL-2`, `EA/E2E-8`, `EB/E2E-8`, `EB/E2E-6` | M |
| 13 | tsconfig: `noEmit` for the node config, delete the emitted root files, collapse the near-identical configs | `TOOL/TOOL-2`, `LAY/TOOL-3`, `TOOL/TOOL-9` | S |
| 14 | Gate coherence: `--forbid-only` in preflight; wire or delete `lint:e2e-hooks`; add `npm run build` to CI; record in `CLAUDE.md`, `ci.yml` and `reviewer-prompt.md` that e2e cannot run on GitHub CI (free-tier runners have no usable GPU), so the pre-push gate is the deliberate substitute; coverage thresholds or no coverage in the gate; Prettier enforced or removed; pre-push hook order | `TOOL/TOOL-8`, `TOOL/TOOL-7`, `DOC/DOC-12`, `TOOL/TOOL-3`, `TOOL/TOOL-13`, `TOOL/TOOL-14`, `TOOL/TOOL-15` | M |
| 15 | Fail any e2e test on an uncaught page error | `EB/E2E-12` | S |

### Delete

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 16 | Dead modules, exports, store and reducer members, with the tests that only keep them alive | `LAY/DEAD-1`, `LAY/DEAD-2`, `INT/SIMPL-1`, `STG/DEAD-1`, `IO/FONT-2`, `UI/DEAD-1`, `APP/APP-14`, `TD/UT-9`, `TR/RT-5`, `MOD/SIMP-1` | M |
| 17 | Konva leftovers, `pointerSource`, the modifier-key hook in the session, `poc/`, `noop.ts`, half-used barrels | `INT/KONVA-1`, `INT/DEAD-1`, `INT/MOD-1`, `TR/RT-12`, `LAY/STRUCT-3`, `DOC/DOC-13` | S |
| 18 | Dead e2e helpers and browser guards; dead CSS classes with a check that keeps them dead | `TOOL/TOOL-10`, `EA/E2E-13`, `EB/E2E-14`, `EA/E2E-14`, `UI/CSS-1` | S |
| 19 | Optional members and fallbacks that exist for test fakes and jsdom; the single-implementation renderer abstraction | `INT/FALLBACK-1`, `IO/IO-8`, `STG/TEST-3`, `INT/REND-1` | M |

### Docs

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 20 | Konva to Pixi everywhere; README shortcuts, features, LFS and scripts; stale comments | `DOC/DOC-1`, `DOC/DOC-9`, `DOC/DOC-11`, `STG/DOC-1`, `IO/IO-12` | S |
| 21 | `CLAUDE.md` hook claim; `reviewer-prompt.md` CI claim; one agent rules file | `DOC/DOC-3`, `TOOL/TOOL-5`, `DOC/DOC-7`, `DOC/DOC-10` | S |
| 22 | Restructure `ARCHITECTURE.md` as a map; move the text and export decisions to `docs/`; JSDoc on the solvers | `DOC/DOC-8`, `MOD/STRUCT-1`, `DOC/DOC-14` | M |
| 23 | Interaction matrix: fix or add the rows that claim coverage they lack; drop the cross-browser scope or add the projects; delete the frozen audit log; verify ids by script | `DOC/DOC-4`, `DOC/DOC-5`, `DOC/DOC-6`, `EA/E2E-5`, `EB/E2E-3`, `EB/E2E-4` | M |

### Tests

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 24 | Fix the misleading unit tests | `TR/RT-1`, `TR/RT-2`, `TR/RT-3`, `TR/RT-6`, `TR/RT-7`, `TR/RT-13`, `TD/UT-5`, `TD/UT-7`, `TD/UT-8`, `TD/UT-11`, `TA/TEST-1`, `TA/TEST-4`, `TA/TEST-5`, `TA/TEST-6`, `TA/TEST-8`, `TA/TEST-13`, `APP/APP-15` | M |
| 25 | Fix the misleading e2e tests | `EA/E2E-1`, `EA/E2E-3`, `EA/E2E-4`, `EA/E2E-7`, `EA/E2E-11`, `EB/E2E-2`, `EB/E2E-7`, `EB/E2E-11`, `EB/E2E-13`, `EB/E2E-15` | M |
| 26 | Fill the gaps: round-trip and idempotence over every item kind; IndexedDB contract suite on `fake-indexeddb`; one table test over all generators; favourites controller; shortcut branches; toolbar callbacks; busy lock; error banner in e2e; generator pixels | `MOD/TEST-1`, `TD/UT-2`, `TD/UT-6`, `TA/TEST-3`, `TA/TEST-7`, `TA/TEST-11`, `TA/TEST-12`, `TR/RT-10`, `EA/E2E-6`, `EB/E2E-5`, `EA/E2E-12` | L |
| 27 | Test hygiene: shared helpers, render helpers, split the 3,771-line hook test, split `e2e/support/editor.ts`, shared pixel helpers, serial mode | `TR/RT-11`, `TR/RT-14`, `TD/UT-10`, `TD/UT-12`, `TA/TEST-2`, `TA/TEST-9`, `TA/TEST-10`, `EA/E2E-10`, `EB/E2E-10`, `EA/E2E-15`, `TOOL/TOOL-11` | L |

### Structural simplification

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 28 | Retire the DOM test hooks; lazy-load one harness module; overlays publish what they mounted | `STG/TEST-1`, `STG/TEST-2`, `LAY/ARCH-3`, `TOOL/TOOL-12`, `EA/E2E-2`, `EA/E2E-9`, `EB/E2E-1`, `TR/RT-8` | L |
| 29 | Keep item identity: normalize once and return the input when unchanged; a comparator on text content; memoised font options; snap candidates built at press | `MOD/ARCH-1`, `STG/PERF-1`, `UI/INS-3`, `INT/PERF-1` | M |
| 30 | Store rules into core as pure command builders; one `translateItem` | `MOD/INV-2`, `LAY/ARCH-5` | M |
| 31 | `document`, `fonts`, `generators` one-way: move pure font naming and generator field specs into `document` | `LAY/ARCH-2` | M |
| 32 | One geometry leaf module; one handle-edges function; one snapping module; typed sessions at the stage boundary; modifiers as a typed field | `INT/DUP-1`, `INT/DUP-2`, `INT/SNAP-1`, `INT/TYPE-1`, `INT/MOD-2`, `STG/DUP-1`, `UI/DIM-1` | L |
| 33 | Split `PixiItemLayer.tsx` by concern and unit-test the extracted text layer builders; pure crop resolution | `STG/ARCH-1`, `TR/RT-9`, `INT/CROP-1` | M |
| 34 | Text and draw gates in one place each | `STG/INV-1`, `IO/IO-9` | S |
| 35 | Image load status and cache eviction; one texture-lifetime pattern | `STG/ERR-1`, `STG/RES-1` | M |
| 36 | Document model: file types inferred from the schema; shape-only schema; a base normalizer; remove `zIndex` | `MOD/ARCH-2`, `MOD/ARCH-3`, `MOD/DUP-1` | L |
| 37 | One hex colour parser; one font-reference schema; one tool hotkey table; small duplicated font knowledge | `LAY/BUG-1`, `TD/UT-13`, `APP/APP-13`, `APP/APP-12`, `IO/FONT-3` | M |
| 38 | Controller diet: components read the store by selector; plain functions for IO actions; a dismissable error slot | `LAY/ARCH-4`, `APP/APP-4`, `APP/APP-10`, `APP/APP-9`, `UI/SHELL-1` | L |
| 39 | UI primitives: one dismissable popover and hover-open hook; split the font picker; keyboard reach in the font menu; colour panel focus | `UI/POP-1`, `UI/FONT-1`, `UI/A11Y-1`, `UI/A11Y-2` | L |
| 40 | Inspector descriptors as static data; descriptor modules free of React; one number-input path | `UI/INS-1`, `UI/INS-2`, `UI/NUM-1` | M |
| 41 | CSS: remove double declarations, add tokens for repeated literals, one owner per component | `UI/CSS-2` | M |
| 42 | Font state: one registry array and a version counter; one outline cache shared by export and canvas | `IO/FONT-1`, `IO/IO-3` | M |
| 43 | One tab owns the working copy (Web Locks); rename inside the busy lock | `APP/APP-5`, `APP/APP-8` | M |

### Needs a decision first

| # | Batch | Findings | Size |
| --- | --- | --- | --- |
| 44 | `src/editor/text/`: text layout as data; canvas and export stop importing each other | `LAY/ARCH-1`, `STG/ARCH-3`, `IO/IO-1`, `IO/IO-7` | L |
| 45 | One text path on the canvas (rich path absorbs the plain one), or the larger step of an own text rasteriser | `STG/ARCH-2` | L |
| 46 | One pure gesture machine | `INT/ARCH-1` | L |
| 47 | The GSUB port: a differential test against HarfBuzz now; replacing it with `harfbuzzjs` later | `IO/IO-10` | M or L |
| 48 | Regroup `rendering/` on disk; move the rotated-group geometry specs from the browser to Vitest | `LAY/STRUCT-1`, `EB/E2E-9` | M |

Order matters in three places. Batch 10 and 11 before any structural batch, so the linter holds what the moves achieve. Batch 12 before batch 28, since retiring the hooks touches most specs. Batch 44 before 45.

## Appendix: every finding, by area

Each finding gives kind, severity, effort (S, M, L) and whether a second agent checked it. Where a correction is printed, it takes precedence over the evidence above it.

### LAY: Layering and disk layout

**Assessment.** Grade: C+. Paths below are relative to .

The spine is sound: document -> core -> state is one-directional, and ownership between the two Zustand stores is clean (only useDocumentLibraryController writes the library session; the editor store knows nothing of it). No test-only code from src/test reaches production.

The periphery is tangled and the guard rails do not work:
- import/no-cycle is configured but inert on .ts files; three value-level file cycles exist.
- The no-restricted-imports layer rules only match one directory depth, so rendering/stage, geometry, renderer and ui/inspector are unguarded.
- Directory-level cycles: document &lt;-> fonts, document &lt;-> generators, rendering &lt;-> io, app &lt;-> rendering.
- Layer-rule violations: core -> fonts (editorReducer.ts:11-12), rendering -> app (useCanvasViewport.ts:3), ui -> app (LayersInspectorTab.tsx:3). rendering -> state (CanvasStage.tsx:23) is outside the documented "document and core".
- Unmentioned layers have no stated order. The order they actually imply is color &lt; document/fonts/generators (mutual) &lt; core &lt; state; persistence &lt; io &lt;-> rendering &lt; ui &lt; app.

On-disk layout of rendering/ is historical: flat rendering/ mixes interaction, the text layout engine, image helpers and DOM utilities; stage/ mixes Pixi components, filters, viewport, text raster and a 1,708-line test harness that ships in the production bundle behind a URL flag.

App composition is a god hook returning about 104 fields, drilled through App.tsx as props, although a store exists.

Not covered: line-level code quality, e2e spec contents, CSS, the internals of ui, io/svg and persistence, and test quality beyond tests of dead code. I did not run lint; the inert no-cycle rule is inferred from the plugin source plus the cycles that exist. ARCHITECTURE.md and README still say Konva; I left that to the docs reviewer.

Not reported (about 6, minor): persistence's Raw-store/Noop/Service/singleton layering, EditorCommand types living in documentTypes, three stacked mutation vocabularies, a fonts test importing ui, Point defined twice, and about 125 exports used only in their own file.

**Strengths.**
- document -> core -> state is strictly one-directional at file level; document and core import no React, Pixi or DOM APIs apart from crypto.randomUUID.
- Two-store ownership is clean: documentLibrarySession is written only by useDocumentLibraryController and startup, and the editor store has no reference to the library.
- src/test helpers are imported only by tests; nothing in the production graph reaches them.
- Pure logic is mostly separated from React and Pixi: interactionSession, snapping, textLineBreaking and viewportMath have no framework imports and sit beside their tests.
- Barrels are few (fonts/index.ts, inspectorControls.tsx); most imports name the owning module directly, so ownership is easy to trace.
- Root config is small and scripts/ is tidy; each run building and serving its own checkout on its own port is a simple, robust e2e design.

**With a free hand.** One-way layers, enforced by a single import/no-restricted-paths block, with no-cycle actually on:

src/
  main.tsx
  app/        App.tsx, startup, library/file/font controllers (IO only)
  editor/
    color/      one hex parser
    geometry/   Point, boxes, polygon, gradient, transforms
    document/   types, schema, normalizer, sceneGraph, richText, pure font naming (boldWeight), generator specs
    core/       reducer plus all command builders (nudge, duplicate, lock)
    state/      thin store
    fonts/      browser loading, registry, googleFonts
    text/       line breaking, measurement, rich layout, decoration, glyph outlines
    generators/ draw functions only
    persistence/
    io/         svg, png, project file (imports text/ and geometry/, never rendering)
    input/      key, focus and DOM helpers
    rendering/  interaction/, image/, stage/{filters,viewport,text,testHarness (lazy)}
    ui/         components read the store by selector; no controller prop drilling

Order: color &lt; geometry &lt; document &lt; core &lt; state &lt; fonts/text/generators/persistence &lt; io &lt; rendering &lt; ui &lt; app.

#### `LAY/TOOL-1` import/no-cycle is inert on TypeScript; three value-level import cycles exist

- tooling, high, effort S, confirmed by second read
- Files: `eslint.config.js:37-45`, `node_modules/eslint-module-utils/ignore.js:17`, `src/editor/document/sceneGraph.ts:1`, `src/editor/document/documentDefaults.ts:26`, `src/editor/rendering/transformGeometry.ts:34-47`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:146`, `src/editor/ui/inspector/dimensionsField.ts:5`
- Evidence: Settings define only import/resolver. The plugin's valid extensions default to .js/.mjs/.cjs, so ExportMap returns null for every .ts file and no-cycle checks nothing (inferred from source; lint not run). Cycles present: sceneGraph &lt;-> documentDefaults; transformGeometry &lt;-> selectionGeometry &lt;-> groupTransforms; inspectorFieldHelpers &lt;-> dimensionsField.
- Fix: Add to settings: 'import/extensions': ['.ts','.tsx'] and 'import/parsers': {'@typescript-eslint/parser': ['.ts','.tsx']}. Then break the cycles: move DUPLICATE_ITEM_OFFSET into sceneGraph.ts; delete the back-compat re-exports in transformGeometry.ts and import from selectionGeometry/groupTransforms; delete the re-export at inspectorFieldHelpers.ts:146 and import createDimensionsField from './dimensionsField'.
- Second read: Settings hold only import/resolver. ignore.js defaults valid extensions to .js/.mjs/.cjs; exportMap/builder.js:62 returns null for .ts, and no-cycle returns on null. All three value-level cycles exist as cited, with no eslint-disable comments. Lint not run; established from plugin 2.32.0 source.

#### `LAY/LAYER-1` ESLint layer rules match one directory depth only; three violations pass lint

- invariant-violation, high, effort S, confirmed by second read
- Files: `eslint.config.js:53-96`, `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `src/editor/core/editorReducer.ts:11-12`
- Evidence: The rules are no-restricted-imports string patterns such as '../../app/*'. From rendering/stage the import reads '../../../app/useKeyHeld', which the pattern does not match. 42 of 72 rendering source files sit in subdirectories. ui has no rule at all. core's rule does not forbid fonts, though ARCHITECTURE says core depends on document only.
- Fix: Replace the four blocks with import/no-restricted-paths zones: {target:'./src/editor',from:'./src/app'}; {target:'./src/editor/document',from:'./src/editor',except:['./document','./color','./fonts','./generators']}; {target:'./src/editor/core',from:'./src/editor',except:['./core','./document','./fonts']}; {target:'./src/editor/state',from:'./src/editor',except:['./state','./core','./document']}; {target:'./src/editor/rendering',from:'./src/editor/ui'}. Drop the fonts/generators exceptions once ARCH-2 lands.
- Second read: All evidence checks out: useCanvasViewport.ts:3 imports '../../../app/useKeyHeld' with no disable comment; 42 of 72 non-test rendering files are in subdirectories; ui has no rule; core's rule omits fonts. Only the first is a depth miss; ui->app is forbidden only implicitly ('lower layers').

#### `LAY/ARCH-1` rendering and io/svg depend on each other; the shared text engine has no home

- architecture, high, effort L, confirmed with corrections
- Files: `src/editor/rendering/stage/vectorTextOutline.ts:45-63`, `src/editor/io/svg/svgText.ts`, `src/editor/io/svg/svgPrimitives.ts`, `src/editor/io/svg/canvasTextMeasurer.ts`, `src/editor/io/svg/browserSvgExport.ts:3`
- Evidence: io/svg imports 23 rendering modules (textLineBreaking, textMeasurement, richTextLayout, textDecoration, textStroke, graphemes, geometry/*). rendering/stage/vectorTextOutline.ts imports 10 io/svg modules, including browserSvgExport, which imports the IndexedDB font service. The canvas layer therefore reaches persistence through the SVG exporter.
- Fix: Create src/editor/text/ and move rendering's text*.ts, richTextLayout.ts and graphemes.ts there, plus io/svg's glyphOutline, glyphSubstitution, svgTextGlyphs, fontOutlineProvider, documentFontBytes, syntheticFontStyle and canvasTextMeasurer. Promote rendering/geometry to src/editor/geometry. rendering and io then both import text/ and geometry/, never each other; add that as a zone.
- Correction: Mutual dependency and the path vectorTextOutline -> browserSvgExport -> uploadedFontPersistenceService are real. Counts are off: io/svg imports 14 distinct rendering modules (22 import statements), not 23; vectorTextOutline imports 9 io/svg modules. ARCHITECTURE.md documents reusing textSvg as deliberate, though rendering's allowed dependencies omit io.

#### `LAY/ARCH-2` document, fonts and generators import each other; the reducer's import chain reaches global font state

- invariant-violation, medium, effort M, confirmed by second read
- Files: `src/editor/document/documentNormalizer.ts:1-3`, `src/editor/document/documentDefaults.ts:1`, `src/editor/document/favoriteLibrary.ts:6`, `src/editor/fonts/boldWeight.ts:22-23`, `src/editor/core/editorReducer.ts:11-12`, `src/editor/fonts/fontModel.ts:2`, `src/editor/fonts/emojiFallback.ts:1`, `src/editor/fonts/fontRegistrations.ts:19-21`
- Evidence: documentNormalizer imports generators (the registry holding Canvas2D draw functions) and fonts/boldWeight; boldWeight imports document/richText. editorReducer imports fonts/fontModel, which imports emojiFallback, which imports fontRegistrations with module-level mutable Maps. fonts/ mixes pure naming rules with FontFace loading and Google API fetches.
- Fix: Move the pure files boldWeight.ts and fontFamilyGroups.ts into src/editor/document/, and fontEntriesForFile with them, importing isEmojiFallbackFamily from a constants-only file. Split each generator spec's fields and createDefaultParams (to document/) from draw (stays in generators/). Then fonts and generators depend on document only.
- Second read: Imports are as cited; fontRegistrations.ts:19-21 holds a module-level Set and two Maps. Only core->fonts breaks a written rule (core 'document only'); document's rule does not name fonts or generators. The reducer's fonts functions are pure; only the import chain reaches the mutable state.

#### `LAY/ARCH-3` A 1,708-line test harness is statically bundled into production and wired with about 40 props

- structure, medium, effort M, not second-checked
- Files: `src/editor/rendering/CanvasStage.tsx:12`, `src/editor/rendering/CanvasStage.tsx:17`, `src/editor/rendering/CanvasStage.tsx:378-409`, `src/editor/rendering/stage/canvasTestApi.ts:694`, `src/editor/rendering/stage/CanvasTestHooks.tsx`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:463`, `src/app/editorRuntimeFlags.ts:22`
- Evidence: CanvasStage imports CanvasTestHooks and useCanvasDebugSnapshot statically; the only gate is the runtime flag from '?bb-test=1'. The source has no dynamic import, so all three files ship. CanvasStage passes each about 40 props, with 'session as never' and 'cropSession as never' casts.
- Fix: Move the three files to rendering/stage/testHarness/ behind one component taking a single stageState object. In CanvasStage use const CanvasTestHarness = lazy(() => import('./stage/testHarness/CanvasTestHarness')) and render it only when the flag is set. e2e/support/editor.ts:821 already polls for __BB_TEST__, so async loading is compatible.

#### `LAY/ARCH-4` God controller and prop drilling stacked on top of a Zustand store

- architecture, medium, effort L, not second-checked
- Files: `src/app/useEditorController.ts:124`, `src/app/useEditorController.ts:225-354`, `src/App.tsx:83-140`, `src/App.tsx:250-488`, `src/editor/ui/Toolbar.tsx:20-70`, `src/editor/ui/inspector/types.ts:17-53`
- Evidence: useEditorController calls useEditorStore() with no selector, so App re-renders on every store change. It returns about 104 fields; App.tsx forwards about 111 JSX props; Toolbar declares about 46 props and PropertiesPanelProps about 35. Many are straight pass-throughs of store actions (deleteNode, moveNode, undo, setActiveTool). CanvasStage already reads the store directly.
- Fix: Let Toolbar, PropertiesPanel and LayersInspectorTab read useEditorStore(selector) and call store actions themselves, as CanvasStage.tsx:66-76 does. Delete those pass-throughs from the controller's return and from the props interfaces. Keep the controller for cross-cutting work only: file IO, library, fonts and favorites.

#### `LAY/ARCH-5` Business rules live in the store, against the documented state-layer rule

- invariant-violation, medium, effort M, confirmed with corrections
- Files: `src/editor/state/store.ts:109-114`, `src/editor/state/store.ts:299-341`, `src/editor/state/store.ts:351-375`, `src/editor/state/store.ts:376-420`
- Evidence: ARCHITECTURE says state 'must not add duplicate business rules'. store.ts decides what a nudge moves (locked nodes and generators skipped, polygons moved by vertex), where duplicates are inserted per parent, and when a vertex may be deleted. The locked/hasLockedAncestor gate is written out at lines 362, 385 and 402.
- Fix: Move the three into core as pure builders beside buildSelectionLockCommands: buildNudgeCommands(editor, dx, dy), buildDuplicateTransaction(editor) and buildDeleteVertexCommand(editor). Each store method becomes a one-line applyTransaction call. Move their test cases from store.test.ts to core tests.
- Correction: Code is as described; the lock gate appears three times and the reducer enforces no lock. But the rule forbids 'duplicate' business rules, and these exist only in the store. Stronger basis: state owns 'convenience wiring'. Fixes are not quite one-liners: duplicate returns group ids, delete-vertex a boolean.

#### `LAY/DEAD-1` Dead modules and exports, several kept alive only by their own tests

- dead-code, medium, effort S, not second-checked
- Files: `src/editor/rendering/stage/itemPointerHandlers.ts:11`, `src/editor/ui/inspector/useLayerTreeOverlay.ts`, `src/editor/ui/inspector/layerTreeOverlayGeometry.ts:22`, `src/editor/rendering/transformMode.ts:1`, `src/editor/ui/inspector/inspectorModel.ts:104`, `src/editor/ui/inspector/inspectorModel.ts:108`, `src/editor/ui/inspector/inspectorModel.ts:228`, `src/editor/ui/inspector/inspectorModel.ts:238`, `src/editor/core/selectors.ts`, `src/editor/document/sceneGraph.ts`, `src/editor/rendering/stage/renderConstants.ts:6`
- Evidence: A grep over src and e2e finds no importer for itemPointerHandlers.ts (44 lines) or useLayerTreeOverlay.ts (141). layerTreeOverlayGeometry.ts (94) and transformMode.ts are imported only by their tests. Also unused in production: getDefaultFontFamily, getSelectionSummary, getGeometrySummary, getSortedLayerItems, selectAvailableFonts, selectMissingFontFamilies, collectSelectableNodeIds, getParentNodeId, getCanvasConstrainedMarqueeRect, createSelectField, SHADOW_MIN_ALPHA_STROKE.
- Fix: Delete the four modules with layerTreeOverlayGeometry.test.ts and transformMode.test.ts. Delete the listed exports and their test cases. Also drop the test-only exports snapping.getItemRect, transformGeometry.translateRenderBox and layersTabModel.getLayersMetaItemCount, or make them module-private.

#### `LAY/DEAD-2` Store and reducer surface that nothing in production calls, though tests cover it

- misleading-test, low, effort S, confirmed by second read
- Files: `src/editor/state/store.ts:141`, `src/editor/state/store.ts:425-426`, `src/editor/state/store.ts:429`, `src/editor/state/store.ts:435`, `src/editor/state/store.ts:51`, `src/editor/core/editorReducer.ts:381`, `src/editor/core/editorReducer.ts:466`, `src/editor/core/editorReducer.ts:686`, `src/editor/core/editorReducer.ts:692`, `src/editor/core/editorState.ts:17`
- Evidence: Referenced only in store.ts and tests: createItemAt (and createItemForKind), setExportScale with session.exportScale and 'set_export_scale', cancelInteraction with interaction 'cancel', and the store's canUndo()/canRedo(). Nothing dispatches 'reset_editor'. store.ts:51 re-exports applyEditorCommand and ensureFontRegistered from core; only store.test.ts imports them from there.
- Fix: Delete these methods, actions, reducer cases and the exportScale field, with their tests. Remove the re-export at store.ts:51 and make store.test.ts import applyEditorCommand from core/editorReducer. In tests use selectCanUndo(getState().editor.history) instead of canUndo().
- Second read: No production caller for any listed item; no e2e use either. Corrections: cancelInteraction has no test at all (only the reducer's 'cancel' case does); canUndo() is also used in useDocumentLibraryController.test.tsx (2 places); createItemForKind is also used in editorReducer.test.ts.

#### `LAY/BUG-1` Two hex colour parsers with different fallbacks; canvas and SVG can disagree

- bug, low, effort S, confirmed with corrections
- Files: `src/editor/generators/colorUtils.ts:8-40`, `src/editor/color/hexColor.ts:10-32`, `src/editor/rendering/textStroke.ts:37`, `src/editor/io/svg/svgColor.ts:10-12`, `src/editor/document/documentNormalizer.ts:242`
- Evidence: parseColorChannels accepts 3-digit and #-less hex and falls back to white. parseHexColor accepts only #rrggbb(aa) and falls back to black. A text stroke of '#fff' or an invalid value is white on canvas (textStroke uses splitColorAlpha) and black in SVG (toSvgPaint). Reachable only through an opened JSON file; the schema does not constrain colour strings.
- Fix: Keep one parser in color/hexColor.ts: give parseHexColor the 3-digit case, re-implement splitColorAlpha, rgba and mixColor on it and move them there. Move mulberry32 to generators/random.ts and delete generators/colorUtils.ts. Normalize every stored colour with toStoredHexColor in documentNormalizer.
- Correction: Two parsers with different accepted forms and fallbacks exist; the schema takes any string. The text-stroke example is wrong: SVG takes stroke colour from textStrokeOf too (svgText.ts:114, 353, 542, 644), so canvas and SVG agree. No canvas/SVG mismatch from this pair was established.

#### `LAY/STRUCT-1` rendering/ layout is historical: four concerns sit flat, and geometry/ holds a minority of the geometry

- structure, medium, effort M, not second-checked
- Files: `src/editor/rendering/interactionSession.ts`, `src/editor/rendering/textLineBreaking.ts`, `src/editor/rendering/imagePresentation.ts`, `src/editor/rendering/geometry/polygonGeometry.ts`, `src/editor/rendering/stage/overlayGeometry.ts`, `src/editor/rendering/interactionGeometry.ts:25`, `src/editor/rendering/transformGeometry.ts:11`, `src/editor/generators/useGeneratorCanvas.ts`
- Evidence: Flat rendering/ holds interaction (12 files), the text engine (9), image helpers (4), DOM utilities and CanvasStage. geometry/ has 4 files while selectionGeometry, transformGeometry, interactionGeometry, imageCropGeometry, groupTransforms, stage/overlayGeometry and stage/viewportMath sit elsewhere. Point is declared twice. stage/ mixes components, filters, viewport and text raster. A React hook lives in generators/.
- Fix: Regroup by concern: rendering/interaction/ (interaction*, snapping, groupTransforms, selectionGeometry, useCropSession, imageCropGeometry), rendering/image/, rendering/stage/{filters,viewport,text,testHarness}/. Fold renderer/ (4 files) into stage/. Move useGeneratorCanvas.ts into rendering/stage. Declare Point and RenderBox once in geometry/.

#### `LAY/STRUCT-2` Keyboard and DOM helpers are split between app/ and rendering/, creating upward imports

- structure, medium, effort S, not second-checked
- Files: `src/app/useKeyHeld.ts:3-5`, `src/app/pointerFocus.ts`, `src/app/shortcutKey.ts`, `src/editor/rendering/domUtils.ts`, `src/editor/rendering/useModifierKeys.ts`, `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `src/app/useEditorShortcuts.ts:9`
- Evidence: useKeyHeld, pointerFocus and shortcutKey live in app/ and are imported downward by rendering/stage/useCanvasViewport and ui/inspector/LayersInspectorTab. domUtils (isEditableTarget) lives in rendering/ and is imported by app/useKeyHeld and app/useEditorShortcuts. The result is an app &lt;-> rendering directory cycle and both documented layer violations.
- Fix: Create src/editor/input/ and move the five files there: useKeyHeld.ts, pointerFocus.ts, shortcutKey.ts, domUtils.ts and useModifierKeys.ts, with their tests. Update the importers. input/ imports nothing from the editor; app, ui and rendering may all import it.

#### `LAY/TOOL-2` e2e/ and playwright.config.ts are never typechecked; lint:e2e-hooks is in no gate; CI runs no e2e

- tooling, medium, effort S, not second-checked
- Files: `tsconfig.app.json:20`, `tsconfig.node.json:9-12`, `tsconfig.test.json:3`, `package.json:11`, `package.json:15`, `scripts/preflight.mjs:19-25`, `.github/workflows/ci.yml:23-26`
- Evidence: The three tsconfigs that typecheck runs include only src, vite.config.ts and eslint.config.js, so 26k lines of specs have no type checking. 'lint:e2e-hooks' is defined, but neither preflight.mjs nor ci.yml calls it. ci.yml runs lint, typecheck and unit tests only, so e2e is enforced solely by a local pre-push hook that --no-verify skips.
- Fix: Add tsconfig.e2e.json (extends tsconfig.app.json; include ['e2e','playwright.config.ts']; types ['node','@playwright/test']) and append 'tsc --noEmit -p tsconfig.e2e.json' to typecheck. Add a 'npm run lint:e2e-hooks' step to preflight.mjs and ci.yml. Decide whether CI should run e2e; if not, say so in CLAUDE.md.

#### `LAY/TOOL-3` tsc -b emits vite.config.js beside the source, and Vite prefers it over vite.config.ts

- tooling, low, effort S, not second-checked
- Files: `tsconfig.json:21-25`, `tsconfig.node.json:3`, `vite.config.js:1`, `.gitignore:11-13`, `node_modules/vite/dist/node/chunks/logger.js:152-155`, `tsconfig.app.json:2-19`
- Evidence: tsconfig.node.json is composite with no outDir and tsconfig.json references it. This checkout holds untracked vite.config.js, vite.config.d.ts and two .tsbuildinfo files, hidden by .gitignore's *.js. Vite's lookup tries vite.config.js first, so a stale emitted copy silently overrides later edits to vite.config.ts. tsconfig.json and tsconfig.app.json repeat the same compilerOptions.
- Fix: In tsconfig.node.json replace composite with "noEmit": true and delete the references block from tsconfig.json. Make tsconfig.app.json extend ./tsconfig.json and keep only its exclude. Delete the four emitted files locally. Narrow .gitignore's *.js and *.d.ts to the paths that need them.

#### `LAY/STRUCT-3` Stray files, two-line modules and partial barrels

- simplification, low, effort S, not second-checked
- Files: `poc/MIGRATION_PLAN.md:1`, `src/editor/rendering/noop.ts:2`, `src/editor/rendering/CanvasStage.tsx:7-8`, `src/editor/fonts/index.ts:1-20`, `src/editor/ui/inspector/inspectorControls.tsx:1-13`, `src/editor/ui/colors.ts:57`, `src/editor/ui/ColorPickerControl.tsx:15`, `src/editor/ui/PropertiesPanel.tsx:9-10`, `src/App.tsx`
- Evidence: poc/ is the Konva-to-Pixi plan, finished in #82. noop.ts is 2 lines with one importer. CanvasStage has an empty import. fonts/index.ts re-exports 3 of 10 modules: 11 imports use the barrel, 9 bypass it. ui/colors.ts re-exports color/hexColor. ColorPickerControl imports '../ui/colors' from inside ui/. src/App.tsx sits beside src/app/.
- Fix: Delete poc/, noop.ts (inline () => {} in CanvasStage) and the empty import. Delete fonts/index.ts, inspectorControls.tsx and the re-exports in ui/colors.ts:57 and PropertiesPanel.tsx:9-10, and import from the owning files. Move App.tsx and bootstrapShell.ts into src/app/.

### MOD: Data model, reducer and store

**Assessment.** Grade: B-. Scope read in full: documentTypes/Schema/Normalizer/Defaults/Codec/Comparison, sceneGraph, polygonVertices, favoriteLibrary, all of core, store.ts, useHistoryInteraction, generators/index plus three generators and every field list, color/hexColor. Not covered: richText.ts, itemStyleScale.ts, most generator draw bodies; tests were skimmed by name only (three read), so I give no verdict on misleading tests. Nothing was run.

Document model: sound shape (discriminated unions, vertices as polygon truth, pure reducer), but every field is declared four times (types, schema, normalizer, defaults) and the schema's output is cast to the strict type, so drift is invisible. It has already drifted once (verticalAlign). Keep the hand-written runtime types; infer the file input type from the schema.

Invariants: one normalization path holds (reducer, persistence, import, clipboard and favourites all reach normalizeProjectDocument). Legacy line conversion is in one place. isStraightLine gates hold in scope. "Schema and normalization separate" is half true: ranges live in both, with different failure modes. "State adds no business rules" is violated by nudge, vertex delete and duplicate. "Core depends on document only" is violated by two fonts imports.

Reducer and store: every update is normalized, twice, rebuilding every node. That forces deep equality for undo and defeats render memoisation. Undo, redo and interactions are simple and looked correct. The action set has near-duplicates and dead modes.

sceneGraph owns tree queries and mutations cleanly; no real overlap with groupTransforms beyond "translate an item". Generators' spec and registry earn their keep; bounds are declared three times (schema, spec, draw clamps).

Malformed documents: file import reports the raw Zod message; autosave and favourites are silently deleted.

Beyond the 15 findings: two deep-equal implementations (editorReducer.ts:281, documentComparison.ts:4); four hex parsers with different fallbacks (hexColor.ts, generators/colorUtils.ts, favoritesSort.ts, richText.ts); three stale comments (store.ts:71 and textStyleToggle.ts:35 say bold/italic only; sceneGraph.ts:102 says delete uses resolveActionNodeIds); unexplained "massimo" in comments; unbounded undo history.

**Strengths.**
- Reducer is a pure function over EditorState with small, readable per-family reducers; undo/redo, interaction begin/commit/cancel and transactions are short and well tested (editorReducer.ts:394-485, 637-688).
- Lines as open polygons: legacy conversion really is in one place (documentNormalizer.ts:447-489) and isLineItem/isStraightLine/getItemDisplayKind are small single gates (polygonVertices.ts:25-50).
- Downstream code trusts the normalized model: I found only one re-normalisation outside document (rendering/imageAdjustments.ts:27) and no scattered `?? default` reads of item fields.
- Generator spec/registry is plain data plus two functions (generators/index.ts:55-81); one field list drives the inspector, the normalizer's rounding and parametrised tests.
- Comments explain why, with the failure that motivated each rule (normalizeScale, MAX_CANVAS_DIMENSION, MAX_GENERATOR_COUNT, reconcileFontReferences).
- selectionLock.ts and textStyleToggle.ts show the right pattern for store actions: pure command builders in core, one-line wiring in the store.

**With a free hand.** One lenient Zod schema describes the file, shape only; its inferred type is the normalizer's input. Hand-written runtime types are the normalizer's output. The normalizer is the only place a default or a limit lives, built from a shared base plus one small function per kind, and it returns its input when nothing changes.

The reducer normalizes at the boundaries (load, paste, insert) and only the touched item on update, so untouched nodes keep identity; history is a list of references and undo equality is `===`.

Nothing derived is stored in the document: no zIndex, and font references are computed when saving instead of being reconciled after every action.

One flat action union. The store is `dispatch` plus one-line wrappers; every rule is a pure command builder in core.

Each generator is one spec whose field list carries defaults and bounds; the params schema, clamping and inspector are derived from it.

#### `MOD/ARCH-1` Reducer normalizes the whole document twice per command and rebuilds every node, defeating identity

- architecture, high, effort M, confirmed with corrections
- Files: `src/editor/core/editorReducer.ts:101`, `src/editor/core/editorReducer.ts:232`, `src/editor/core/editorReducer.ts:239`, `src/editor/core/editorReducer.ts:274`, `src/editor/document/documentNormalizer.ts:535`, `src/editor/document/sceneGraph.ts:241`, `src/editor/rendering/stage/PixiItemLayer.tsx:1337`
- Evidence: applyDocumentCommandWithEffects calls normalizeProjectDocument on the incoming document (101) and again on the result (239); load_document a third time (232). Each pass spreads every item, then normalizeLeafZIndices copies every leaf again. So every item is a new object after any edit, memo(PixiItemView) (default comparator, `item` prop) never hits, and undo needs deep `sameValue` (comment at 274-279 admits this).
- Fix: Delete the calls at 101 and 232 (state.document is already normalized). Then make normalizeCanvasNode return its input when the normalized result is deep-equal, and have updateItemNode/updateGroupNode return the same group when no child changed. Add a reducer test: updating item A leaves item B `toBe` identical.
- Correction: Double normalize (triple on load) and full node rebuild are real. But memo(PixiItemView) is defeated independently: buildRenderableCanvasItems (renderAdapter.ts:50) spreads every leaf per document/selection change, so the reducer fix alone restores no memo hits. Severity high is unmeasured; drags use previews, not the reducer.

#### `MOD/ERR-1` A document or favourite that fails schema validation is silently deleted from storage

- error-handling, high, effort M, confirmed by second read
- Files: `src/editor/persistence/canvasPersistenceService.ts:21`, `src/editor/persistence/favoriteLibraryService.ts:116`, `src/editor/persistence/favoriteLibraryService.ts:61`
- Evidence: CanvasPersistenceService.load wraps parseProjectDocument in `catch { await this.store.clear(); return null; }`: any Zod rejection erases the autosaved working copy, with no log or message. FavoriteLibraryService.load does the same for the whole library when one favourite's nodes fail parseCanvasNodes. A test asserts it ('clears invalid persisted payloads instead of throwing').
- Fix: In both catch blocks stop clearing: console.warn the error, leave the stored payload in place (or copy it to a `current-rejected` key) and return null/[] so startup can show 'saved canvas could not be read'. In favourites, parse each favourite in its own try and drop only the bad one. Update the two tests.
- Second read: Both catch blocks clear storage silently; one bad favourite wipes the library. Deliberate and tested: canvas test uses malformed JSON; favourites has a separate test 'clears unsupported favorite node payloads instead of returning partial data'. Library saved versions (library-document:&lt;id>) survive; only the working copy is lost.

#### `MOD/BUG-1` Every scanlines layer is re-rasterized on every document edit

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/document/documentNormalizer.ts:239`, `src/editor/generators/useGeneratorCanvas.ts:32`, `src/editor/document/documentNormalizer.test.ts:765`
- Evidence: normalizeGeneratorParams returns `{ ...params, opacity: clamp }` for every scanlines layer with a numeric opacity, a new object each normalization. useGeneratorCanvas redraws when `prevParamsRef.current !== item.generatorParams`. roundWholeNumberParams' doc says the same object must be returned 'so the layer is not drawn again after every edit'; the identity test covers bands only.
- Fix: At documentNormalizer.ts:239-241 return `params` unchanged when `params.opacity` is already within 0..1; only spread when the clamp changes it. Turn the identity test at documentNormalizer.test.ts:765 into an `it.each(getAllGenerators())` that expects `generatorParams` `toBe` the input for every generator's default params.
- Second read: documentNormalizer.ts:239-240 always spreads scanlines params; identity reaches useGeneratorCanvas unchanged through renderAdapter's shallow spread, so every document command redraws and re-uploads the layer. Other generators keep identity. Only the bands test (line 766-773) asserts toBe.

#### `MOD/BUG-2` Text loaded without verticalAlign keeps it undefined: schema, type and normalizer have drifted

- bug, low, effort S, confirmed by second read
- Files: `src/editor/document/documentSchema.ts:203`, `src/editor/document/documentTypes.ts:121`, `src/editor/document/documentNormalizer.ts:252`, `src/editor/ui/inspector/textInspectorDescriptors.ts:157`
- Evidence: Schema: `verticalAlign: z.enum([...]).optional()`. Type: required `verticalAlign: TextVerticalAlign`. The normalizer's text case (252-283) defaults every other optional field but not this one. Rendering only works because textLineBreaking.ts:260-261 falls through to top; the inspector's getValue returns undefined for such an item. Every other schema-optional field is defaulted; I checked each.
- Fix: Add `verticalAlign: item.verticalAlign ?? 'top'` to the text case of normalizeCanvasItem, and a documentSchema.test case that loads a text item saved without the field and expects 'top'.
- Second read: Schema optional (203), type required (121), text case of normalizeCanvasItem never sets verticalAlign; only documentDefaults sets 'top'. textBlockTop falls through to top; inspector getValue returns undefined. No test loads text without the field (schema test covers 'bottom' only).

#### `MOD/ARCH-2` The lenient schema's output is cast to the strict runtime type, so the compiler cannot see a missing default

- abstraction-leak, medium, effort M, not second-checked
- Files: `src/editor/document/documentSchema.ts:305`, `src/editor/document/documentSchema.ts:341`, `src/editor/document/documentSchema.ts:346`, `src/editor/document/documentFileDto.ts:8`, `src/editor/document/documentNormalizer.ts:250`
- Evidence: `ProjectFileSchema.parse(input) as ProjectFile` and `as CanvasNode[]`; CanvasNodeSchema is `z.ZodTypeAny`. ProjectFileV2 claims every item field is present, yet the parsed value has optional shadow, padding, crop, legacy lines. The normalizer therefore takes `CanvasItem` and still checks `typeof item.stroke === 'string'`, `Array.isArray(item.vertices)`, `item.shadow ?? {}`. BUG-2 is the result.
- Fix: Keep documentTypes.ts as the runtime (output) types. Export `type FileItem = z.infer<typeof CanvasItemSchema>` and a typed recursive FileNode; give CanvasNodeSchema `z.ZodType<FileNode>`. Change normalizeCanvasItem/normalizeCanvasNode to take FileItem/FileNode and return CanvasItem. Remove both casts and LegacyLineCanvasItem. TypeScript then fails on any undefaulted optional field.

#### `MOD/ARCH-3` Value ranges are enforced twice with opposite outcomes: the schema rejects the file, the normalizer clamps

- invariant-violation, medium, effort M, confirmed with corrections
- Files: `src/editor/document/documentSchema.ts:13`, `src/editor/document/documentSchema.ts:17`, `src/editor/document/documentSchema.ts:53`, `src/editor/document/documentSchema.ts:184`, `src/editor/document/imageAdjustments.ts:21`, `src/editor/document/documentNormalizer.ts:199`
- Evidence: Opacity 0..1, brightness 0..200, blur >= 0, generator minimums and more are in the schema and again as clamps in the normalizer. Out of range rejects the whole document (then ERR-1 deletes it). Generator params are the gap: roundWholeNumberParams touches only `integer` fields and skips non-finite values, so nothing guarantees a normalized document passes its own schema. I found no UI path that breaks it today.
- Fix: Make the schema shape-only: drop every .min/.max/.positive/.nonnegative/.int (keep enums, literals, array shapes). In normalizeGeneratorParams clamp every `range` field to finite and to the spec's textMin/textMax, not just integer ones. A document then never fails to open over a number, and each limit has one owner.
- Correction: Duplicate range rules are real: schema rejects what the normalizer would clamp. But ARCHITECTURE.md only says the two are 'separate responsibilities', not shape-only. The generator gap is theoretical: every field's textMin/textMax is at least as tight as its schema bound, so no UI path fails the schema.

#### `MOD/TEST-1` No generic round-trip or idempotence test; a field missing from the schema is stripped silently

- test-gap, medium, effort S, not second-checked
- Files: `src/editor/document/documentSchema.test.ts:17`, `src/editor/document/documentSchema.ts:189`, `src/editor/document/documentNormalizer.test.ts:777`
- Evidence: Zod objects drop unknown keys, so a field added to documentTypes, defaults and normalizer but not to the schema vanishes on every save/load with all tests green. documentSchema.test.ts has 28 hand-written per-field cases; the 'round-trips a valid recursive document' test only compares child ids. No test asserts normalize(normalize(d)) equals normalize(d).
- Fix: Add one parametrised test over createTextItem, createRectangleItem, createEllipseItem, createNgonItem, createPolygonItem, createLineItem, createImageItem and createGeneratorItem for each getAllGenerators() entry, inside a group: `d = normalizeProjectDocument(doc)`; expect `parseProjectDocument(JSON.parse(serializeProjectDocument(d)))` toEqual d, and `normalizeProjectDocument(d)` toEqual d.

#### `MOD/INV-1` "A generator covers the canvas" is half-enforced; consumers compensate for a stored position

- invariant-violation, medium, effort S, confirmed by second read
- Files: `src/editor/document/documentNormalizer.ts:493`, `src/editor/document/sceneGraph.ts:233`, `src/editor/io/svg/documentToSvg.ts:108`, `src/editor/state/store.ts:104`
- Evidence: The normalizer pins a generator's scale to 1 and its size to the canvas but keeps x, y and rotation (493-497). cloneCanvasNode adds 24 to x/y of every non-polygon item, generators included. documentToSvg therefore overrides with `atOrigin = { x: 0, y: 0, rotation: 0 }` ('Duplicate and favorite inserts add one'), and collectNudgeableItems skips generators for the same reason.
- Fix: In the generator case of normalizeCanvasItem set `x: 0, y: 0, rotation: 0`. Then delete the atOrigin override in documentToSvg.ts:108-112 and the generator clause and comment in store.ts collectNudgeableItems. Add a normalizer test: a generator with x 24, rotation 10 comes back at 0, 0, 0.
- Second read: Normalizer keeps generator x/y/rotation (493-497), cloneCanvasNode offsets them, documentToSvg overrides with atOrigin, nudge skips generators. Hit testing, hoverOutline and shadowRotation compensate too. The 'covers the canvas' rule lives in normalizer comments, not ARCHITECTURE.md's invariant list.

#### `MOD/INV-2` store.ts holds business rules (nudge, vertex delete, duplicate); "move an item" is written four times

- invariant-violation, medium, effort M, confirmed by second read
- Files: `src/editor/state/store.ts:109`, `src/editor/state/store.ts:299`, `src/editor/state/store.ts:351`, `src/editor/state/store.ts:376`, `src/editor/document/sceneGraph.ts:223`, `src/editor/rendering/groupTransforms.ts:296`, `src/editor/rendering/interactionGeometry.ts:390`
- Evidence: ARCHITECTURE says state 'must not add duplicate business rules'. nudgeSelectedNodes (lock pinning, polygon-vertex branch), deleteSelectedPolygonVertex and duplicateSelectedNodes (per-parent grouping, insert index) are domain logic inline in the store; the polygon/lock guard is repeated at 357-363 and 380-386. 'Polygons move by vertices, others by x/y' is re-implemented in store.ts:407-419, cloneCanvasNode, buildGroupDragPreviews and the drag preview.
- Fix: Add `translateItem(item, dx, dy)` beside polygonVertices.ts and use it in the four places. Move the three store bodies into core as pure builders returning actions (buildNudgeCommands, buildDeleteVertexCommands, buildDuplicateActions), like selectionLock.ts; the store methods become read state, build, applyTransaction. Move their store.test cases to core tests.
- Second read: store.ts holds nudge, vertex-delete and duplicate logic inline; the polygon/lock guard appears twice (357-363, 380-386). Polygon-vs-x/y translation is written in store.ts:407-419, cloneCanvasNode, buildGroupDragPreviews and solveDragSession. ARCHITECTURE.md line 16 wording matches. Core already has the builder pattern (selectionLock.ts, textStyleToggle.ts).

#### `MOD/DUP-1` normalizeCanvasItem repeats a 14-line base block in 8 cases, including a zIndex clamp that is always overwritten; zIndex itself is derivable

- duplication, medium, effort M, not second-checked
- Files: `src/editor/document/documentNormalizer.ts:256`, `src/editor/document/documentNormalizer.ts:263`, `src/editor/document/documentNormalizer.ts:536`, `src/editor/document/documentCodec.ts:10`, `src/editor/document/documentFileDto.ts:8`, `src/editor/rendering/useCanvasInteractionSession.ts:462`
- Evidence: x, y, rotation, scale, zIndex, locked, lockAspectRatio, hidden, opacity, shadow, blurRadius are spelled out per kind (about 110 of 270 lines). The eight `zIndex: Math.max(0, Math.trunc(...))` lines are dead: normalizeLeafZIndices renumbers every leaf right after. zIndex has three readers, one sorting an already-ordered collectLeafItems result; documentCodec and documentFileDto exist only to strip and re-add it.
- Fix: Step 1: extract `normalizeBaseFields(item)` and spread it in each case, overriding only what differs (polygon/generator scale and rotation); drop the zIndex clamps. Step 2: remove zIndex: order the three readers by document order via collectLeafItems, then delete the field, normalizeLeafZIndices, documentCodec.ts and documentFileDto.ts.

#### `MOD/BUG-3` moveNode can drop the moved node: dissolving the source group also dissolves unrelated single-child groups, including the target

- bug, low, effort S, confirmed by second read
- Files: `src/editor/document/sceneGraph.ts:401`, `src/editor/document/sceneGraph.ts:624`, `src/editor/document/sceneGraph.ts:360`
- Evidence: dissolveGroupIfDeficient promotes the only child of every group it walks past, not just ancestors of the target (401-407). With [G1[a], G2[x, y]], moveNode(x, 'G1') removes x, dissolves G2 and G1, then insertNodesAt finds no G1 and x is gone. removeNodesByIds has the same side effect on any delete. Needs a single-child group, which only a file, paste or favourite can supply.
- Fix: In dissolveGroupIfDeficient only dissolve a non-target group when its children changed (`nextChildren !== node.children` after returning the same array when nothing was found); same in removeNodesByIds. In moveNode return the original `nodes` when the target parent no longer exists after the dissolve. Add a sceneGraph test for the case above.
- Second read: Traced [G1[a], G2[x,y]], moveNode(x,'G1'): dissolveGroupIfDeficient promotes G1's only child, insertNodesAt finds no G1, x is dropped. removeNodesByIds likewise dissolves every single-child group on any delete. Needs a pre-existing single-child group: schema and normalizer allow one, UI grouping needs two nodes. No test covers it.

#### `MOD/BUG-4` updateSelectionItems does nothing when the selection is a group with exactly one leaf

- bug, low, effort S, confirmed by second read
- Files: `src/editor/state/store.ts:146`, `src/editor/state/store.ts:168`
- Evidence: With one leaf, updateSelectionItems resolves `targetItem` but calls updateSelectedItem(changes), which looks the target up again from selectedNodeIds[0]; that is the group, so it returns at `selectedNode.kind === 'group'`. Two or more leaves take the transaction path and work. updateSelectedItem has no caller outside the store.
- Fix: Replace the body after resolveChanges with one path: `get().updateSelectedItems(selectedItems.map((item) => ({ itemId: item.id, changes: resolveChanges(item) })))`. Delete updateSelectedItem from the store and its interface. A one-action transaction records the same single undo step. Add a store test for a single-child group.
- Second read: With selection [group] holding one leaf, updateSelectionItems calls updateSelectedItem, which re-reads selectedNodeIds[0], sees a group and returns. Reachable only with a single-leaf group (file-supplied, as BUG-3). updateSelectedItem has no production caller, but store.test.ts:341 and 922 call it directly.

#### `MOD/BUG-5` N-gons contribute no colour to a favourite's swatch

- bug, low, effort S, confirmed by second read
- Files: `src/editor/document/favoriteLibrary.ts:101`, `src/app/useFavoritesController.ts:69`
- Evidence: summarizeFavoriteNodes switches on 'rectangle', 'ellipse', 'polygon', 'text', 'image'; 'ngon' is absent although it has fill and stroke. A favourite made only of N-gons gets no previewColors, so its stored colour falls back to '#334155'. The test file has no ngon case. The inner `if (item.kind === 'polygon')` at line 95 is always true inside isLineItem.
- Fix: Add `case 'ngon':` to the rectangle/ellipse/polygon group at favoriteLibrary.ts:102-104, merge the identical 'text' case into it, and remove the redundant kind check at line 95. Add a favoriteLibrary.test case expecting an N-gon's fill in previewColors.
- Second read: summarizeFavoriteNodes' switch has no 'ngon' case, so an N-gon-only favourite gets no previewColors and is stored with '#334155'. Test file has no ngon case. isLineItem is a type predicate for kind 'polygon', so the check at line 95 is redundant.

#### `MOD/SIMP-1` Action set has near-duplicates, a two-layer vocabulary, a dual-meaning load_document and dead modes and exports

- dead-code, low, effort M, not second-checked
- Files: `src/editor/document/documentTypes.ts:362`, `src/editor/core/editorActions.ts:24`, `src/editor/core/editorActions.ts:31`, `src/editor/core/editorReducer.ts:321`, `src/editor/core/editorReducer.ts:686`, `src/editor/core/editorReducer.ts:715`, `src/editor/state/store.ts:51`, `src/editor/core/selectors.ts:64`, `src/editor/document/sceneGraph.ts:97`, `src/editor/document/sceneGraph.ts:629`
- Evidence: add_node/insert_nodes, reorder_node/reorder_nodes and clear_selection/select_nodes([]) duplicate each other. Callers wrap commands as `{ family: 'document' as const, command }` 13 times though toEditorAction derives it. load_document resets history alone but is undoable in a transaction. Nothing dispatches reset_editor or passes historyMode 'reset'/'none'. Only tests use applyEditorCommand, ensureFontRegistered, applyDocumentCommand, selectAvailableFonts, selectMissingFontFamilies, getParentNodeId; nothing uses collectSelectableNodeIds or LayerRow.isSelectable.
- Fix: Delete reset_editor, TransactionHistoryMode and its two branches, the unused selectors and sceneGraph exports, and the store re-export; move the three reducer helpers to a test util. Drop reorder_node and clear_selection (callers pass arrays). Let applyTransaction accept EditorCommand[] and wrap internally. Name the undoable replace `replace_document`.

#### `MOD/STRUCT-1` Stated layer rules are broken: core imports fonts, document imports generators and fonts, and two document modules import each other

- structure, low, effort M, not second-checked
- Files: `ARCHITECTURE.md:10`, `src/editor/core/editorReducer.ts:11`, `src/editor/document/documentNormalizer.ts:1`, `src/editor/document/documentDefaults.ts:26`, `src/editor/document/documentDefaults.ts:309`, `src/editor/document/sceneGraph.ts:1`, `src/editor/document/documentTypes.ts:362`
- Evidence: ARCHITECTURE: core 'may depend on document only', yet editorReducer imports fonts/boldWeight and fonts/fontModel. The normalizer imports generators (whose index pulls in all canvas draw code) and generators/colorUtils for a colour split that color/hexColor already does. documentDefaults and sceneGraph import each other, only to re-export createGroupNode. documentTypes.ts hosts EditorCommand, CanvasTool, UploadedFont, GuideLine and SnapRect, none of them document data.
- Fix: Import createGroupNode from sceneGraph and move DUPLICATE_ITEM_OFFSET there, breaking the cycle. Use parseHexColor in the normalizer instead of splitColorAlpha. Move EditorCommand and ReorderMode to core/editorActions.ts, GuideLine and SnapRect to rendering, UploadedFont to fonts. Add fonts, generators, color, io and persistence to ARCHITECTURE's layer list with their allowed imports.

### INT: Canvas interaction

**Assessment.** Grade: C+. The pure maths is good and well tested; the orchestration around it is an accretion.

- "Pure helpers, not hooks": half true. Resolution and commit maths are pure (`resolveInteractionSession`, `buildInteractionCommit`). Deciding which gesture a press starts is not: click-versus-drag thresholds, covered-selection, drill-down double-click, lock gating and marquee creation sit in callbacks, roughly 600 of the hook's 1481 lines. Crop resolution sits in `useCropSession`.
- "CanvasStage is shell-only": true for behaviour, but it bridges to the stage modules with nine `as never` casts.
- State machine: no. The session union is clean, but the hook wraps it in 9 `useRef`, 5 `useState`, 4 `useEffect`, 2 `useEffectEvent`, 40 `useCallback` and 10 `useMemo`. Gesture state is four separate slots, reset by hand in a dozen places each. It can be made much dumber (ARCH-1).
- Duplicated geometry: yes, substantial (DUP-1, DUP-2, SNAP-1).
- Renderer abstraction: one implementation, still described as a Konva replacement. The handle is worth keeping as a small imperative ref (container, export) and `normalizePixiEvent` is a fair 28-line adapter. The optional fields and `getPointerPosition` are not. `renderAdapter.ts` is misnamed: it builds renderables and selectable ids.
- Stale and dead code: Konva-era refs and files, a `pointerSource` threaded through about 20 signatures and never read, a modifier-key hook whose output is always overridden.
- Hot path: snap candidates are rebuilt on every pointer move in several paths.

I found no functional bug.

Not covered: `stage/` internals beyond spot reads for duplicates and types; test bodies (imports and mocks only); `text*` and `image*` modules; `colorAdjustmentMatrix.ts`, `straightAlphaExtract.ts`. Nothing was run.

About 7 further minor findings are unlisted:
- the click threshold is checked in five places;
- `JSON.stringify` is used for geometry equality;
- the solvers take 8 to 11 positional parameters;
- `interactionSession.ts` does five jobs;
- the owned-selection-frame reconstruction (`getRigidTurn`, `awaitsCommit`) is clever;
- item presses are deduplicated by event timestamp;
- `getSnappedRect` allocates and sorts on every move.

**Strengths.**
- InteractionSession is a real discriminated union with pure, well-tested resolve and commit functions (interactionSession.ts:927, 1197); commits write geometry only (getCommitChanges), so effective opacity and groupPath on rendered items never leak into the document.
- Comments explain why, not what: lost-release handling (hook:743-747), click slop (interactionSession.ts:913-918), parallelogram rebuild (groupTransforms.ts:239-251).
- CanvasStage holds no behaviour of its own; viewport maths, scene, test hooks and debug snapshot are separate stage modules as ARCHITECTURE.md requires.
- Layer rule holds in scope: nothing here imports ui or app; the only store access is in CanvasStage.
- Hit testing (interactionHitTesting.ts) is small, pure, and mirrors the Pixi hit areas with stated reasons.
- Edge cases are handled deliberately: gestures write only on release, lost releases cancel cleanly, locked and generator selections are gated at every entry point.

**With a free hand.** One pure gesture machine: `step(state, event, ctx) -> { state, effects }`, where state is a single discriminated union covering idle, pending-click, each drag kind, marquee and the crop sub-states. A hook of about 150 lines feeds it pointer events and runs the effects. I would try pointer capture on the canvas so one event source replaces the window mouse listeners, the inside-stage check and the timestamp dedupe; that needs a spike against Pixi's event system first.

One geometry leaf module (points, rotation, bounds, handle tables) and one snapping module whose candidates are built at press. Stage components consume the session union directly, with no structural re-declarations.

Multi-selection frame rotation would live in the editor session state in core, updated by the reducer on nudge and undo, instead of being reconstructed by rigid-turn detection (`nextOwnedSelectionFrame`, `getRigidTurn`, `awaitsCommit`).

The renderer "abstraction" becomes a plain Pixi handle with two methods.

#### `INT/ARCH-1` Gesture decisions live in the hook as refs and flags, not in one pure step function

- architecture, high, effort L, confirmed by second read
- Files: `src/editor/rendering/useCanvasInteractionSession.ts:164-177`, `src/editor/rendering/useCanvasInteractionSession.ts:668-741`, `src/editor/rendering/useCanvasInteractionSession.ts:1085-1219`, `src/editor/rendering/useCanvasInteractionSession.ts:1261-1411`
- Evidence: Gesture state is four slots (sessionRef, pendingItemGestureRef, pendingMarqueeRef, crop activeInteraction), three mirrored into useState. They are reset by hand: updateSession(null) x13, updateGuides([]) x14, clearPendingItemGesture() x12. handleItemPointerDown and handleStageMouseDown are about 285 lines of pure decision logic in callbacks. The click threshold is rechecked at 645, 681 and 827 as well as in withinClickSlop.
- Fix: Add 'pending-item' and 'pending-marquee' kinds to InteractionSession. Write pure pressItem/pressStage/movePointer/releasePointer(state, input, ctx) returning { session, effects[] } in a new interactionMachine.ts (effects: select, toggle, update, add, setTool, guides). The hook keeps one ref and one state and runs the effects. Unit-test the machine directly.
- Second read: Counts verified (13/14/12); threshold re-derived at 645/681/827; handlers are 135+151 lines including dependency arrays. ARCHITECTURE.md:122 backs it. Caveats: two more gesture refs exist (lastHandledItemPointerEventRef, lastStageDescendantClickRef), and pickup-drag holds a pending gesture and a session at once (1186-1196), so 'pending-item' is not a drop-in kind.

#### `INT/TYPE-1` Session types are erased at the stage boundary with `as never`

- abstraction-leak, medium, effort M, not second-checked
- Files: `src/editor/rendering/CanvasStage.tsx:229`, `src/editor/rendering/CanvasStage.tsx:329`, `src/editor/rendering/CanvasStage.tsx:349`, `src/editor/rendering/CanvasStage.tsx:395`, `src/editor/rendering/stage/stageDerived.ts:128-139`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:129`, `src/editor/rendering/stage/PixiCanvasScene.tsx:118`, `src/editor/rendering/stage/CanvasTestHooks.tsx:73`
- Evidence: CanvasStage passes `session as never` five times and `cropSession as never` four times. Each stage module redeclares its own all-optional structural shape (`{ kind: string; handle?: string; previewItems?: ... }`) instead of importing InteractionSession. A renamed or removed session field therefore compiles everywhere and fails only at runtime.
- Fix: Type the `session` and `cropSession` params of buildStageDerivedState, PixiCanvasScene, CanvasTestHooks and useCanvasDebugSnapshot as `InteractionSession | null` and `ImageCropSessionState | null`. Narrow by `session.kind` inside them. Delete every `as never` and the `selectedNode as Parameters<...>` cast in CanvasStage.tsx.

#### `INT/DEAD-1` pointerSource / PointerGestureSource is threaded everywhere and never read

- dead-code, medium, effort S, not second-checked
- Files: `src/editor/rendering/interactionSession.ts:46`, `src/editor/rendering/interactionSession.ts:65`, `src/editor/rendering/interactionSession.ts:629-860`, `src/editor/rendering/useCanvasInteractionSession.ts:784-788`, `src/editor/rendering/useCropSession.ts:245-331`, `src/editor/rendering/stage/PixiImageCropOverlay.tsx:176`
- Evidence: Nine session factories store `pointerSource`, and about 20 hook and crop signatures take `source = 'stage'`. No code reads `session.pointerSource`. The only read is the crop interaction's `source === 'overlay'` (hook:785), and every beginCrop* caller passes 'overlay' (PixiImageCropOverlay 176/223/255/296, CanvasTestHooks), so that check is constant.
- Fix: Delete PointerGestureSource, the `pointerSource` field, every `source` parameter and argument, and `source` on CropInteraction. In handleWindowMouseMove, replace shouldUseInsideStageWindowFallback with `Boolean(cropSessionRef.current?.activeInteraction)`. Update test fixtures that set `pointerSource: 'stage'`.

#### `INT/SNAP-1` Two snapping implementations, a double-stored cache, and an optional-cache fallback on every call

- duplication, medium, effort M, not second-checked
- Files: `src/editor/rendering/snapping.ts:30-52`, `src/editor/rendering/snapping.ts:153-162`, `src/editor/rendering/snapping.ts:220-230`, `src/editor/rendering/interactionGeometry.ts:245-297`, `src/editor/rendering/imageCropGeometry.ts:199-206`
- Evidence: SnapCandidateCache holds the same candidates twice (`lines`, and `vertical`/`horizontal`). interactionGeometry has its own buildSnapCandidates (a copy of snapping.ts:44-50) and snapValue. Every snap function takes siblingItems and stageRect plus an optional cache, and rebuilds when it is absent. resizeImageCrop hand-builds `{ lines, vertical: [], horizontal: [] }` to inject lines through the cache parameter.
- Fix: Keep one `SnapCandidates { vertical: number[]; horizontal: number[] }` and one buildSnapCandidates(siblings, stageRect) in snapping.ts. Change signatures to getSnappedRect(rect, candidates, threshold), getResizeSnappedRect(rect, candidates, handle: ResizeHandle, threshold) and snapValue(value, candidates, threshold). Remove the siblingItems/stageRect/optional-cache parameters and interactionGeometry's copy.

#### `INT/DUP-1` Rotation, point-mapping and bounds primitives are implemented two to four times

- duplication, medium, effort M, not second-checked
- Files: `src/editor/rendering/interactionGeometry.ts:95-130`, `src/editor/rendering/interactionGeometry.ts:300-311`, `src/editor/rendering/interactionGeometry.ts:215-228`, `src/editor/rendering/groupTransforms.ts:26-32`, `src/editor/rendering/groupTransforms.ts:80-106`, `src/editor/rendering/selectionGeometry.ts:6-65`, `src/editor/rendering/selectionGeometry.ts:170-183`, `src/editor/rendering/geometry/polygonGeometry.ts:134`
- Evidence: scalePointWithinBounds duplicates scaleRectPoint. stageToOriginLocal/originLocalToStage duplicate stageToLocal/localToStage. rotatePoint duplicates rotateVector. mapPolygonItem's body duplicates withPolygonGeometry. getItemSelectionPoints duplicates getSelectionOutlinePoints. pointInPolygon duplicates pointInPolygonVertices. The min/max bounds block appears three times in selectionGeometry. Point is declared twice (transformGeometry:11, interactionGeometry:25) and SelectionFrame twice (groupTransforms:19, interactionSession:48).
- Fix: Create rendering/geometry/transform2d.ts exporting Point, RenderBox, SelectionFrame, rotatePoint, stageToLocal, localToStage, scaleRectPoint and boundsOfPoints. Delete the groupTransforms and selectionGeometry copies. Use withPolygonGeometry in mapPolygonItem and pointInPolygonVertices in itemIntersectsSelectionRect. Derive getSelectionOutlinePoints from getItemSelectionPoints.

#### `INT/DUP-2` Handle-to-edges logic exists five times, the handle point table four times, the rotate delta three times

- duplication, medium, effort M, not second-checked
- Files: `src/editor/rendering/interactionSession.ts:526-561`, `src/editor/rendering/groupTransforms.ts:142-161`, `src/editor/rendering/groupTransforms.ts:321-338`, `src/editor/rendering/interactionGeometry.ts:563-593`, `src/editor/rendering/imageCropGeometry.ts:153-177`, `src/editor/rendering/interactionGeometry.ts:168-185`, `src/editor/rendering/stage/overlayGeometry.ts:109-126`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:441-458`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:609-626`, `src/editor/rendering/groupTransforms.ts:454-460`, `src/editor/rendering/interactionSession.ts:351-365`
- Evidence: The `if (handle.includes('left')) left = p.x ...` block plus side-handle resets is repeated in getGroupResizeRect, getResizedFrameAxes, getResizedBoundsFromHandle, solveResizeSession and resizeImageCrop. The nine-entry handle table is repeated four times. buildGroupRotatePreviews recomputes rotateGroupPointerDelta inline. Groups snap rotation to 15 degrees relative, single items to 22.5 absolute (interactionGeometry:762); whether that is intended is not stated.
- Fix: Add moveEdgesForHandle(edges, handle: ResizeHandle, point) and handlePointsForBox(width, height, rotateOffset, origin, rotation) to interactionGeometry.ts and call them from all sites. Have buildGroupRotatePreviews take deltaDegrees from rotateGroupPointerDelta. Type `handle` as ResizeHandle in groupTransforms and snapping (currently `string`) and drop the `as ResizeHandle` casts.

#### `INT/MOD-1` useModifierKeys contributes nothing to the interaction hook

- simplification, medium, effort S, not second-checked
- Files: `src/editor/rendering/useCanvasInteractionSession.ts:290`, `src/editor/rendering/useCanvasInteractionSession.ts:771-775`, `src/editor/rendering/useCanvasInteractionSession.ts:857-860`, `src/editor/rendering/useCanvasInteractionSession.ts:1093`, `src/editor/rendering/useCanvasInteractionSession.ts:1435-1439`, `src/editor/rendering/useModifierKeys.ts:44-48`, `src/editor/rendering/useModifierKeys.ts:75-83`
- Evidence: The hook uses only resolveModifierKeys, where overrides win (`overrides.x ?? ref`). Every call site passes the event's own booleans for each field it consumes, so the tracked state is never read. It still adds window capture keydown/keyup listeners and a useState that re-renders the hook on every Shift/Ctrl/Alt press. useModifierKeys.test.tsx asserts exactly this override behaviour.
- Fix: Delete the useModifierKeys call in useCanvasInteractionSession and read event.altKey/ctrlKey/shiftKey directly at the four sites. Remove resolveModifierKeys, modifierKeysRef and the `capture` option from useModifierKeys.ts (useCanvasViewport uses only modifierKeys and onBlur). Rewrite its test accordingly.

#### `INT/MOD-2` Modifiers are smuggled onto sessions through SessionWithModifiers casts

- idiom, medium, effort M, not second-checked
- Files: `src/editor/rendering/interactionSession.ts:172-177`, `src/editor/rendering/interactionSession.ts:189`, `src/editor/rendering/interactionSession.ts:934`, `src/editor/rendering/interactionSession.ts:1270`, `src/editor/rendering/useCanvasInteractionSession.ts:216`, `src/editor/rendering/useCanvasInteractionSession.ts:703-716`, `src/editor/rendering/useCropSession.ts:383-387`
- Evidence: shiftConstrain and scaleContents are not session fields. The hook spreads them into the session and casts `as SessionWithModifiers`; resolve and commit cast back to read them (seven casts). hook:705-713 lists six session kinds to decide whether Ctrl sets snapDisabled, although the unlisted kinds never snap.
- Fix: Change the signature to resolveInteractionSession(session, pointer, modifiers, context) and store `modifiers: { snapDisabled, shiftConstrain, scaleContents }` as a typed field on InteractionSessionBase for the commit. Set snapDisabled from ctrlKey unconditionally. Delete SessionWithModifiers, the top-level snapDisabled field and all casts.

#### `INT/CROP-1` Crop interaction resolution lives in a hook, duplicated per branch and untested

- architecture, medium, effort M, not second-checked
- Files: `src/editor/rendering/useCropSession.ts:333-436`, `src/editor/rendering/useCropSession.ts:102-116`, `src/editor/rendering/imageCropGeometry.ts:90-95`
- Evidence: advanceCropInteractionAtPointer is a 100-line switch inside a useCallback. 'full-resize' and 'full-rotate' differ only in the session field and the guides; 'crop-resize' and 'image-pan' share their tail. No useCropSession test file exists. cropSessionRafRef is only ever null (never assigned a frame id). buildCroppedImagePreviewItem only forwards to buildImagePreviewItem.
- Fix: Add pure resolveCropInteraction(state, pointer, modifiers, { siblings, stageBounds, zoom }) returning { state, guides } in imageCropGeometry.ts, with the two full-image branches merged, and unit-test it. The hook stores its result. Delete cropSessionRafRef with its cleanup effect, and the buildCroppedImagePreviewItem alias.

#### `INT/REND-1` Renderer 'abstraction' has one implementation, a redundant method and optional fields that are always set

- abstraction-leak, medium, effort S, not second-checked
- Files: `src/editor/rendering/renderer/canvasRendererTypes.ts:1-28`, `src/editor/rendering/renderer/pixiRendererHandle.ts:43-51`, `src/editor/rendering/useCanvasInteractionSession.ts:334-403`, `src/editor/rendering/useCanvasInteractionSession.ts:1262`, `src/editor/rendering/stage/stageHandlers.ts:31-38`
- Evidence: getPointerPosition has one caller (hook:384) and computes what getCanvasPointerFromClient does; its null fallback reads the same canvas, so it cannot succeed. normalizePixiEvent always sets viewportPointer and isCanvasSurface, yet they are typed nullable and optional, producing dead branches (hook:395-402, 1262). The hook inlines `(p - pan) / zoom` three times, though viewportMath.toCanvasPointer exists. Header comments still describe Konva.
- Fix: Keep CanvasRendererHandle as { getContainerElement, exportToDataURL } and delete getPointerPosition and getCurrentPointer. Make viewportPointer non-null and isCanvasSurface required, and remove the fallbacks. Use stage/viewportMath.toCanvasPointer in the hook. Rewrite the canvasRendererTypes.ts comments without Konva.

#### `INT/FALLBACK-1` Optional callbacks and defaults exist only to accommodate a stale test mock

- invariant-violation, medium, effort S, confirmed with corrections
- Files: `src/editor/rendering/useCanvasInteractionSession.ts:72-82`, `src/editor/rendering/useCanvasInteractionSession.ts:628-632`, `src/editor/rendering/useCanvasInteractionSession.ts:1146`, `src/editor/rendering/CanvasStage.tsx:153-162`, `src/editor/rendering/CanvasStage.test.tsx:7-40`, `src/editor/rendering/interactionSession.ts:930`
- Evidence: viewport, onToggleSelectNode, onUpdateItems and onSelectPolygonVertex are optional, with a per-item fallback loop and `onToggleSelectNode &&` guards, yet the sole caller passes all four (CanvasStage.tsx:163-178). CanvasStage defaults five hook results (`renderedSelectedItems = []`, `selectionLocked = false`, ...) that the hook always returns. The mock omits them and still lists registerShapeRef and beginLineHandle. ARCHITECTURE.md forbids optional fallback APIs.
- Fix: Make the four params required. Delete the fallback loop, the guards and the viewport default. Remove the five destructuring defaults. Type the mock with `satisfies ReturnType<typeof useCanvasInteractionSession>`. Make `zoom` required in the resolveInteractionSession and buildInteractionCommit contexts.
- Correction: Optional params, fallback loop, five defaults and ARCHITECTURE.md:128 are real. But the params serve the hook's own tests (createHookParamsBase sets them undefined; tests at 1893/2175 assert the per-item fallback), not the CanvasStage mock. Mock omits 3 of 5 defaulted fields; registerShapeRef is still returned, only beginLineHandle is stale.

#### `INT/KONVA-1` Konva-era leftovers: shape refs, an always-null node in the debug snapshot, transformMode.ts

- dead-code, medium, effort S, not second-checked
- Files: `src/editor/rendering/useCanvasInteractionSession.ts:164`, `src/editor/rendering/useCanvasInteractionSession.ts:1035-1043`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:119-125`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:258-266`, `src/editor/rendering/transformMode.ts:1-3`, `src/editor/rendering/snapping.ts:85`, `src/editor/rendering/CanvasStage.test.tsx:1`
- Evidence: registerShapeRef is returned by the hook and called nowhere, so shapeRefs stays empty and selectedNode is always null. The debug snapshot still types it as a Konva node (`x()`, `rotation()`, `scaleX()`). transformMode.ts (shouldApplyLiveTransform, 'rotater' anchor) is imported only by its own test. getResizeSnapKeys takes `activeAnchor: string | null | undefined`. CanvasStage.test.tsx says it mocks Konva.
- Fix: Delete shapeRefs, registerShapeRef and selectedNode from the hook, CanvasStage and useCanvasDebugSnapshot (including the `node` field, after checking no e2e spec reads it). Delete transformMode.ts and its test. Rename activeAnchor to `handle: ResizeHandle`. Fix the test header comment and mock.

#### `INT/PERF-1` Snap candidate cache is rebuilt on every pointer move in several paths

- invariant-violation, low, effort S, confirmed with corrections
- Files: `src/editor/rendering/interactionSession.ts:862-874`, `src/editor/rendering/interactionSession.ts:935`, `src/editor/rendering/interactionSession.ts:1018`, `src/editor/rendering/interactionSession.ts:1146-1154`, `src/editor/rendering/interactionSession.ts:1182-1193`, `src/editor/rendering/useCropSession.ts:383-387`, `src/editor/rendering/imageCropGeometry.ts:189`, `src/editor/rendering/imageCropGeometry.ts:297`
- Evidence: resolveInteractionSession calls getOrBuildCache before the switch for every kind. Rotate, group-rotate, snap-disabled create, and snap-disabled or rotated group-resize return without storing snapCache, so an unused cache (AABB plus six lines per sibling) is built on each move. Crop full-resize and full-rotate resolve from a base session that is never updated. Both crop solvers build one per move. No test mentions snapCache.
- Fix: Build candidates once in each create*Session (pass stageBounds in) as a required field and delete getOrBuildCache. In useCropSession, build once in beginCrop* and keep it on the interaction. Add a test that spies on the builder and asserts one call per gesture.
- Correction: Rebuild paths verified, plus drag/group-drag inside click slop; crop full-resize/rotate never store the resolved session. Not an ARCHITECTURE.md invariant: only snapping.ts:28 says build once. Crop rebuild is deliberate (imageCropGeometry.ts:293-296 comment; pan mutates cache.lines); resize builds only when upright and snapping. No test mentions snapCache.

#### `INT/STRUCT-1` transformGeometry.ts re-exports for 'backward compatibility' create import cycles and misplace tests

- structure, low, effort S, not second-checked
- Files: `src/editor/rendering/transformGeometry.ts:32-47`, `src/editor/rendering/selectionGeometry.ts:4`, `src/editor/rendering/groupTransforms.ts:8`, `src/editor/rendering/transformGeometry.test.ts:3-15`
- Evidence: transformGeometry re-exports selectionGeometry and groupTransforms, and both import getRenderBox, Point and RenderBox back from it: two import cycles. The re-exports are used by four production files and by transformGeometry.test.ts, whose 21 tests cover the other two modules. ARCHITECTURE.md says not to leave compatibility copies behind.
- Fix: Delete the re-export block. Import from selectionGeometry or groupTransforms directly in useCanvasInteractionSession.ts, interactionSession.ts, useInteractionDerivedState.ts and stage/stageDerived.ts. Move the tests into groupTransforms.test.ts and selectionGeometry.test.ts. If DUP-1 lands, getRenderBox, Point and RenderBox move to the leaf module.

#### `INT/SIMPL-1` Unused exports and small local duplication

- dead-code, low, effort S, not second-checked
- Files: `src/editor/rendering/interactionSession.ts:431-458`, `src/editor/rendering/snapping.ts:111`, `src/editor/rendering/transformGeometry.ts:24`, `src/editor/rendering/groupTransforms.ts:351`, `src/editor/rendering/interactionGeometry.ts:40`, `src/editor/rendering/interactionGeometry.ts:582-593`, `src/editor/rendering/interactionGeometry.ts:971-1006`, `src/editor/rendering/CanvasStage.tsx:449-531`, `src/editor/rendering/useCanvasInteractionSession.ts:1044-1046`
- Evidence: No production caller: getCanvasConstrainedMarqueeRect, intersectRenderBoxes, getItemRect, translateRenderBox, getGroupResizeBounds, InteractionHandle, and the hook's beginDrag (12 test calls) and selectedItemId. getCreatePreview repeats buildCreatedItem's drag branch. CanvasStageDebug relists 36 props and stringifies debugInfo twice. The four ifs at interactionGeometry:582-593 are no-ops. The create-tool union type is spelled out six times.
- Fix: Delete the listed exports and their tests; rewrite the beginDrag tests through handleItemPointerDown. Have buildCreatedItem call getCreatePreview. Export `type CreateTool` once. Reduce CanvasStageDebug to `(props) => useCanvasDebugSnapshot(props)`. Remove the empty import (CanvasStage.tsx:7-8), the duplicate import (hook:4,10), the second lookup (hook:1044) and the no-op ifs.

### STG: Pixi stage and text rendering

**Assessment.** Grade: C+ (pure text modules B+, stage components C, test plumbing D). Paths are relative to the worktree root .

PixiItemLayer.tsx is a behaviour sink: 1,712 lines doing eight jobs (gradient builder, plain-text layers, rich-text fragments, shadow and outline sprites, shape drawing, image content, generator content, pointer routing plus filters), and no unit test imports it. PixiSelectionOverlay is not a sink, but it holds two near-identical 150-line overlays, and handle geometry lives in three places.

Text invariants mostly hold. drawnText, getDrawnFontItem, breakLinesLikePixi and textDecoration.ts are respected, and I found no private wrap logic. Two exceptions: the rich-path gate in textMeasurement.ts omits hasTextDecoration, and wantsVectorOutline reads stroke/strokeWidth itself.

The two text paths are the largest avoidable complexity. The rich path can absorb the plain one once its line alignment matches Pixi's. The shadow/stroke/fill stacking is a symptom of fighting Pixi Text.

Test plumbing is 1.7k lines plus 470 lines of tests for it. It is statically imported, gated only at runtime by ?bb-test=1, and its geometry is computed on every production render. Worse, the DOM hook divs are a parallel input path that takes real presses in e2e.

Idioms: text memoisation is defeated by item identity churn, so every text re-rasterises on any document or selection change. Texture lifetime follows three patterns. Image load failure is silent.

Nothing was run; performance claims come from reading this code and the Pixi and @pixi/react sources.

Not covered: bodies of viewportMath.ts, imagePresentation.ts, imageAdjustments.ts and textShadowCanvas.ts; rasteriseVectorOutline internals; the custom filters; unit-test bodies; e2e specs beyond grep counts.

Unreported, 5 minor: Intl.Segmenter built per graphemes() call; useSvgImageCanvas derives its canvas through effect plus state; captureRenderSnapshot re-registers on every pan/zoom; plain and rich vertical alignment round differently (ceil vs exact); loose structural `session` prop types. Test gap: buildTextLayers, buildRichTextFragments, richTextShadow, textRasterPadding and PixiSelectionOverlay have no unit tests.

**Strengths.**
- The text layout core is pure and injectable: textLineBreaking.ts, richTextLayout.ts, textDecoration.ts, textInkOverhang.ts and textStroke.ts take measurements as parameters and have focused unit tests, including the fuzz comparison against Pixi's own wordWrap.
- One line breaker really is one: plain text, rich text and SVG export all reach breakLinesLikePixi, and I found no private wrap rule in scope.
- Comments explain why, not what: the Pixi quirks behind padding snapping, the stroke offset and the single rich-text shadow are documented where the workaround lives.
- Zoom-dependent filter settings are written by one registered configure function per filter (zoomScaledFilters.ts), which the PNG export reuses instead of rebuilding filters.
- Late-commit hazards of the separate @pixi/react root are handled deliberately and consistently (useLatestCallbacks, readItemPressMode, readHandlesTakePress).
- During a gesture, buildRenderedRenderables keeps object identity for items the session does not touch, so only dragged items re-render.

**With a free hand.** Stop using Pixi Text. The code already owns line breaking, baselines, decorations, shadow compositing and contour outlines, and spends hundreds of lines correcting Pixi's text (padding snapped to 16 texels, half-stroke offsets, baseline shifts, metrics cache clearing, a wordWrap port that must match forever). I would write one pure function, rasteriseTextItem(item, layout, resolution), that draws fragments, strokes, decorations and the shadow into a single 2D canvas, and show it as one sprite per text item, keyed by a content hash. That gives one path for all text, one texture per item, no layer alignment problem, and the same layout object feeding SVG export. Shared text layout would live in editor/text, outside rendering and io. The stage would have one file per item kind. Tests would drive the real canvas only: a lazily loaded harness exposing __BB_TEST__ and reading the Pixi scene, with no DOM hook divs.

#### `STG/ARCH-1` PixiItemLayer.tsx is a behaviour sink with eight unrelated jobs and no unit tests

- architecture, high, effort M, confirmed by second read
- Files: `src/editor/rendering/stage/PixiItemLayer.tsx:118`, `src/editor/rendering/stage/PixiItemLayer.tsx:246`, `src/editor/rendering/stage/PixiItemLayer.tsx:373`, `src/editor/rendering/stage/PixiItemLayer.tsx:853`, `src/editor/rendering/stage/PixiItemLayer.tsx:975`, `src/editor/rendering/stage/PixiItemLayer.tsx:1126`, `src/editor/rendering/stage/PixiItemLayer.tsx:1337`, `src/editor/rendering/stage/PixiItemLayer.tsx:1500`
- Evidence: One file holds buildPixiGradient (118), plain text layers (246-342), rich fragments (373-556), decorations plus shadow and outline sprites (568-738), PixiTextContent (756), shape drawers (853-938), image content (944-1111), generator content (1126), and PixiItemView with pointer routing, blur/shadow filter building and hit areas (1337-1712). Text alone is about 700 lines. No test file imports it.
- Fix: Extract logic first, per ARCHITECTURE.md: stage/pixiGradient.ts; stage/text/plainTextLayers.ts and richTextFragments.ts (unit-test both with a fake measuring context); stage/text/PixiTextContent.tsx (with TextDecorations, RichTextShadow, VectorTextOutline); stage/shapeDrawing.ts; stage/PixiImageContent.tsx; stage/PixiGeneratorContent.tsx; stage/useItemFilters.ts. PixiItemLayer.tsx keeps the layer, PixiItemView and pointer handling (about 350 lines).
- Second read: 1712-line file; declarations sit at the cited lines (gradient 118, text 161-847, shape drawers 853-938, image 944-1111, generator 1126, PixiItemView 1337-1712 with filters and hit areas). No test imports it; textMeasurement.test.ts only names it in a comment. ARCHITECTURE.md:121 and :133 back the fix.

#### `STG/PERF-1` Every text item is laid out and re-rasterised on any document or selection change, and on every frame of its own drag

- idiom, high, effort S, confirmed by second read
- Files: `src/editor/rendering/renderAdapter.ts:50`, `src/editor/rendering/useInteractionDerivedState.ts:38`, `src/editor/rendering/stage/PixiItemLayer.tsx:756`, `src/editor/rendering/stage/PixiItemLayer.tsx:258`, `src/editor/rendering/stage/PixiItemLayer.tsx:693`
- Evidence: buildRenderableCanvasItems spreads every item into a new object whenever document or selectedNodeIds change. memo(PixiTextContent) compares `item` by identity, so all texts re-render and build new style objects. @pixi/react compares object props by reference and Pixi's Text.style setter builds a new TextStyle, hence a new texture. A dragged text's preview item changes each frame though x/y/rotation sit on the parent container.
- Fix: Give PixiTextContent a comparator: memo(PixiTextContent, (a, b) => a.zoom === b.zoom && a.devicePixelRatio === b.devicePixelRatio && textContentKey(a.item) === textContentKey(b.item)), where textContentKey is the position-stripped JSON already built at PixiItemLayer.tsx:693. Then drop that itemKey and the JSON.stringify/parse round trip in RichTextShadow (646-649). Optionally reuse renderables per source item via a WeakMap in renderAdapter.ts.
- Second read: renderAdapter.ts:50 spreads every item; memo deps are [document, selectedNodeIds]. memo(PixiTextContent) has no comparator and builds fresh style objects. @pixi/react isEqual compares objects by reference; Pixi 8.17.1 styleKey is uid-tick, so a new TextStyle means a new texture. Drag previews replace the dragged item each frame.

#### `STG/TEST-1` DOM test-hook divs are a second input path that takes real presses in e2e and feeds the render snapshot

- misleading-test, high, effort L, confirmed by second read
- Files: `src/editor/rendering/stage/CanvasTestHooks.tsx:275`, `src/editor/rendering/stage/CanvasTestHooks.tsx:310`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:397`, `src/editor/rendering/CanvasStage.test.tsx:287`, `src/editor/rendering/stage/canvasTestApi.ts:635`, `e2e/editor.click-thresholds.spec.ts:19`
- Evidence: With ?bb-test=1, invisible pointer-events:auto divs cover the selected item and its handles and call handleItemPointerDown/beginResize directly, with their own pan rule (button 1 or spacebar; no Hand/Zoom tool check, no freeCore). 11 of 20 specs using page.mouse never disable them. captureRenderSnapshot reports hasShapeHandles/groupOverlay from these divs, not from Pixi. Six CanvasStage tests assert hook routing.
- Fix: Delete the interactive divs in CanvasTestHooks.tsx. Port the roughly 40 e2e references to canvas-shape-handle/group-*/crop-* test ids to __BB_TEST__.dragHandle or real mouse input. Make beginGroupHandleDrag dispatch pointer events like dragHandle does, instead of calling begin* directly. Have captureRenderSnapshot read the Pixi scene by container label through stageRef. Replace the six hook tests with tests of PixiSelectionOverlay's handlers.
- Second read: CanvasTestHooks.tsx divs are pointer-events:auto, call begin*/handleItemPointerDown directly, pan only on button 1 or spacebar (real path uses readItemPressMode/readHandlesTakePress). 11 of 20 page.mouse specs never call setCanvasTestHooksEnabled. Snapshot queries the hook divs; beginGroupHandleDrag calls begin* directly; six CanvasStage tests (287-461) assert hook routing; 40 e2e references.

#### `STG/TEST-2` 1.7k lines of test/debug plumbing ship in the production bundle and their geometry is computed on every render

- structure, medium, effort M, not second-checked
- Files: `src/editor/rendering/CanvasStage.tsx:12`, `src/editor/rendering/CanvasStage.tsx:208`, `src/editor/rendering/CanvasStage.tsx:229`, `src/editor/rendering/stage/stageDerived.ts:151`, `src/app/editorRuntimeFlags.ts:21`, `vite.config.ts:4`
- Evidence: CanvasStage statically imports CanvasTestHooks and useCanvasDebugSnapshot. The only gate is a runtime check for `?bb-test=1`, which also works on the deployed site; vite.config.ts strips nothing. buildStageDerivedState returns 12 values on every render, of which the scene uses 2 (groupOverlayFrame, showGroupInteractionHooks). CanvasStage casts session/cropSession `as never` eight times to feed loosely typed props.
- Fix: Move CanvasStageDebug, CanvasTestHooks and the ten test-only outputs of buildStageDerivedState into one stage/CanvasTestHarness.tsx loaded with React.lazy(() => import(...)) only when the flag is set. Keep a small production function returning groupOverlayFrame. Type session/cropSession props with InteractionSession and the crop session type, and delete the `as never` casts and the lastTestHookEvent state.

#### `STG/ARCH-2` Two complete text rendering paths; the plain one exists only to let Pixi wrap, and forces a port that must equal Pixi

- simplification, medium, effort L, not second-checked
- Files: `src/editor/rendering/stage/PixiItemLayer.tsx:246`, `src/editor/rendering/stage/PixiItemLayer.tsx:373`, `src/editor/rendering/stage/PixiItemLayer.tsx:793`, `src/editor/rendering/textMeasurement.ts:189`, `ARCHITECTURE.md:53`, `ARCHITECTURE.md:61`
- Evidence: buildTextLayers lets Pixi wrap and stacks one to three Pixi texts. buildRichTextFragments lays out with our breaker and draws per-fragment texts, a shadow sprite and decoration rectangles. Plain text is wrapped twice: our port for height (255), Pixi for drawing. The port must match Pixi's wordWrap forever (fuzz test). Cost of rich-only: one Pixi text per line; lines align by advance, not max(advance, ink).
- Fix: Step 1: in richTextLayout.ts toLine, align lines by max(advance, ink) as Pixi does, and prove untagged documents render identically with the Export > PNG diff. Step 2: send all text through buildRichTextFragments; delete buildTextLayers, the plain branch at PixiItemLayer.tsx:798, textMeasurement.ts:189 and svgText.ts:68, and the Pixi-equivalence constraint in ARCHITECTURE.md:49-53.

#### `STG/TEST-3` Production text measurement sniffs for jsdom and returns a differently shaped estimate that unit tests then assert

- misleading-test, medium, effort S, confirmed with corrections
- Files: `src/editor/rendering/textMeasurement.ts:164`, `src/editor/rendering/textMeasurement.ts:184`, `src/editor/rendering/textBaseline.ts:76`, `src/editor/rendering/stage/textRasterPadding.ts:27`, `src/test/setup.ts:84`
- Evidence: Three modules repeat the same UA regex for jsdom and each keeps its own 2D context. textMeasurement.ts creates a new canvas on every call (168), once per plain text item per render. Without a context it returns Math.max(item.height, estimate) (184); with one, Math.ceil(padding + lines*lineHeight) (193). jsdom tests of auto-height exercise only the estimate. setup.ts already stubs getContext to null, making the sniff redundant.
- Fix: Create rendering/textMeasuringContext.ts with one cached getTextMeasuringContext() and use it in textMeasurement.ts, textBaseline.ts and textRasterPadding.ts; delete the three isJsdom checks. Give measureWordWrappedTextBlockHeight an optional `measure` parameter so unit tests inject a deterministic fake (as src/test/svgExportFakes.ts does), and make the no-context branch return the same formula without the item.height floor.
- Correction: Three sniffs and the differently shaped fallback (184 vs 193) are real. But tests are not estimate-only: five textMeasurement tests fake navigator and createElement to reach the canvas path. textMeasurement.ts caches no context (new canvas per call). getTextMeasuringContext already exists, exported from stage/textRasterPadding.ts:24.

#### `STG/INV-1` Two documented text gates are bypassed: rich-path gate in height measurement, textStrokeOf in wantsVectorOutline

- invariant-violation, medium, effort S, confirmed with corrections
- Files: `src/editor/rendering/textMeasurement.ts:189`, `src/editor/rendering/stage/PixiItemLayer.tsx:795`, `src/editor/rendering/stage/vectorTextOutline.ts:112`, `src/editor/rendering/textStroke.ts:32`, `ARCHITECTURE.md:56`, `ARCHITECTURE.md:64`
- Evidence: ARCHITECTURE.md:56 makes `hasMarkup || hasTextDecoration(item)` the gate. PixiItemLayer.tsx:795 and svgText.ts:68 spell it out, but textMeasurement.ts:189 tests hasMarkup alone, so an underlined untagged item is measured on the plain path and drawn on the rich one. wantsVectorOutline reads item.strokeWidth/item.stroke with its own predicate (toSvgPaint alpha, no finite check) although textStrokeOf is declared the only gate.
- Fix: Add `takesRichTextPath(item, rich)` beside hasTextDecoration in textDecoration.ts and call it at PixiItemLayer.tsx:795, textMeasurement.ts:189 and io/svg/svgText.ts:68. Replace vectorTextOutline.ts:112 with `if (!textStrokeOf(item)) return false;`. Add a unit test that an item with underline and no tags gets the same line count from both callers.
- Correction: Both bypasses exist as quoted (textMeasurement.ts:189 hasMarkup alone; vectorTextOutline.ts:112 own predicate). Neither changes behaviour today: both layouts break via breakLinesLikePixi plus withBlankLastParagraph, so line counts match untagged; PixiItemLayer.tsx:804-807 re-gates the vector outline on textStrokeOf. Low severity, consistency only.

#### `STG/DUP-1` Transform-box overlay implemented twice, and handle geometry and its constants kept in three places

- duplication, medium, effort M, not second-checked
- Files: `src/editor/rendering/stage/PixiSelectionOverlay.tsx:409`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:565`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:42`, `src/editor/rendering/stage/overlayGeometry.ts:15`, `src/editor/rendering/stage/overlayGeometry.ts:95`, `src/editor/rendering/stage/stageDerived.ts:204`
- Evidence: GroupSelectionOverlay (409-561) and ShapeSelectionOverlay (565-732) repeat handlePoints, freeCore, outline, rotation line, handleEntries and the mouse-down map, differing only in centre vs corner origin and which begin* they call. ShapeSelectionOverlay recomputes inline what getShapeOverlayHandlePoints computes; the test API and crop overlay use the latter. BASE_HANDLE_RADIUS, stroke widths and rotate offset 50 are declared in both files.
- Fix: Write one TransformBoxOverlay({ frame: {x, y, width, height, rotation}, zoom, outlineOnly, onResize(handle, pointer), onRotate(pointer) }) fed by a single overlayGeometry function that returns handle points for a frame; make getShapeOverlayHandlePoints and stageDerived's group points call it. Use it for both shape and group selection. Delete the duplicate constants from PixiSelectionOverlay.tsx:42-47.

#### `STG/ARCH-3` Rendering layer imports app and state, and forms a cycle with io/svg

- architecture, medium, effort M, not second-checked
- Files: `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/rendering/CanvasStage.tsx:23`, `src/editor/rendering/stage/vectorTextOutline.ts:45`, `src/editor/rendering/stage/PixiItemLayer.tsx:87`, `src/editor/io/svg/svgText.ts:7`, `ARCHITECTURE.md:19`
- Evidence: ARCHITECTURE.md:19 allows rendering to depend on document and core only, never ui or app. useCanvasViewport imports app/useKeyHeld; CanvasStage imports state/store. vectorTextOutline.ts imports eight io/svg modules (svgText, fontOutlineProvider, browserSvgExport and others), while io/svg imports rendering's textMeasurement, textLineBreaking, richTextLayout, textDecoration, textStroke, graphemes and textBaseline: a two-way dependency that puts the SVG text exporter on the canvas render path.
- Fix: Move the pure text modules shared by canvas and export (textLineBreaking, richTextLayout, textMeasurement, textDecoration, textStroke, textBaseline, textInkOverhang, graphemes) to src/editor/text/, importable by rendering and io. Move useKeyHeld into rendering. Either pass store values into CanvasStage as props or amend ARCHITECTURE.md to allow rendering to read state. Document io and fonts in the layer list.

#### `STG/BUG-1` Crop mode commits on any two presses within 400 ms, including two quick pan drags

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/stage/PixiImageCropOverlay.tsx:148`, `src/editor/rendering/stage/PixiImageCropOverlay.tsx:168`, `src/editor/rendering/stage/itemDoubleClick.ts:1`
- Evidence: handlePanMouseDown records Date.now() on every left press and calls commitCropSession when the next press comes under 400 ms later. It checks neither position nor whether the first press became a drag, so two fast pan nudges, or presses on different spots, end the crop. Read from the code, not reproduced. Items use a separate, stricter pairing (isItemDoubleClick, itemPressBecameDrag).
- Fix: In PixiImageCropOverlay.tsx replace lastClickRef: useRef(0) with an ItemPress record and use isItemDoubleClick/itemPressBecameDrag from stage/itemDoubleClick.ts (same press-serial and movement rules as PixiItemLayer.tsx:1261-1284). Extract that pairing into a small usePressPairing hook shared by both. Add a unit test: press, drag, press within 400 ms must not commit.
- Second read: PixiImageCropOverlay.tsx:148-176: lastClickRef is a bare timestamp set on every left press before beginCropPan; the next press under 400 ms calls commitCropSession. No position, press-serial or drag check and no pointermove invalidation, unlike itemDoubleClick.ts. Not reproduced at runtime; no unit test covers the overlay.

#### `STG/BUG-2` An image being cropped ignores zoom and tracked device pixel ratio

- bug, low, effort S, confirmed by second read
- Files: `src/editor/rendering/stage/PixiImageCropOverlay.tsx:109`, `src/editor/rendering/stage/PixiImageCropOverlay.tsx:120`, `src/editor/rendering/stage/PixiItemLayer.tsx:977`, `src/editor/rendering/stage/svgRasterScale.ts:26`
- Evidence: PixiImageCropContent renders &lt;PixiImageContent item={...} /> twice without zoom or devicePixelRatio, so they default to 1 and a one-off window read. computeSvgPixelScale multiplies by zoom*devicePixelRatio, so an SVG image is rasterised for 100% while cropping at higher zoom and should look soft until the crop ends; adjustment filters also run at zoom-1 resolution. Not reproduced.
- Fix: Pass rasterZoom and devicePixelRatio from PixiCanvasScene.tsx:500 into PixiImageCropContent and on to both PixiImageContent elements. Then make zoom and devicePixelRatio required props of PixiImageContent (remove the defaults at PixiItemLayer.tsx:977-978) so the compiler catches the next caller that forgets them.
- Second read: PixiImageCropContent takes only fullImageItem and previewItem and renders PixiImageContent twice without zoom or devicePixelRatio (109, 120), so defaults apply (zoom 1; ratio read from window at render, untracked). computeSvgPixelScale and the adjustment filter resolution both scale with zoom, so above 100% crop mode rasterises lower. Low severity, not reproduced.

#### `STG/ERR-1` Image load failure looks like loading forever, and the image cache never evicts

- error-handling, medium, effort M, not second-checked
- Files: `src/editor/rendering/useImageElement.ts:3`, `src/editor/rendering/useImageElement.ts:71`, `src/editor/rendering/stage/PixiItemLayer.tsx:1075`, `src/editor/rendering/stage/PixiItemLayer.tsx:1039`
- Evidence: On error useImageElement sets null, the same value as 'still loading', so PixiImageContent draws its 'Placeholder while loading' indefinitely with no log or message. loadedImageCache is a module Map keyed by the full src string (data URLs) and is cleared only by a test helper. Decoded images, their hidden SVG host nodes and Texture.from's cached textures outlive deleted items and closed documents.
- Fix: Return a status from useImageElement ({ image, status: 'loading' \| 'ready' \| 'error' }), console.warn once on error, and draw a distinct broken-image placeholder in PixiImageContent. Count users per src in the hook; when the last unmounts, delete the cache entry, remove the SVG &lt;img> from the light host and call Texture.from(image).destroy(true).

#### `STG/RES-1` Three different texture-lifetime patterns; gradient textures are built per draw and never destroyed

- idiom, low, effort S, not second-checked
- Files: `src/editor/rendering/stage/PixiItemLayer.tsx:617`, `src/editor/rendering/stage/PixiItemLayer.tsx:1046`, `src/editor/rendering/stage/PixiItemLayer.tsx:1154`, `src/editor/rendering/stage/PixiItemLayer.tsx:148`, `src/editor/rendering/stage/PixiItemLayer.tsx:596`
- Evidence: Shadow and outline sprites use useDestroyedWhenUnused (deferred destroy); SVG and generator textures are destroyed straight in effect cleanup, the case that hook's comment calls unsafe. buildPixiGradient calls grad.buildGradient() (a new canvas texture) on every shape draw, every text render and every fragment, although its own comment says text never uses the texture; nothing calls destroy. TextDecorations passes a new draw closure each render.
- Fix: Use useDestroyedWhenUnused for the SVG and generator textures too (one pattern). In buildPixiGradient take a `forText` flag and skip buildGradient()/transform for text. Cache shape gradients by (fill, secondaryFill, angle, width, height) in a small Map, or destroy the previous gradient when a Graphics is redrawn. Wrap TextDecorations' draw in useCallback.

#### `STG/DEAD-1` Dead code and Konva-era leftovers in stage modules

- dead-code, low, effort S, not second-checked
- Files: `src/editor/rendering/stage/itemPointerHandlers.ts:11`, `src/editor/rendering/stage/overlayGeometry.ts:47`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:69`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:119`, `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:215`, `src/editor/rendering/CanvasStage.tsx:7`, `src/editor/rendering/CanvasStage.tsx:530`, `src/editor/rendering/stage/PixiImageCropOverlay.tsx:317`
- Evidence: createItemPointerDownHandler has no importer. getCanvasOverlayMetrics returns guideDash, selectionDash, guideStrokeWidth, handleRadius and two lineSelection widths that nothing reads. HANDLE_CURSORS has unused 'start'/'end'. The debug snapshot keeps a Konva-shaped selectedNode (rotation(), scaleX()), activeAnchor duplicating sessionHandle, anchorClientRects, and a second identical &lt;pre> ('selected-item-debug'); _heldModifiers and lastTestHookEvent have no e2e reader. CanvasStage.tsx:7-8 is an empty import. 'blue dashed' outline is drawn solid.
- Fix: Delete stage/itemPointerHandlers.ts, the unused metrics and BASE_*_DASH constants in overlayGeometry.ts, the 'start'/'end' cursor entries, the empty import, and the selectedNode/activeAnchor/anchorClientRects/handles fields with their feeders (shapeRefs/registerShapeRef in useCanvasInteractionSession.ts:1035-1043). Drop the duplicate &lt;pre> and fix CanvasStage.test.tsx:1 ('mocks Konva') and the 'dashed' comment.

#### `STG/DOC-1` ARCHITECTURE.md's rich-text shadow description contradicts the code; module headers lag behind text decoration

- docs, low, effort S, not second-checked
- Files: `ARCHITECTURE.md:59`, `ARCHITECTURE.md:61`, `ARCHITECTURE.md:78`, `ARCHITECTURE.md:18`, `src/editor/rendering/stage/richTextShadow.ts:9`, `src/editor/rendering/stage/PixiItemLayer.tsx:364`, `src/editor/rendering/richTextLayout.ts:6`
- Evidence: ARCHITECTURE.md:59 says a drop shadow is a second Pixi text per fragment, :61 counts three textures per fragment, and :78 lists one shadow per fragment as a known limit. The code casts one shadow image from all fragments (richTextShadow.ts:9-20, PixiItemLayer.tsx:364-367). Lines 18 and 127 still say Konva. richTextLayout.ts:6 says untagged text is not laid out there, but underlined untagged text is.
- Fix: Rewrite ARCHITECTURE.md:59, 61 and 78 to describe the single shadow sprite (richTextShadow.ts) and remove the per-fragment shadow limit. Replace 'Konva' with 'Pixi' at lines 18 and 127. Update the header of richTextLayout.ts and the comment at textMeasurement.ts:84-86 to say text with an underline or strikethrough also takes this path.

### IO: SVG export, file IO and fonts

**Assessment.** Grade: B-. Careful, measured, heavily commented and well unit-tested code, but far from "caveman dumb": SVG text export is a second text renderer, and the layering around it is tangled.

Shared vs parallel. Genuinely shared with rendering/ (same functions): line breaking, rich-text layout, block/line alignment, decorations, first baseline, textStrokeOf, canvas font declaration, bold-weight resolution, drawnText, gradient endpoints, n-gon/polygon geometry, image presentation, colour matrices, generator draw. Parallel, kept in step by hand: glyph positions (kernedOffsets vs Pixi), drawnLine, the GSUB port vs the browser's HarfBuzz, faked bold/italic constants, blur/shadow sigmas (guarded by an e2e spec), the bold-outline cut (SVG mask vs canvas destination-out), stroke/shadow gates, see-through test, font-outline resolution. Direction: io imports 14 rendering modules and rendering/stage imports 10 things from io/svg: a cycle.

glyphSubstitution.ts is a HarfBuzz GSUB port (lookup types 1-8, flags, GDEF, script/language). opentype.js's own substitution is too partial to replace it. 91 unit cases: hand-made tables plus about 10 of 210 bundled fonts, one e2e; no differential test.

onTextOutline is a hack: the canvas runs the string serializer, discards the SVG, and regex-parses path data back.

Fonts: 13 module-level mutable singletons in fonts/, 2 in io/svg, 6 more in vectorTextOutline; invalidation is "clear all on any registration" via import-time subscriptions; fontRegistrations has no reset. browserFontLoader is acceptable. googleFonts is good: key public and restricted, zod-validated, origin pinned, abortable.

Document import does go through schema + normalizer. Error surfacing has three real holes (ERR-1..3). Silent SVG degradation contradicts the block+warn policy (BUG-1).

Not covered: test files beyond skims, Pixi export handle, e2e, fontMenuSections, googleFontSearch details. Nothing was run; bugs are from reading.

Six more low findings omitted: preview cache keeps rejected promises (googleFontPreview.ts:140), immediate revokeObjectURL, generator sized from item box not doc.canvas, fillAttr.startsWith string sniffing (svgText.ts:461), FileReader vs file.text(), pixelRatio param always 1.

**Strengths.**
- documentToSvg is a pure, synchronous serializer with browser work injected (SvgExportDeps); geometry, gradients, colour matrices, line breaking and rich-text layout are the same functions the canvas calls, not copies.
- Measured constants are documented with method, browser versions and the e2e spec that fails on drift (svgPrimitives.ts:34-51, syntheticFontStyle.ts:5-38).
- glyphSubstitution.ts is a disciplined port: defensive table access, HarfBuzz's runaway limits, try/catch fallback to plain glyphs, 91 unit cases including real bundled fonts.
- googleFonts: zod-validated API responses, font files pinned to fonts.gstatic.com, abort handled with a clear point of no return, catalog cache forgets failed requests, per-style failures reported to the caller.
- Project file import goes through ProjectFileSchema then normalizeProjectDocument (documentSchema.ts:340-343, documentCodec.ts:46-51); no bypass found.
- Pure font-name logic (fontModel, fontFamilyGroups, boldWeight, googleFontVariants, missingGoogleFonts) is DOM-free and separately tested.
- outlinePathData replaces a buggy opentype.js serializer with the reason and failure mode written down (glyphOutline.ts:98-116).

**With a free hand.** One `editor/text/` layer that owns everything about a text item that is not Pixi or SVG: line breaking, rich layout, measurement, fonts-as-drawn, and a single `layoutTextGlyphs(item)` returning positioned glyph contours as data. Canvas outline and SVG export would both be thin consumers of that data; neither would import the other. Shaping would come from harfbuzzjs (lazy-loaded WASM) giving glyph ids and positions in one call, replacing the GSUB port, kernedOffsets and the per-script exclusions, and making unsupported text an explicit warning. Font state would be one registry module: an array of registered files, a version number, one parsed-outline cache keyed by file, with caches checking the version instead of subscribing at import time. io/ would shrink to serializers and file read/write with a single download helper and typed, user-worded errors.

#### `IO/IO-1` Canvas gets glyph contours by running the SVG string serializer and regex-parsing its output

- architecture, high, effort M, confirmed by second read
- Files: `src/editor/io/svg/svgText.ts:58`, `src/editor/io/svg/svgText.ts:326`, `src/editor/io/svg/svgExportTypes.ts:179`, `src/editor/rendering/stage/vectorTextOutline.ts:298`, `src/editor/rendering/stage/vectorTextOutline.ts:355`
- Evidence: textOutlineShapes calls textSvg with a fake rasterizer, throwaway defs and warnings arrays, and collects shapes through SvgExportDeps.onTextOutline; the SVG string is discarded. outlineBox then regex-parses shape.d back into numbers for a bounding box. onTextOutline fires only inside strokeElements, so layout is reachable only via the stroke serializer.
- Fix: Split svgText.ts into a layout function returning data (per item: glyph groups with paths, unsmeared paths, bold, area, point bounds, fills, decoration rects) and a serializer that turns that into SVG. vectorTextOutline calls the layout function directly. Delete onTextOutline from SvgExportDeps, the fake rasterizer, and the regex in outlineBox.
- Second read: textOutlineShapes (vectorTextOutline.ts:298) runs textSvg with a stub rasterizer and discards the string; shapes arrive only via onTextOutline, fired only in strokeElements (svgText.ts:341). outlineBox regex-parses shape.d. One detail off: the warnings array is read (non-empty returns null), only defs is throwaway.

#### `IO/IO-2` SVG export silently writes wrong text where the policy is block+warn

- bug, medium, effort M, confirmed by second read
- Files: `src/editor/io/svg/svgTextGlyphs.ts:58`, `src/editor/io/svg/glyphOutline.ts:38`, `src/editor/io/svg/svgText.ts:720`, `src/editor/io/svg/glyphSubstitution.ts:28`, `src/editor/io/svg/exportToSvg.ts:82`, `src/editor/io/svg/glyphSubstitution.ts:1056`
- Evidence: A character neither font has stays in the item's font; charToGlyph then yields .notdef, exported without warning. kernedOffsets places characters left to right in logical order, so RTL text comes out reversed; scripts outside Latin/Cyrillic/Greek/Armenian/Georgian get no shaping. A failed emoji-fallback load is skipped silently. Cursive-GPOS fonts lose all substitutions. Not run; read from code.
- Fix: In the text layout, push an unvectorizable-text warning (new reasons 'missing-glyphs', 'unsupported-script', 'fallback-unavailable') when a drawn character has no glyph in its chosen font, when resolveScripts would return null or the character is RTL, when the fallback fails to load but is needed, and when chainsGlyphs is true and substitutions exist. Add unit tests per reason.
- Second read: All five paths exist with no warning: missing glyphs fall to charToGlyph's .notdef; kernedOffsets is logical-order LTR; unsupported scripts skipped; failed fallback dropped (exportToSvg.ts:82); chainsGlyphs disables substitutions. Script and cursive-GPOS limits are documented deliberate trade-offs. RTL mismatch applies at letterSpacing 0; not run.

#### `IO/IO-3` Font outline loading and resolution implemented twice (export and canvas)

- duplication, medium, effort M, not second-checked
- Files: `src/editor/io/svg/exportToSvg.ts:57`, `src/editor/rendering/stage/vectorTextOutline.ts:195`, `src/editor/rendering/stage/vectorTextOutline.ts:218`, `src/editor/rendering/stage/vectorTextOutline.ts:78`, `src/editor/io/svg/documentFontBytes.ts:42`, `src/editor/io/svg/documentFontBytes.ts:85`
- Evidence: resolveFontOutlines (own font, then fallback when needsFallback) is re-written as peekFontOutlines/requestFontOutlines/ensureRead with its own cache. Export re-fetches and re-parses every font on every export while the canvas keeps parsed fonts. hasFakedBold repeats drawnFontOf, findFontForVariant, syntheticStyle from createDocumentFontLoader. createDocumentFontLoader and createFallbackFontLoader differ only in family and reference check.
- Fix: Create one module (e.g. fontOutlineCache.ts) exposing getOutline(fontFile): Promise and peekOutline(fontFile), keyed by kind+sourceName, plus one resolveDrawnFont(run, registeredFonts) returning {file, synthetic} for own and fallback. Build both exportToSvg's provider and the canvas's peek/request on it; merge the two byte loaders into one function taking the family.

#### `IO/IO-4` SVG export blames 'system fonts' for every failure; warning reason is never read

- bug, medium, effort S, confirmed by second read
- Files: `src/app/useFileIOController.ts:20`, `src/editor/io/svg/svgExportTypes.ts:76`, `src/editor/io/svg/documentFontBytes.ts:70`, `src/editor/io/svg/glyphOutline.ts:24`
- Evidence: formatSvgExportWarnings always says the layers "use system fonts with no embeddable outlines. Switch them to a bundled font". Reasons 'no-bytes' (fetch or IndexedDB failure, swallowed to bytes:null) and 'parse-failed' (opentype.js threw) get the same text. grep finds no reader of warning.reason in src/app or src/editor/ui.
- Fix: In formatSvgExportWarnings group warnings by reason and word each: system-font as now; no-bytes "the font file for X could not be read, try again or re-import it"; parse-failed "the font file for X cannot be converted to outlines". Add a test per reason in the controller test.
- Second read: formatSvgExportWarnings (useFileIOController.ts:20) emits one fixed 'system fonts' sentence. resolveOutline yields 'no-bytes' and 'parse-failed' too, and the loader swallows read errors to bytes:null. The only .reason read in src is svgText.ts:165, which writes it. Controller test covers only 'system-font'.

#### `IO/IO-5` Invalid project file shows a raw Zod JSON dump to the user

- error-handling, medium, effort S, not second-checked
- Files: `src/editor/io/projectFile.ts:20`, `src/editor/document/documentSchema.ts:341`, `src/app/useDocumentLibraryController.ts:383`, `src/editor/io/projectFile.test.ts:9`
- Evidence: readProjectFile lets JSON.parse and ProjectFileSchema.parse throw; the controller shows `Failed to open project: ${error.message}`. Zod 4's ZodError.message is the JSON-stringified issues array, so a wrong JSON file puts a multi-line JSON blob in the error banner. projectFile.test.ts has no failure case; controller tests use mocked messages.
- Fix: In readProjectFile: catch SyntaxError and throw Error('The file is not valid JSON.'); use ProjectFileSchema.safeParse (export a parse-result helper from documentSchema) and throw Error('The file is not a Billboard Builder project (' + first issue path and message + ').'). Add tests for both in projectFile.test.ts.

#### `IO/IO-6` PNG export failure is an unhandled promise rejection, never shown to the user

- error-handling, medium, effort S, not second-checked
- Files: `src/app/useFileIOController.ts:76`, `src/editor/io/exportPng.ts:3`
- Evidence: handleExport does `void downloadCanvasAsPng(...)` with no catch, while the clipboard and SVG handlers beside it wrap the same exportToDataURL call in try/catch and call setErrorMessage. A rejected exportToDataURL leaves the user with no download and no message.
- Fix: Make handleExport async with the same try/catch as handleExportToClipboard: on error setErrorMessage(`Failed to export PNG: ...`), on success clear it; return a boolean. Add a controller test with a rejecting handle.

#### `IO/IO-7` rendering and io/svg import each other; text layout has no home of its own

- structure, medium, effort M, not second-checked
- Files: `src/editor/rendering/stage/vectorTextOutline.ts:45`, `src/editor/rendering/stage/PixiItemLayer.tsx:87`, `src/editor/io/svg/svgText.ts:4`, `src/editor/io/svg/canvasTextMeasurer.ts:4`, `src/editor/document/documentNormalizer.ts:3`, `src/editor/fonts/boldWeight.ts:23`
- Evidence: vectorTextOutline imports 10 symbols from io/svg (browserFontDeps, textSvg, measurer, resolveOutline...), while io/svg imports 14 rendering modules (textLineBreaking, richTextLayout, textMeasurement, textDecoration, textStroke, textBaseline, graphemes, geometry/*). document imports fonts/boldWeight, which imports document/richText. ARCHITECTURE.md allows rendering only document and core, and never mentions io or fonts.
- Fix: Create src/editor/text/ and move the non-Pixi text modules there: from rendering (textLineBreaking, richTextLayout, textMeasurement, textDecoration, textStroke, textBaseline, graphemes) and from io/svg (text layout half of svgText, svgTextGlyphs, glyphOutline, glyphSubstitution, syntheticFontStyle, canvasTextMeasurer, font outline cache). rendering and io/svg both import text; neither imports the other. Record the rule in ARCHITECTURE.md.

#### `IO/IO-8` Production interfaces and code bent around test fakes and jsdom

- simplification, medium, effort M, not second-checked
- Files: `src/editor/io/svg/svgExportTypes.ts:35`, `src/editor/io/svg/svgExportTypes.ts:132`, `src/editor/io/svg/svgText.ts:75`, `src/editor/io/svg/svgTextGlyphs.ts:42`, `src/editor/io/svg/canvasTextMeasurer.ts:48`, `src/editor/fonts/fontStyles.ts:57`, `src/editor/fonts/fontStyles.ts:78`
- Evidence: OutlineFont.substitutions/hasGlyph, TextMeasurer.measureInkWidth/syntheticBoldAdvance/drawsBoldAsRegular and loadFallbackFontBytes are optional "for the test fakes", giving `?? 0`, `?? true`, `?.` branches production never takes. createCanvasTextMeasurer returns `text.length * fontSize * 0.6` without a 2D context; canUseFontVariant returns true when fonts.check is missing; registeredFonts() checks Symbol.iterator.
- Fix: Make those members required in svgExportTypes.ts and ExportToSvgDeps; implement trivial versions in src/test/svgExportFakes.ts. Remove the `??`/`?.` fallbacks in svgText.ts, svgTextGlyphs.ts, syntheticFontStyle.ts:123-125. Throw in createCanvasTextMeasurer when there is no 2D context, and give tests a document.fonts stub with check and an iterator instead of the guards in fontStyles.ts.

#### `IO/FONT-1` Font registry state is spread over ~15 module-level singletons with import-time subscriptions

- simplification, medium, effort M, not second-checked
- Files: `src/editor/fonts/browserFontLoader.ts:16`, `src/editor/fonts/fontRegistrations.ts:19`, `src/editor/fonts/fontStyles.ts:9`, `src/editor/fonts/fontStyles.ts:40`, `src/editor/fonts/fontStyles.ts:83`, `src/editor/fonts/boldWeight.ts:139`, `src/editor/io/svg/canvasTextMeasurer.ts:19`, `src/editor/rendering/stage/vectorTextOutline.ts:140`
- Evidence: The list of fonts is rebuilt on every listRegisteredFonts() by iterating document.fonts through a WeakMap. fontRegistrations holds a listener set and two counter maps with no reset. fontStyles keeps a WeakMap per FontFaceSet plus loadingdone listeners its own comment says never fire for this app, plus a second cache. Four modules subscribe at import time to clear caches.
- Fix: Keep one array and one version counter in fontRegistrations: registerFontFace pushes the UploadedFont and bumps version; listRegisteredFonts returns the array. Caches store the version they were filled at and clear on mismatch (no subscriptions). Delete registeredFontFiles, subscribedFontSets, the loadingdone listeners and the per-FontFaceSet WeakMap. Add _resetFontRegistrations() for tests.

#### `IO/IO-9` Draw gates copied between canvas and export; wantsVectorOutline bypasses textStrokeOf

- invariant-violation, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/stage/vectorTextOutline.ts:112`, `src/editor/io/svg/svgPrimitives.ts:101`, `src/editor/io/svg/documentToSvg.ts:137`, `src/editor/rendering/stage/PixiItemLayer.tsx:862`, `src/editor/io/svg/svgPrimitives.ts:240`, `src/editor/rendering/stage/PixiItemLayer.tsx:165`, `src/editor/io/svg/svgText.ts:335`, `src/editor/io/svg/svgText.ts:73`
- Evidence: ARCHITECTURE says textStrokeOf is the only gate; wantsVectorOutline reads strokeWidth/stroke itself. The shape stroke gate exists four times, the shadow gate three times (SVG tests s.opacity > 0, canvas tests colour alpha times opacity), the see-through fill test twice, and the contentWidth formula five times although textMeasurement.ts:18 has a private getTextContentWidth.
- Fix: Use textStrokeOf in wantsVectorOutline. Add shapeStrokeOf(item) and visibleShadowOf(item) next to textStroke/shadowPaint and call them from PixiItemLayer, strokeAttr, itemInkArea and itemFilterDef. Export getTextContentWidth and hasSeeThroughFill (taking colours) and use them in svgText.ts and PixiItemLayer.tsx:248,386.
- Second read: ARCHITECTURE.md:64 says neither side reads stroke/strokeWidth itself; wantsVectorOutline (vectorTextOutline.ts:112) does. Counts hold: shape stroke gate x4 (PixiItemLayer 862, 929; svgPrimitives 101; documentToSvg 137), shadow gate x3 with differing alpha test, contentWidth x5. Only the text-stroke case breaks a written invariant; the rest is duplication.

#### `IO/IO-10` 1070-line hand port of HarfBuzz GSUB with no check against HarfBuzz itself

- architecture, medium, effort L, not second-checked
- Files: `src/editor/io/svg/glyphSubstitution.ts:13`, `src/editor/io/svg/glyphSubstitution.ts:16`, `src/editor/io/svg/glyphSubstitution.test.ts:1104`, `src/editor/io/svg/svgText.ts:720`
- Evidence: The file ports HarfBuzz's GSUB application over opentype.js tables, with a feature list "measured" on Chromium 145. Tests are hand-built tables plus hand-written expectations for about 10 of 210 bundled fonts. Type 8 is exercised only by Linefont, which createTextSubstitutions then excludes. Positions come separately from n measureText calls per line (kernedOffsets).
- Fix: Cheapest: add harfbuzzjs as a devDependency and a node test that shapes a fixed corpus with every file in src/assets/fonts through both and compares glyph ids. Larger option to decide on: lazy-load harfbuzzjs at export for glyph ids and positions, deleting glyphSubstitution.ts, kernedOffsets and chainsGlyphs, and closing IO-2's script gaps.

#### `IO/IO-11` Item ids from imported files are written into SVG attributes unescaped

- bug, low, effort S, confirmed by second read
- Files: `src/editor/io/svg/svgPrimitives.ts:166`, `src/editor/io/svg/svgPrimitives.ts:191`, `src/editor/io/svg/svgPrimitives.ts:269`, `src/editor/io/svg/svgText.ts:745`, `src/editor/io/svg/documentToSvg.ts:152`, `src/editor/document/documentSchema.ts:171`, `src/editor/document/documentNormalizer.ts:522`
- Evidence: Ids are built as `grad-${item.id}`, `fx-${item.id}`, `adj-${item.id}`, `bold-…`, `outline-…` and interpolated into id="…" and url(#…) with no escaping. The schema accepts any non-empty string as id and the normalizer keeps it, so a hand-edited or crafted project file with a quote or space in an id yields broken or injected SVG markup.
- Fix: Stop deriving SVG ids from item.id: pass a small id generator through documentToSvg (counter per export: `g1`, `f2`, …) and use it in gradientOrSolidFill, pushItemFilter, pushTextFilter, imageShape and the mask ids. Add a documentToSvg test with an item id containing `"` and a space.
- Second read: grad-/fx-/adj-/bold-/outline- ids interpolate item.id raw into id="" and url(#); escapeXml is used only for href. Schema accepts any non-empty string and the normalizer spreads item ids through unchanged (line 522 is the group id). Needs a hand-edited file; app ids are UUIDs.

#### `IO/FONT-2` Dead exports kept alive only by tests, and a half-used barrel

- dead-code, low, effort S, not second-checked
- Files: `src/editor/fonts/fontRegistry.ts:3`, `src/editor/fonts/fontModel.ts:132`, `src/editor/fonts/fontModel.ts:136`, `src/editor/fonts/browserFontLoader.ts:251`, `src/editor/fonts/index.ts:1`, `src/editor/io/svg/svgPrimitives.ts:268`
- Evidence: familySupportsWeight/Style/Variant, fontFamilyFromSourceName, createBundledFont, createUploadedFont and loadFontEntries have no production caller (grep: only index.ts re-exports and test files). fonts/index.ts is imported by 6 files while 45 imports go straight to the modules. itemFilterDef's default '-50%' region and includeShadow default are unreachable: both callers pass inkArea.
- Fix: Delete the seven functions and their tests (point the one persistence test at a literal object). Delete fonts/index.ts and change its 6 importers to direct module paths. Make inkArea required in itemFilterDef and drop the fallback region; replace includeShadow/shadowStdDevFactor with one optional shadowStdDev argument.

#### `IO/FONT-3` Same small knowledge kept in several places

- duplication, low, effort S, not second-checked
- Files: `src/editor/fonts/fontModel.ts:16`, `src/editor/fonts/fontFamilyGroups.ts:27`, `src/editor/fonts/googleFonts/googleFontVariants.ts:30`, `src/editor/io/projectFile.ts:4`, `src/editor/io/svg/downloadSvg.ts:2`, `src/editor/io/exportPng.ts:16`, `src/editor/io/svg/svgColor.ts:10`, `src/editor/rendering/textStroke.ts:37`
- Evidence: Weight words live in three tables that must agree (file-name parser, family-name splitter, Google weight names). The create-anchor-and-click download is written three times. SVG fills parse colours with parseHexColor (3-digit hex becomes black) while the text outline uses generators' splitColorAlpha (3-digit hex expanded), so one export can read the same string two ways.
- Fix: Export WEIGHT_WORDS from fontFamilyGroups and derive fontModel's modifier tokens and a test asserting every googleFontVariants WEIGHT_NAMES value matches it. Add io/download.ts with downloadBlob(blob, name) and use it in all three. Make textStrokeOf use parseHexColor (or delete one parser) so the export has one colour reader.

#### `IO/IO-12` Stale or contradicting comments in io/svg

- docs, low, effort S, not second-checked
- Files: `src/editor/io/svg/svgPrimitives.ts:65`, `src/editor/io/svg/svgPrimitives.ts:202`, `src/editor/io/svg/documentToSvg.ts:55`, `src/editor/io/svg/downloadSvg.ts:1`, `src/editor/io/svg/svgExportTypes.ts:167`, `src/editor/fonts/emojiFallback.ts:160`
- Evidence: svgPrimitives.ts:65 says text "uses a larger sigma than shapes" but the factor is 0.5 against 0.905x+1.5. itemFilterDef's doc says it "skips shadow for text" while text passes includeShadow. serializeLeaf says text and generators "are added in later steps". downloadSvg "mirrors downloadCanvasAsPng" (blob vs data URL). rasterizeGenerator's canvasWidth is passed item.width. "Chromium 156" beside 145 elsewhere.
- Fix: Correct each comment to what the code does: text shadow sigma is half the blur, smaller than a shape's; itemFilterDef handles text shadow via the options; drop the "later steps" sentence and the "mirrors" note; pass doc.canvas width/height to rasterizeGenerator (or rename the parameters); fix the Chromium version.

### APP: App shell and persistence

**Assessment.** Grade: B. Scope: app shell, startup, document library, persistence.

Composition: App.tsx holds little logic but is a relay. useEditorController subscribes to the whole editor store, returns about 50 actions and 26 state fields, and App drills them into Toolbar and PropertiesPanel. useDocumentLibraryController is long but coherent.

Library invariants, checked in code:
- Only writer of the session store and library after startup: true (grep of setState and service calls).
- `current` and `current-library-id` written and cleared in one transaction: true. They are read in two transactions at startup, which only matters with two tabs.
- Exclusive operations: runExclusive resets busy in a finally. Rename, export and preview loading bypass it. "No input while busy" is a pointer overlay plus suspended shortcuts, not `inert`.
- Fonts pruned only when entriesKnown: true. Library read before the editor is shown: true.
- Unsaved changes never dropped without asking: violated at startup when the working copy cannot be read.

Persistence: the service / raw store / IndexedDB helper layering is sensible, but there are four styles. The library handles failures well; the working copy and autosave do not.

Crash handling: there is no error boundary and no window error or unhandledrejection handler.

Shortcuts: one keydown handler (an if-chain, not a table) with sound input-field rules. The other keydown listeners are menu-local. Tool hotkeys are defined twice.

Tests: strong on library flows and startup ordering, thin on failure paths; the fixes below name the tests to add.

Not covered: the three large controller test files beyond titles and samples, useEditorShortcuts.test and useKeyHeld.test bodies, e2e, CSS, and Toolbar/PropertiesPanel internals. Nothing was run; every finding is from reading.

Left out, five low findings: ARCHITECTURE.md's layer list omits persistence/io/fonts and its storage table omits the font store and localStorage keys; IndexedDB stores pretty-printed JSON; app/favoriteLibrary.ts labels items without getItemDisplayKind; latest-ref effects wrap callbacks that are already stable; no navigator.storage.persist().

**Strengths.**
- runEditorStartup (src/app/editorStartup.ts) is a plain dependency-injected function whose ordering is documented step by step and covered by 15 tests, including cancellation and each failure branch.
- Storage writes are atomic where it matters: working copy plus id (indexedDbCanvasStore.ts:35-40) and library entry plus document plus preview (documentLibraryStore.ts:71-85) each go in one transaction.
- The leave flow is well built: runExclusive resets busy in a finally, a failed save calls the switch off, and Save/Discard/Cancel are each tested (useDocumentLibraryController.test.tsx:425-575).
- The library reads defensively without destroying data: an unreadable entry is left out and flips entriesKnown, which gates font pruning (documentLibraryService.ts:92-107, useUploadedFontPersistence.ts:31).
- The 'only writer' claim in ARCHITECTURE.md holds: session setState and library service writes occur only in useDocumentLibraryController.ts and the startup loader.
- Shortcut handling is careful about real-world cases: non-Latin layouts (shortcutKey.ts), text-field undo, active canvas gestures, and modal dialogs.
- Comments explain why rather than what, and the ones read in scope matched the code.

**With a free hand.** Keep the two Zustand stores and the startup function; change what sits around them.

1. No relay controller. Components select from the stores directly. Library, file and font actions become plain module functions over `getState()`; they almost are already. A small third store holds error, busy and leave-prompt. Hooks remain only for effects: autosave, rename sync, prune.
2. One persistence module: a single IndexedDB helper, plain functions per domain, and no Raw/Noop/InMemory classes. Favorites move from localStorage into IndexedDB. Unreadable data is set aside, never deleted.
3. A single-tab lock via Web Locks instead of partial cross-tab handling.
4. An error boundary with "download working copy", and a visible autosave status.
5. One shortcut table that the tool palette and the key handler both read.

#### `APP/APP-1` An unreadable working copy is deleted or overwritten at startup, silently

- invariant-violation, high, effort M, confirmed by second read
- Files: `src/editor/persistence/canvasPersistenceService.ts:21`, `src/app/editorStartup.ts:79`, `src/app/useCanvasPersistence.ts:32`, `src/editor/persistence/canvasPersistenceService.test.ts:101`, `ARCHITECTURE.md:112`
- Evidence: load() catches any JSON or schema error and calls store.clear(), removing the working copy and its id. If the read rejects instead, startup logs a warning, mounts a blank canvas, and the mount-time autosave writes that blank over `current` after 150 ms. The user sees nothing. A schema regression would wipe every user's unsaved work on load.
- Fix: In CanvasPersistenceService.load(), stop clearing; throw an error carrying the raw string. In runEditorStartup, on that error move the raw value to a `current-unreadable` key before anything autosaves, and report it through a new dep so Editor shows a banner with a download button. On a rejected read, show the same banner. Replace the 'clears invalid persisted payloads' test.
- Second read: load() catch runs store.clear() (both keys). A rejected read is console.warn'd; loadLibrarySession(false) keeps a random id; Editor mounts and useCanvasPersistence saves the blank after 150 ms. No UI. Caveat: the clear is deliberate and tested; ARCHITECTURE:112 is worded around document switching.

#### `APP/APP-2` Autosave failures are swallowed; the user is never told work is not being stored

- error-handling, high, effort S, confirmed by second read
- Files: `src/app/useCanvasPersistence.ts:30`, `src/app/useDocumentLibraryController.ts:105`, `src/app/useUploadedFontPersistence.ts:41`, `src/app/useFileIOController.ts:76`, `src/app/useCanvasPersistence.test.ts:41`
- Evidence: `void defaultCanvasPersistenceService.save(document, documentId)` has no catch, so a quota or IndexedDB error becomes an unhandled rejection with no UI. Documents embed images as data URLs, so quota is reachable. putDocumentInEditor only console.warns. The font prune and PNG export are also `void`ed without a catch. All five autosave tests are success paths.
- Fix: Give useCanvasPersistence an `onResult(error | null)` callback. In useEditorController keep a separate `autosaveError` state and render a persistent banner ('Changes are not being stored in this browser: &lt;reason>. Use Save > To JSON.'), cleared by the next successful save. Add .catch to pruneUnreferenced (warn) and downloadCanvasAsPng (setErrorMessage). Add a rejection test.
- Second read: useCanvasPersistence.ts:30 voids save with no catch; no unhandledrejection handler in src. putDocumentInEditor only warns. pruneUnreferenced (useUploadedFontPersistence:41) and downloadCanvasAsPng (useFileIOController:76) are voided uncaught; both can reject. Images are stored as data URLs. All five autosave tests mock a resolved save.

#### `APP/APP-3` No error boundary or global error handler: a render crash leaves a blank page with no way out

- error-handling, medium, effort S, not second-checked
- Files: `src/main.tsx:25`, `src/App.tsx:42`, `src/App.tsx:48`
- Evidence: Grep of src and index.html finds no ErrorBoundary, componentDidCatch, getDerivedStateFromError, window error or unhandledrejection handler. A throw while rendering Editor unmounts the root after the boot shell was removed, leaving an empty gradient page. Autosaved work survives, but a working copy that crashes rendering crashes every reload, with no route to the library or export.
- Fix: Add src/app/EditorErrorBoundary.tsx (class component) around &lt;Editor> in App.tsx. Fallback shows the error and three buttons: Reload; Download working copy (downloadProject of useEditorStore.getState().editor.document); Start blank canvas (defaultCanvasPersistenceService.clear(), then reload). Add an unhandledrejection listener in main.tsx that logs.

#### `APP/APP-4` Editor root subscribes to the whole store and relays about 75 fields through one controller

- architecture, medium, effort L, not second-checked
- Files: `src/app/useEditorController.ts:124`, `src/app/useEditorController.ts:272`, `src/App.tsx:81`, `src/App.tsx:179`, `src/App.tsx:259`, `src/editor/rendering/CanvasStage.tsx:66`
- Evidence: useEditorController calls `useEditorStore()` with no selector, so Editor, Toolbar and PropertiesPanel re-render on every store change. It returns about 50 actions and 26 state fields, mostly store actions passed through untouched. App.tsx:179-195 round-trips font families through JSON.stringify/parse so the menu is 'not drawn again on every frame of a drag'. CanvasStage already uses selectors.
- Fix: Have Toolbar and PropertiesPanel read document, selection and store actions with `useEditorStore(selector)`, as CanvasStage does. Shrink the controller's return to what is not in a store (library, favorites, file IO, error, leavePrompt). Drop the five actions App never reads: applyTransaction, duplicateSelectedNodes, nudgeSelectedNodes, selectParentNode, selectAllNodes. Then remove the JSON memo.

#### `APP/APP-5` Two tabs share one working copy and one library with no coordination

- architecture, medium, effort M, not second-checked
- Files: `src/editor/persistence/indexedDbCanvasStore.ts:22`, `src/app/editorStartup.ts:80`, `src/app/documentLibrarySession.ts:110`, `src/app/useUploadedFontPersistence.ts:41`, `src/app/useFavoritesController.ts:49`, `src/app/useFavoriteFontsController.ts:100`
- Evidence: Every tab autosaves to the single `current` key, so the last writer wins. Startup reads `current` and `current-library-id` in separate transactions, so another tab can make them mismatch. Library entries are read once, so a stale tab's Save overwrites a newer saved version unasked. The boot prune can delete a font another tab just imported. No BroadcastChannel, storage listener or navigator.locks exists; only favorite fonts re-read storage.
- Fix: In useEditorStartup, take `navigator.locks.request('billboard-builder-editor', { ifAvailable: true })` and hold it for the page's lifetime. If not granted, render a notice ('Open in another tab') with Retry instead of the editor; without the Locks API, proceed as today. Then delete the cross-tab readStored/saveFailedRef logic in useFavoriteFontsController.

#### `APP/APP-6` rendering and ui import from src/app; the lint rule that should stop it only matches one path depth

- invariant-violation, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `eslint.config.js:92`, `ARCHITECTURE.md:19`
- Evidence: useCanvasViewport imports '../../../app/useKeyHeld' and LayersInspectorTab imports '../../../app/pointerFocus'. ARCHITECTURE.md says rendering may not depend on app. The eslint pattern for rendering is the literal '../../app/*', which a three-level import does not match. There are no rules at all for ui, persistence, io or fonts.
- Fix: Move useKeyHeld.ts, pointerFocus.ts and shortcutKey.ts (with tests) from src/app to src/editor/rendering beside domUtils.ts, and update the imports. In eslint.config.js replace the relative literals with '**/app/**', '**/ui/**' etc., and add a block forbidding '**/app/**' for all of src/editor/**.
- Second read: Exactly two editor-to-app imports exist: rendering/stage/useCanvasViewport.ts:3 and ui/inspector/LayersInspectorTab.tsx:3, both '../../../app/...'. The eslint rendering block lists only '../ui/*' and '../../app/*'; blocks exist only for document, core, state, rendering. ARCHITECTURE forbids app explicitly for rendering only; ui is 'lower layers'.

#### `APP/APP-7` One unreadable favorite deletes all favorites; a failed font restore makes Insert do nothing

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/persistence/favoriteLibraryService.ts:116`, `src/app/useFavoritesController.ts:94`, `src/editor/ui/inspector/FavoritesInspectorTab.tsx:99`, `src/app/useDocumentLibraryController.ts:73`
- Evidence: load() parses every favorite inside one try (normalizeStoredFavorite calls parseCanvasNodes) and on any throw runs store.clear() and returns []. insertFavorite awaits restoreUploadedFontsForReferences with no catch, and the caller drops the promise, so an IndexedDB error means no insert and no message. The library's restoreUploadedFonts wrapper catches the same call. Found by reading, not reproduced.
- Fix: In load(), parse favorites one at a time; skip and console.warn a bad one; never clear on a parse failure (copy the raw string to a ':unreadable' key if the whole payload is bad). In insertFavorite, wrap the restore in try/catch and insert anyway with an empty restoredFamilies set. Add a test for each.
- Second read: load() parses all favorites in one try; any throw clears the key and returns [] (deliberate: a test asserts 'instead of returning partial data'). insertFavorite has no catch; FavoriteRow drops the promise. Only a loadByReferences rejection propagates; per-font registration failures are already caught inside the helper.

#### `APP/APP-8` Renaming bypasses the busy lock and can leave an orphan library entry

- bug, low, effort S, confirmed with corrections
- Files: `src/app/useDocumentLibraryController.ts:149`, `src/app/useDocumentLibraryController.ts:398`, `src/editor/persistence/documentLibraryStore.ts:87`, `src/styles/library.css:423`
- Evidence: renameLibraryDocument and the rename effect call updateEntry outside runExclusive, and writeEntry is an unconditional put. A rename committed by keyboard while a delete of the same entry is in flight is queued after the remove and re-creates `library-entry:<id>` with no document. The busy overlay blocks pointer input only. It heals on the next open. Found by reading, not reproduced.
- Fix: In IndexedDbDocumentLibraryStore.writeEntry (and the in-memory twin), put the entry only if `library-document:<id>` exists, checked with a get in the same transaction. Set the `inert` attribute on `.editor-layout` and the library dialog while libraryBusy, so 'no input while busy' holds for the keyboard too.
- Correction: Mechanics are right: both renames skip runExclusive, writeEntry is an unconditional put, the service queue runs it after remove. But the window is one IndexedDB delete (ms), the deleting card sits in 'confirming-delete', and shortcuts are suspended while busy. Practically unreachable by hand; theoretical.

#### `APP/APP-9` One error-message slot shared by every feature, with no dismiss

- error-handling, low, effort S, not second-checked
- Files: `src/app/useEditorController.ts:64`, `src/App.tsx:382`, `src/app/useFavoritesController.ts:78`, `src/app/useFileIOController.ts:57`
- Evidence: errorMessage is a single useState string handed to five controllers. Each calls setErrorMessage(null) on its own success, so saving a favorite or importing an image erases an unrelated 'Failed to save ... to the library' message. The banner has no close button, so an SVG-export warning stays until some other operation happens to succeed.
- Fix: Add a dismiss button to the banner in App.tsx. Remove the setErrorMessage(null) calls from success paths and clear the message when the next user-started operation begins, or after a timeout. Keep the persistent autosave banner from APP-2 separate from this slot.

#### `APP/APP-10` use* 'controllers' that contain no hooks; shortcut listeners re-bind on every render

- simplification, low, effort M, not second-checked
- Files: `src/app/useFileIOController.ts:38`, `src/app/useFontController.ts:33`, `src/app/useEditorShortcuts.ts:40`, `src/app/useEditorShortcuts.ts:299`, `src/app/useFavoritesController.ts:37`
- Evidence: useFileIOController and useFontController call no React hook; they rebuild closures each render. handleImageFile's new identity is an effect dependency of useEditorShortcuts, so four document listeners are removed and re-added on every Editor render. The shortcuts hook takes 17 parameters, 13 of them store actions, yet reads two more straight from useEditorStore.getState(). useFavoritesController loads synchronous localStorage in an effect, which is why favoritesReady exists.
- Fix: Make the file IO and font functions module-level, reading useEditorStore.getState() at call time and taking setErrorMessage. In useEditorShortcuts read store actions from getState() inside the handlers; keep only onSave, onPasteImageFile, suspended, toggleInspectorTab and duplicateSelectedNodes as parameters. Load favorites in a useState initializer and delete favoritesReady.

#### `APP/APP-11` Persistence has four styles, test-only fallback stores, and two near-duplicate IndexedDB helpers (one leaks connections)

- simplification, low, effort M, not second-checked
- Files: `src/editor/persistence/indexedDbEditorDatabase.ts:45`, `src/editor/persistence/indexedDbEditorDatabase.ts:77`, `src/editor/persistence/indexedDbCanvasStore.ts:57`, `src/editor/persistence/documentLibraryStore.ts:103`, `src/editor/persistence/uploadedFontPersistenceService.ts:80`, `src/editor/persistence/favoriteFontsService.ts:39`
- Evidence: withEditorStoreTransaction closes the database on every path; withEditorObjectStore closes only in oncomplete, so a failed request or a throwing transaction() leaves the connection open. Neither handles onblocked. NoopCanvasStore, InMemoryDocumentLibraryStore and NoopUploadedFontStore are chosen only when `indexedDB` is undefined, which browsers do not do; a failing open() is not covered. Styles differ: class plus raw store, plain functions, ad-hoc localStorage in ui.
- Fix: Collapse the two helpers into one `runTransaction(store, mode, fn)` that resolves on oncomplete and closes the database in every branch; express single-request reads through it. Move the three fallback classes to src/test (or delete them and stub IndexedDB in vitest setup). Write one persistence README listing every key and store.

#### `APP/APP-12` Tool hotkeys are defined twice, and the only test checks one of nine

- duplication, low, effort S, not second-checked
- Files: `src/app/useEditorShortcuts.ts:192`, `src/editor/ui/ToolPalette.tsx:49`, `src/App.test.tsx:473`
- Evidence: useEditorShortcuts builds a hotkeyMap (v, h, z, t, r, o, g, p, l) on every keydown. ToolPalette's TOOLS array separately lists hotkey 'V', 'H', 'Z'... for its tooltips and aria-labels. Nothing ties them together. 'supports global tool hotkeys' presses only `t` and Escape, so the two lists can drift with the suite green.
- Fix: Export one `TOOL_HOTKEYS: Record<CanvasTool, string>` constant from a small module under src/editor/document. Have ToolPalette render its hints from it and useEditorShortcuts look keys up in it (built once at module level). Change the App test to loop over every entry.

#### `APP/APP-13` Font-reference schema written four times; uploaded-reference helpers written twice

- duplication, low, effort S, not second-checked
- Files: `src/editor/document/documentSchema.ts:331`, `src/editor/persistence/documentLibraryService.ts:50`, `src/editor/persistence/favoriteLibraryService.ts:30`, `src/editor/persistence/favoriteFontsService.ts:27`, `src/app/uploadedFontPersistence.ts:13`, `src/editor/persistence/uploadedFontPersistenceService.ts:28`
- Evidence: The zod object `{ family, sourceName, kind: enum(system, bundled, uploaded) }` is spelled out inline in documentSchema.ts and again in three persistence files. isUploadedFontReference and a dedupe-by-key function exist in both app/uploadedFontPersistence.ts and uploadedFontPersistenceService.ts. A new font kind would need six edits.
- Fix: Export `DocumentFontReferenceSchema` from documentSchema.ts and use it in the three persistence schemas. Export isUploadedReference and dedupeUploadedFontKeys from uploadedFontPersistenceService.ts and delete the copies in app/uploadedFontPersistence.ts.

#### `APP/APP-14` Dead and unobservable code in scope

- dead-code, low, effort S, not second-checked
- Files: `src/editor/persistence/canvasPersistenceService.ts:39`, `src/editor/persistence/uploadedFontPersistenceService.ts:165`, `src/editor/persistence/favoriteLibraryService.ts:155`, `src/editor/persistence/indexedDbCanvasStore.ts:25`, `src/app/useFileIOController.ts:13`, `src/app/useDocumentLibraryController.ts:92`
- Evidence: clear() on the three services has no caller outside tests. indexedDbCanvasStore re-exports the store names for nobody. getPointerCenteredPosition is only called with (180, 180). `switching` is set true and false in one synchronous block with no await, so a React render should never observe it; that last point is from reasoning, not a run.
- Fix: Delete the three clear() methods and their tests (keep the canvas one if APP-3 uses it), the re-export, and getPointerCenteredPosition (inline x: 60, y: 120). Remove `switching` and its guard at useDocumentLibraryController.ts:150, then run 'leaves the names of both documents alone while switching' to confirm.

#### `APP/APP-15` Tests that claim more than they check

- misleading-test, low, effort S, confirmed with corrections
- Files: `src/app/useEditorController.test.tsx:989`, `src/app/useEditorController.test.tsx:199`, `src/app/useEditorController.test.tsx:981`, `src/app/useEditorController.test.tsx:784`
- Evidence: 'reorders favorites and persists the new order' asserts save was called with expect.arrayContaining([fav-b, fav-a]), which ignores order. Line 199 asserts `typeof handleNewProject` is 'function'. 'returns false when no nodes are selected' does not name its subject. The 'prunes no uploaded fonts' test covers only a session that never ran startup, not an incomplete listing. The file tests six hooks.
- Fix: Assert `toHaveBeenLastCalledWith([objectContaining({id:'fav-b'}), objectContaining({id:'fav-a'})])`. Delete line 199. Rename 981 to 'saves no favorite when nothing is selected'. Add a prune test where listEntries returns complete: false. Move the favorites tests to a new useFavoritesController.test.ts.
- Correction: True: arrayContaining ignores order (though state order is asserted one line earlier and save gets the same array); line 199 is a typeof check; 981's title omits its subject. Overstated: the 784 test checks what its title says, and documentLibrarySession.test.ts:74 covers incomplete listing giving entriesKnown false. 'Six hooks' unverified.

### UI: UI and styles

**Assessment.** Grade: B-. Careful, well-commented UI code, but heavier than it needs to be. Nothing was run; every finding is traced by reading.

ARCHITECTURE.md claims: "domain logic out of JSX" is mostly true, since edit math lives in .ts descriptor modules. Those modules are not pure, though: they import the .tsx renderers and form an import cycle. "PropertiesPanel is shell-only" is only partly true: it owns collapsed-group state, two sync effects and lock-state derivation. ui does not reach around the store; every write goes through onItemChange. One upward import exists (ui imports src/app/pointerFocus).

Descriptor inspector: font size passes store -> useEditorController -> App -> PropertiesPanel -> SelectionInspector -> buildSelectionInspectorSections -> FieldRenderer -> NumberInput -> useDraftNumber -> input (9 hops). It returns through buildChange -> onItemChange (3 prop hops) -> updateSelectionItems -> reducer -> normalizer, clamping twice. The model earns its keep for multi-select intersection, mixed state and spec-driven generator fields, so keep it. Per field it is about twice the size it should be, and both bugs found sit in it.

FontFamilyPicker is one component doing about ten jobs: two hand-placed portals, hover intent, lazy font previews by DOM mutation, two-level keyboard navigation, section persistence, favourites, import. It has no virtualization and no typeahead. Import buttons, section toggles and stars cannot be reached by keyboard.

Popovers: five hand-rolled dismiss implementations with five different keyboard behaviours. Modal dialogs are good; useModalDialog is one clean primitive.

CSS: about 45 dead classes, 199 distinct colour literals against 10 colour tokens, 23 selectors defined twice, 11 rules that declare a property twice. Only 3 uses of !important.

Errors: dialogs surface failures well (role=alert, retry). Invalid number or hex input reverts silently, which is acceptable.

Not covered: FavoritesInspectorTab, FavoritesToolbar, favoritesSort, useFavoritesPreferences, librarySort, useLibrarySortPreference, colorPickerPosition, most of layersTabModel. CSS was analysed by script plus samples; toolbar.css, library.css, google-fonts.css and canvas.css were not read in full.

Five further low findings were left out: the 300-line row callback in LayersInspectorTab with its drop-depth maths written twice; grip and lock SVGs duplicated across three icon systems; GENERATOR_ICONS living in ToolbarMenus but used only by ToolPalette; useListReorder leaking a document keydown listener if unmounted mid-drag; the "mixed" gradient literal repeated six times.

**Strengths.**
- useModalDialog is a single, small, correct primitive (focus capture and return, Tab trap, stacked-dialog Escape) used by all three dialogs.
- Every inspector write goes through onItemChange -> store -> reducer -> normalizer; no component mutates the document or imports Pixi/stage internals.
- Real domain rules are delegated downward rather than re-implemented: textStyleChange, buildImageMirrorChange, mirrorPolygonVerticesHorizontally, getDrawnSize, generator field specs.
- Comments explain why, not what (useDraftNumber commit rules, hover-intent scroll compensation, the lastSliderColor state in ColorPickerControl).
- User-facing error states are handled in the dialogs: catalog retry, partial import failure, an unreadable library, all with role=alert or role=status.
- Undo granularity is deliberate and consistent: useHistoryInteraction on sliders, typing sessions and the colour wheel.
- CSS is nearly free of !important (3 uses) and all 22 declared custom properties are used.

**With a free hand.** Keep the descriptor model but make it data: one static table per item kind (sections in array order, fields naming a widget by string). It would live in a React-free module with typed per-widget actions, so FieldRenderer is the only place that maps to components.

Let the inspector read the store through hooks (useSelectedItems, useUpdateSelection) instead of about 30 props drilled App -> Toolbar slot -> PropertiesPanel -> SelectionInspector. PropertiesPanel then really is a tab shell.

Build three primitives once: a dismissable popover, a roving-focus menu, and an anchored portal. Rebuild the toolbar menus, tool palette, sort menu, colour picker and font menu on them. The font menu becomes a pure row/keyboard reducer plus thin views.

For CSS, co-locate one file per component, backed by a real token set (surfaces, borders, text, shadows) and a dead-class check in CI.

#### `UI/BUG-1` Shape Types toggles wipe the set when two Shapes generators are selected, leaving a document that fails schema parse

- bug, high, effort S, confirmed by second read
- Files: `src/editor/ui/inspector/selectionInspectorModel.ts:220`, `src/editor/ui/inspector/generatorInspectorDescriptors.ts:61`, `src/editor/ui/inspector/controls/ToggleControls.tsx:154`, `src/editor/document/documentSchema.ts:134`, `src/editor/persistence/canvasPersistenceService.ts:22`
- Evidence: Mixed is `value !== firstValue`, so two shapeTypes objects always read mixed and value is null. The render falls back to `{}`: every toggle shows off. A click commits `{[key]: true}` as the whole shapeTypes of each item. The normalizer does not repair it; ShapeTypesSchema requires all five booleans, so parseProjectDocument throws on the next load. Traced by reading, not run.
- Fix: In createGeneratorFieldDescriptor (toggleGroup), commit an action `{key, value}` and build `{...item.generatorParams[field.key], [key]: value}` per item. Give each option a `selectors` entry so it shows its own mixed state, as createTextFormattingField does. Add a unit test with two generator items. Also fill missing shapeTypes keys in normalizeGeneratorParams.
- Second read: Traced: reference-compare makes distinct shapeTypes mixed, render falls back to {}, click commits {key:true} to every item; update_node and normalizeGeneratorParams don't repair; ShapeTypesSchema rejects. Worse: canvasPersistenceService.load catches and clears the saved canvas. Exception: in-session duplicates share the params reference (shallow cloneCanvasNode) until reload.

#### `UI/BUG-2` Stroke colour and width read 'Mixed' depending on selection order (text + shape)

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/ui/inspector/selectionInspectorModel.ts:210`, `src/editor/ui/inspector/textInspectorDescriptors.ts:171`, `src/editor/ui/inspector/textInspectorDescriptors.ts:185`, `src/editor/ui/inspector/shapeInspectorDescriptors.ts:86`, `src/editor/ui/inspector/shapeInspectorDescriptors.ts:205`
- Evidence: Shared fields use the first item's descriptor to read every item. Text's stroke getters are `item.kind === 'text' ? item.stroke : ''` and `: 0`. With a text first and a rectangle of identical stroke, values are [stroke, ''], so the field shows Mixed. With the rectangle first, its `'stroke' in item` getter reads both correctly. The stroke pair exists in four copies.
- Fix: Add `createStrokeDescriptors({ colorTooltip, widthTooltip, min, textMin })` to inspectorFieldHelpers.ts with `'stroke' in item` / `'strokeWidth' in item` getters. Use it from createTextDescriptors, createLineDescriptors, createPolygonDescriptors and createShapeDescriptors, deleting the four copies. Add a model test for [text, rectangle] in both orders.
- Second read: Descriptor keys match (stroke:stroke:color, stroke:strokeWidth:number); text-first getters return ''/0 for a rectangle, so colour always reads Mixed and width does unless 0. Shape-first reads both correctly. Four copies exist. Display-only: buildChange still commits correctly. No test covers text+shape stroke.

#### `UI/INS-1` Descriptor boilerplate: redundant keys, a dead 'select' kind, objects rebuilt per item per render

- simplification, medium, effort M, not second-checked
- Files: `src/editor/ui/inspector/selectionInspectorModel.ts:43`, `src/editor/ui/inspector/selectionInspectorModel.ts:149`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:38`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:50`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:86`, `src/editor/ui/inspector/textInspectorDescriptors.ts:139`, `src/editor/ui/inspector/SelectionInspector.tsx:166`
- Evidence: About 50 descriptors each repeat sectionKey, sectionLabel, sectionOrder, fieldOrder and valueType. valueType is used only in the key and disagrees with controlKind (custom fields say 'select'). createSelectField has no caller, so the FieldRenderer 'select' case and SelectInput are dead. Align's getOptions (ALIGN_OPTIONS) is ignored by renderAlignField. Six createXField helpers only add controlKind. getItemFieldDescriptors rebuilds everything per item per render.
- Fix: Declare per-kind static `const TEXT_SECTIONS = [{ key, label, fields: [...] }]` where array order is display order. Delete valueType, fieldOrder, sectionOrder, SECTION_ORDER, createSelectField, the 'select' kind, SelectInput, ALIGN_OPTIONS and VERTICAL_ALIGN_OPTIONS. Key fields by `${sectionKey}:${propertyKey}`. Only generator sections stay computed.

#### `UI/INS-2` 'Pure' descriptor modules import JSX renderers; runtime import cycle; untyped custom-field side channel

- architecture, medium, effort M, not second-checked
- Files: `src/editor/ui/inspector/inspectorFieldHelpers.ts:7`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:146`, `src/editor/ui/inspector/dimensionsField.ts:5`, `src/editor/ui/inspector/selectionInspectorModel.ts:21`, `src/editor/ui/inspector/generatorInspectorDescriptors.ts:62`, `src/editor/ui/inspector/SelectionInspector.tsx:100`
- Evidence: inspectorFieldHelpers.ts imports selectionInspectorRenderers.tsx and re-exports from dimensionsField.ts, which imports createCustomField back: a value cycle. DimensionAction is re-exported through three modules 'for backwards compatibility'. generatorInspectorDescriptors uses createElement to stay a .ts file. Twelve custom fields pass `unknown` actions cast with `as` (`as never` in FieldRenderer) and read state from a string-keyed selectorStates map.
- Fix: Replace `render` on custom descriptors with `widget: 'dimensions' | 'gradientFill' | 'fontFamily' | ...` and map widget to component in FieldRenderer, so descriptor files import no React. Move descriptor and action types into inspector/types.ts and import DimensionAction from dimensionsField directly. Delete both re-exports (inspectorFieldHelpers.ts:146, selectionInspectorModel.ts:22).

#### `UI/INS-3` Font option list rebuilt and converted twice on every inspector render, then undone by a string signature

- simplification, medium, effort S, not second-checked
- Files: `src/editor/ui/inspector/SelectionInspector.tsx:203`, `src/editor/ui/inspector/inspectorModel.ts:48`, `src/editor/ui/inspector/textInspectorDescriptors.ts:42`, `src/editor/ui/inspector/selectionInspectorRenderers.tsx:19`, `src/editor/ui/FontFamilyPicker.tsx:255`
- Evidence: SelectionInspector calls buildInspectorEnvironment (which sorts about 200 fonts) before its early returns, so it runs on every render for any selection, including none. The list goes FontOption -> SelectOption in getOptions -> FontOption in toFontOptions. FontFamilyPicker then joins every font into fontsSignature each render, under an eslint-disable, to regain stable identity. The comment in inspectorModel.ts admits the per-frame cost.
- Fix: In SelectionInspector, `const fontOptions = useMemo(() => buildFontOptions(availableFonts, fonts), [availableFonts, fonts])`. Pass fontOptions to the font widget directly and delete getOptions on the font field, toFontOptions, and SelectOption.kind/sourceName. In FontFamilyPicker use `useMemo(() => groupFontOptions(fonts), [fonts])` and delete fontsSignature and its eslint-disable.

#### `UI/A11Y-1` Font menu: import commands, section toggles and favourite stars cannot be reached by keyboard

- idiom, medium, effort M, not second-checked
- Files: `src/editor/ui/FontFamilyPicker.tsx:405`, `src/editor/ui/FontFamilyPicker.tsx:706`, `src/editor/ui/FontFamilyPicker.tsx:836`, `src/editor/ui/FontFamilyPicker.tsx:199`, `src/editor/ui/FontFamilyPicker.tsx:667`, `src/editor/ui/FontFamilyPicker.tsx:986`
- Evidence: Opening the menu focuses the listbox. Any Tab, forward or back, calls closePicker. Section headers and stars have tabIndex -1, and handleMenuKey handles only arrows, Home, End, Enter, Space and Escape. So 'Import font from file…', collapsing 'All fonts' and starring are mouse-only. Buttons also sit inside role=listbox and role=option, which ARIA forbids. A list of about 200 rows has no typeahead.
- Fix: Stop closing on Tab; close on focusout that leaves both popover and submenu. Remove tabIndex -1 from section headers so Tab reaches Import and the headers. Add a key for the active row's star (e.g. 'F') in handleMenuKey. Move the headers outside the role=listbox element, one listbox per section. Add first-letter typeahead to handleMenuKey.

#### `UI/POP-1` Five hand-rolled popover dismiss implementations and two copies of the hover-submenu timer

- duplication, medium, effort M, not second-checked
- Files: `src/editor/ui/Toolbar.tsx:139`, `src/editor/ui/ToolPalette.tsx:73`, `src/editor/ui/inspector/FavoritesSortMenu.tsx:49`, `src/editor/ui/ColorPickerControl.tsx:104`, `src/editor/ui/FontFamilyPicker.tsx:339`, `src/editor/ui/ToolbarMenus.tsx:92`, `src/editor/ui/ColorPickerControl.tsx:187`
- Evidence: Each registers its own capture-phase document pointerdown and keydown, with drift. Toolbar closes on Tab-out via a keyup listener; ToolPalette never closes on Tab; FavoritesSortMenu closes on any Tab and alone has arrow, Home and End roving focus; ColorPickerControl ignores Escape inside its panel; FontFamilyPicker handles Escape in the listbox. ToolbarSubmenu and ColorPickerControl's menu-item variant carry the same 250 ms close-timer code.
- Fix: Add `ui/useDismissablePopover.ts`: `(isOpen, close, { containers: RefObject[], triggerRef })` owning the outside-pointerdown, Escape and focus-return logic. Add `useHoverOpen(delayMs)` returning { isOpen, onMouseEnter, onMouseLeave, open }. Use them in the five components and delete the local effects. Give the toolbar and tool-palette menus the roving arrow-key handler from FavoritesSortMenu.

#### `UI/FONT-1` FontFamilyPicker.tsx is a 1096-line behaviour sink with DOM-mutating previews

- structure, medium, effort M, not second-checked
- Files: `src/editor/ui/FontFamilyPicker.tsx:224`, `src/editor/ui/FontFamilyPicker.tsx:364`, `src/editor/ui/FontFamilyPicker.tsx:426`, `src/editor/ui/FontFamilyPicker.tsx:467`, `src/editor/ui/FontFamilyPicker.tsx:724`, `src/editor/ui/FontFamilyPicker.tsx:1045`
- Evidence: One component holds 10 refs and 5 state values. It does trigger and cycle buttons, popover placement, submenu placement, hover intent with scroll compensation, lazy previews by writing style.fontFamily and data-preview-shown outside React (a layout effect with no dependency list), section collapse with localStorage, two key handlers, delegated click and hover, favourites and import. ARCHITECTURE.md says to split a behaviour sink before adding more.
- Fix: Extract pure logic first: `fontMenuRows.ts` (rows, toMenuRow, getRowDomId, and a `nextMenuState(state, key)` reducer for both key handlers) with unit tests. Then extract `useAnchoredPlacement` (lines 364-415 and 467-499), `useSubmenuHoverIntent` (501-535, 724-790) and a `FontWeightSubmenu` component (1045-1093). Target under 400 lines for the picker.

#### `UI/DEAD-1` Dead production code, some kept alive only by tests

- dead-code, medium, effort S, not second-checked
- Files: `src/editor/ui/inspector/useLayerTreeOverlay.ts:16`, `src/editor/ui/inspector/layerTreeOverlayGeometry.ts:22`, `src/editor/ui/inspector/inspectorModel.ts:15`, `src/editor/ui/inspector/inspectorModel.ts:104`, `src/editor/ui/inspector/inspectorModel.ts:228`, `src/editor/ui/inspector/layersTabModel.ts:50`, `src/editor/ui/colors.ts:57`, `src/editor/ui/inspector/controls/NumberControls.tsx:33`
- Evidence: No production caller: useLayerTreeOverlay (141 lines) and layerTreeOverlayGeometry (94 lines, imported only by that hook and its own test; connectors are now CSS); getSelectionSummary, SelectionSummary, getDefaultFontFamily, getGeometrySummary, getSortedLayerItems; getLayersMetaItemCount; the colors.ts re-exports. BareNumberInput declares `mixed` but ignores it. inspectorModel.test.ts cases at lines 28, 205 and 247 exercise only the dead helpers.
- Fix: Delete useLayerTreeOverlay.ts, layerTreeOverlayGeometry.ts and its test; the five inspectorModel exports and their test cases; getLayersMetaItemCount; the re-export line colors.ts:57. Import './colors' in ColorPickerControl. Remove `mixed` from BareNumberInputProps and its two uses in DimensionsWidget, and the unused `id` attributes (NumberControls.tsx:225, TextControls.tsx:51 and 62).

#### `UI/CSS-1` About 45 CSS classes that no source file references

- dead-code, medium, effort S, not second-checked
- Files: `src/styles/canvas.css:141`, `src/styles/inspector.css:245`, `src/styles/panel.css:61`, `src/styles/layers.css:326`, `src/styles/tool-palette.css:68`, `src/styles/inspector-rail.css:1`, `src/styles/shared-controls.css:1`, `src/styles/base.css:1`
- Evidence: Each class name was grepped against all non-CSS files in src, e2e and index.html with no hit: canvas-callout*, canvas-frame, canvas-meta, canvas-scroll, canvas-stat, canvas-workspace, editor-main, stage-shell; property-row*, field-grid, dense-grid, two-up-grid, align-row, font-row, checkbox-row (holds one of the three !important); panel-action-*, panel-badge, panel-section-hero/details/layers; delete-button, layers-panel-meta*, pinned-utility-row; tool-hotkey, tool-button-copy, tool-palette-header; inspector-rail-select*; layer-row-delete/select; app-status-success.
- Fix: Delete the rules for those classes. `layer-row-type-ellipse` and `layer-row-type-line` are built dynamically and must stay. Add a small CI script that extracts class selectors from src/styles and fails on any that never appears in src/**/*.ts(x), with an allowlist for dynamic prefixes.

#### `UI/CSS-2` CSS drift: double declarations, split ownership, 199 colour literals for 10 tokens

- duplication, medium, effort M, not second-checked
- Files: `src/styles/pickers.css:293`, `src/styles/pickers.css:402`, `src/styles/pickers.css:120`, `src/styles/layers.css:436`, `src/styles/inspector-list.css:19`, `src/styles/tokens.css:1`, `src/editor/ui/ColorPickerControl.tsx:242`
- Evidence: Eleven rules in pickers.css set a property and then override it under a 'Compact rail mode' comment in the same block, leaving the first value dead. 23 selectors are defined twice, with favourites styling split between layers.css and inspector-list.css. There are 199 distinct colour literals; rgba(255,255,255,0.03) appears 16 times. `--text-muted` is never defined. The colour panel borrows `.properties-panel` and then needs `margin-top: 0 !important`.
- Fix: In pickers.css delete the first of each doubled declaration. Move all `.favorite-*` rules into inspector-list.css. Add tokens for the top repeated literals (subtle surface, three border alphas, shadow, muted text) and replace them. Define `--text-muted` or drop the var. Give the colour panel its own class instead of `.properties-panel` and remove the !important.

#### `UI/A11Y-2` Colour panel is not focus-managed; interactive elements are nested inside buttons

- idiom, low, effort M, not second-checked
- Files: `src/editor/ui/ColorPickerControl.tsx:239`, `src/editor/ui/ColorPickerControl.tsx:389`, `src/editor/ui/inspector/LayersInspectorTab.tsx:193`, `src/editor/ui/inspector/FavoriteRow.tsx:160`, `src/editor/ui/inspector/FavoriteRow.tsx:185`, `src/editor/ui/Toolbar.tsx:227`
- Evidence: The inspector's colour panel is portaled to document.body with no role and no focus call, so after opening by keyboard its hex box and sliders come only after every other control on the page. A layer row is `div role=button` holding up to five buttons and an input. FavoriteRow nests an input inside a button twice. Toolbar triggers say aria-haspopup=true but open a role=group.
- Fix: On open of a non-inline ColorPickerControl, focus the hex input, add role=dialog and aria-label, and refocus the trigger on close. Make the layer row a plain div with one inner 'select' button covering the label. In FavoriteRow render the name input and colour input as siblings of the buttons. Use aria-haspopup="menu" with role=menu, or drop the attribute.

#### `UI/SHELL-1` PropertiesPanel is not shell-only; ui imports from src/app

- invariant-violation, low, effort M, confirmed with corrections
- Files: `src/editor/ui/PropertiesPanel.tsx:45`, `src/editor/ui/PropertiesPanel.tsx:76`, `src/editor/ui/PropertiesPanel.tsx:116`, `src/editor/ui/PropertiesPanel.tsx:19`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `src/app/useEditorController.ts:83`
- Evidence: PropertiesPanel owns collapsedGroupIds and an auto-expand effect. A second effect copies the parent's pendingCollapsedGroupIds into that state and then calls the parent back to clear it. It derives selectionLockState with `selectedNodeIds.includes` scans over all rows each render, and defaults eight callbacks to no-ops. LayersInspectorTab imports usePointerFocus from src/app, the layer above ui.
- Fix: Move collapsedGroupIds, the auto-expand rule and toggle into a `useCollapsedGroups(layerRows, selectedNodeIds)` hook owned by useEditorController, which already knows when to collapse. Pass the set and toggle down, and delete pendingCollapsedGroupIds and onClearPendingCollapsedGroupIds. Compute selectionLockState in the controller. Make the eight callbacks required. Move pointerFocus.ts under src/editor/ui.
- Correction: State, both effects, lock-state scans, and the app import are as described; ARCHITECTURE.md:124 covers it. But seven callbacks default to no-ops, not eight (the eighth, onClearPendingCollapsedGroupIds, is optional via ?.). The ui-to-app ban is only implied ('lower layers'); ESLint has no ui rule.

#### `UI/NUM-1` Number inputs: clamping in three layers, a doubled hook, and a second draft-number implementation

- simplification, low, effort S, not second-checked
- Files: `src/editor/ui/inspector/controls/NumberControls.tsx:211`, `src/editor/ui/inspector/controls/NumberControls.tsx:270`, `src/editor/ui/inspector/shapeInspectorDescriptors.ts:29`, `src/editor/ui/inspector/shapeInspectorDescriptors.ts:270`, `src/editor/document/documentNormalizer.ts:390`, `src/editor/ui/ToolbarMenus.tsx:150`
- Evidence: NumberInput always calls useDraftNumber (state, effect, wheel effect on a ref that is never attached) and then, when not a slider, renders BareNumberInput, which calls it again. curveRadius and sides are clamped in the control, again in buildChange (`Math.max(0, …)`, `Math.max(3, Math.trunc(…))`), and again in the normalizer. CanvasSizeInput re-implements draft, effect sync and wheel handling with different commit timing.
- Fix: Split NumberInput into `SliderNumberInput` (owns the hook) and a thin FieldShell wrapper around BareNumberInput. Remove the Math.max and Math.trunc from the two buildChange functions; the normalizer owns them. Give useDraftNumber a `commitOn: 'blur' | 'change'` option and build CanvasSizeInput on it.

#### `UI/DIM-1` dimensionsField.buildChange spells out 16 near-identical branches

- simplification, low, effort S, not second-checked
- Files: `src/editor/ui/inspector/dimensionsField.ts:36`, `src/editor/ui/inspector/dimensionsField.ts:40`, `src/editor/ui/inspector/dimensionsField.ts:98`, `src/editor/rendering/interactionGeometry.ts:359`
- Evidence: absWidth, absHeight, pctWidth and pctHeight are each written out for image and non-image, locked and unlocked: about 100 lines that differ only in axis. Zero guards are inconsistent: `Math.max(oldW, 1)` for images, `scaleX || 1` for percentages, and none on `drawn.width` (line 64). The image branch repeats the sourceTransform scaling that rendering's resize already does at interactionGeometry.ts:359.
- Fix: Reduce each action to a target drawn size: `const next = targetSize(item, action, locked)`. Apply it with one `resizeItemTo(item, next.width, next.height, mode: 'size' | 'scale')` that handles the image sourceTransform in one place, ideally the helper behind interactionGeometry.ts:359 moved to rendering/imagePresentation. Keep the existing dimensionsField tests as the safety net.

### DOC: Documentation

**Assessment.** Grade: C+. Two very different halves.

Good half: ARCHITECTURE.md's invariant bullets are accurate. All 66 identifiers and files it names exist where stated, and the constants I checked match (150 ms, 8M texels, 1.355/0.905/1.5, bold step 300, DB/store/key names, one-transaction writes, single normalization path). Code comments are the best part of the repo: they explain why, there are no TODO/FIXME/HACK/XXX anywhere, and history narration is rare.

Bad half:
- README and the "Layer ownership" section were never updated after the Konva to Pixi migration (April).
- The layer rules are false in at least five places, and the ESLint rules that "enforce" them cannot see nested files.
- CLAUDE.md describes a Claude Code hook that the committed settings file does not contain.
- reviewer-prompt.md tells reviewers that CI ran e2e; it does not.
- The interaction matrix is the weakest document: 4 of 20 spot-checked "Covered in" claims are wrong, 35 rows demand cross-browser runs that the Playwright config cannot do, and 114 of 297 linked rows cannot be checked mechanically.

ARCHITECTURE.md is the wrong shape: 72% of its words (2,986 of 4,137) are text-rendering decisions. It has no data flow, no store shape, no pointer-event or export path, and omits fonts/io/persistence/generators/color (about 7.9k lines).

AGENTS.md and CLAUDE.md do not contradict or duplicate each other, but they are disjoint: each agent family sees half the rules.

README setup and test commands are correct against package.json, except for the missing Git LFS prerequisite, two unlisted scripts, and several wrong shortcut and feature claims.

Not covered: author-protocol.md and reviewer-prompt.md beyond a grep for repo facts; behavioural truth of the text-outline paragraphs (existence only); the other 305 matrix rows. Comment sampling was a skim of about 15 of the 40 largest files, not 25 full reads. Not verified: whether useCanvasInteractionSession.ts (1,481 lines) breaks the "no session logic in hooks" rule in ARCHITECTURE.md:122 and AGENTS.md:18.

Unreported: 3 minor items (ARCHITECTURE.md:43 says "see bold text below" but it is above; matrix:516 says no gaps while 10 rows say "Gap"; README tech-stack table omits opentype.js and pixi-filters).

**Strengths.**
- ARCHITECTURE.md invariant bullets are precise and current: every one of the 66 named functions, constants and files exists at the stated path, and the last edit landed with the feature it describes (PR 253).
- Code comments explain why rather than what (for example CanvasStage.tsx:39-45, 102-116, 255-260; useSettledZoom.ts:6-16; playwright.config.ts:3-13). There are zero TODO/FIXME/HACK/XXX markers in src, e2e or scripts.
- CLAUDE.md's e2e, port and Google Fonts sections match scripts/e2e-server.mjs, playwright.config.ts and deploy-pages.yml exactly, including the printed server line and the E2E_BASE_URL capture.
- The matrix has no broken links: every linked path in its 325 rows resolves, and 183 rows link to a spec that names the row ID in a test title.
- The Document library section of ARCHITECTURE.md (lines 83-116) is the model for the rest: vocabulary, store fields, storage layout table, then invariants. It is short and verifiable against indexedDbCanvasStore.ts and documentLibraryStore.ts.
- README's rich text, emoji and font sections are accurate and point at the owning source file.

**With a free hand.** Three tiers of documentation, each with one job.

1. README for humans: what it is, setup (including LFS), scripts, features. The shortcut table is generated from, or tested against, the hotkey map, so it cannot drift.
2. ARCHITECTURE.md as a 150-line map: directory map with the real dependency graph, store shape, edit flow, render and export flow, document invariants. The dependency graph is enforced by one depth-independent ESLint zone config, which the doc links to instead of restating.
3. Deep dives in docs/ (text rendering, SVG export, document library) holding the decision records that currently swamp ARCHITECTURE.md.

One agent file: AGENTS.md, with CLAUDE.md importing it.

The interaction matrix becomes data. Test titles carry the IDs, and a script generates the "Covered in" column and fails lint on a row with no test. The hand-maintained coverage column and audit log go away.

#### `DOC/DOC-1` README and ARCHITECTURE still describe a Konva app; Konva comments remain in source

- docs, high, effort S, confirmed by second read
- Files: `README.md:3`, `README.md:32`, `README.md:141`, `README.md:155`, `ARCHITECTURE.md:18`, `ARCHITECTURE.md:127`, `src/editor/rendering/CanvasStage.test.tsx:1`, `src/editor/rendering/renderer/canvasRendererTypes.ts:5`, `src/editor/rendering/geometry/colorAdjustmentMatrix.ts:19`
- Evidence: package.json depends on pixi.js, @pixi/react and pixi-filters; Konva was removed in PR 82. README says "Built with React, Konva" and "Konva + react-konva"; ARCHITECTURE says rendering "Owns Konva integration". CanvasStage.test.tsx:1 says it "mocks Konva" but mocks pixi.js and @pixi/react (lines 42-69). canvasRendererTypes.ts documents its types as replacing KonvaEventObject and Konva.Stage. No identifiers are named Konva.
- Fix: Replace Konva with "Pixi.js 8 (@pixi/react, pixi-filters)" on the six doc lines and add opentype.js to the README tech-stack table. Reword CanvasStage.test.tsx:1 to "mocks Pixi". Rewrite the canvasRendererTypes.ts header and its three JSDoc lines to say what the types are, not what they replaced. Drop "Konva-derived" at colorAdjustmentMatrix.ts:19.
- Second read: All nine cited lines say Konva; package.json has pixi.js, @pixi/react, pixi-filters, opentype.js and no konva. CanvasStage.test.tsx mocks pixi.js, pixi-filters and @pixi/react. Konva appears only in comments and poc/MIGRATION_PLAN.md. README tech table omits opentype.js.

#### `DOC/DOC-2` Documented layer rules are false in code, and the ESLint rules cited as enforcement miss nested files

- docs, high, effort M, confirmed by second read
- Files: `ARCHITECTURE.md:12`, `ARCHITECTURE.md:19`, `ARCHITECTURE.md:22`, `README.md:132`, `README.md:135`, `eslint.config.js:54`, `src/editor/core/editorReducer.ts:11`, `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/rendering/CanvasStage.tsx:23`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `src/editor/rendering/stage/vectorTextOutline.ts:45`
- Evidence: "core may depend on document only": editorReducer imports ../fonts/boldWeight and fontModel. "rendering ... not app": useCanvasViewport imports ../../../app/useKeyHeld. CanvasStage imports ../state/store. ui imports app/pointerFocus. rendering imports io/svg in 12 places while io imports rendering in 23. ESLint patterns such as '../../app/*' match one depth only, and ui, fonts, io, generators and persistence have no rule.
- Fix: Move useKeyHeld and pointerFocus out of src/app into src/editor (they are DOM utilities). Rewrite "Layer ownership" to list all ten editor directories with the dependencies the code really has. In eslint.config.js, replace the relative patterns with import/no-restricted-paths zones (or '**/app/**' style patterns) so depth does not matter, and add zones for ui, io, fonts, generators and persistence.
- Second read: All cited imports exist. ESLint patterns are anchored, so rendering/stage's '../../../app/useKeyHeld' is not matched; ui, io, fonts, generators, persistence, color have no rule. Counts: rendering->io/svg is 11 non-test lines (13 with tests), io->rendering 23. Fix gap: useKeyHeld imports app/shortcutKey, which must move too.

#### `DOC/DOC-3` CLAUDE.md says .claude/settings.json runs preflight on git push and gh pr create; the file is empty

- docs, high, effort S, confirmed by second read
- Files: `CLAUDE.md:15`, `CLAUDE.md:24`, `.claude/settings.json:1`, `scripts/preflight.mjs:16`
- Evidence: The committed .claude/settings.json is `{}` and has been since PR 82. The only hook is in the git-ignored .claude/settings.local.json: a PreToolUse hook that matches 'gh pr create' and runs `npm run lint && npm test`, not preflight, and nothing on git push. Nothing in the repo passes --skip-clean-check, which CLAUDE.md:24 says is "used by Claude Code hooks".
- Fix: Either commit the hook: add a PreToolUse Bash hook to .claude/settings.json that runs `node scripts/preflight.mjs --skip-clean-check` for `gh pr create`. Or delete CLAUDE.md lines 15-16 and the "(used by Claude Code hooks)" note, and state that the git pre-push hook is the only gate and PR creation is ungated in a fresh clone.
- Second read: Committed .claude/settings.json is an empty object, unchanged since 12c22dc (PR 82). Git-ignored settings.local.json has one PreToolUse hook: 'gh pr create' runs npm run lint && npm test; nothing on git push. --skip-clean-check appears only in CLAUDE.md and preflight.mjs. Pre-push hook runs preflight.

#### `DOC/DOC-4` Interaction matrix claims e2e coverage that does not exist (4 of 20 rows spot-checked)

- docs, high, effort M, confirmed by second read
- Files: `docs/canvas-interaction-matrix.md:187`, `docs/canvas-interaction-matrix.md:198`, `docs/canvas-interaction-matrix.md:274`, `docs/canvas-interaction-matrix.md:390`, `docs/canvas-interaction-matrix.md:478`, `docs/canvas-interaction-matrix.md:495`, `e2e/editor.transforms.spec.ts:131`, `e2e/editor.shortcuts.spec.ts:609`, `e2e/editor.smoke.spec.ts:95`, `src/editor/rendering/stage/useCanvasViewport.ts:112`
- Evidence: ST-03 (rectangle rotater): the rectangle test asserts rotation 0; only text and image are rotated. ST-14 (Shift-drag constrain): the only Shift in transforms.spec is a shift-click at line 554. CB-04 (same payload pasted twice): no spec pastes one payload twice. VP-05 says "Shift-drag canvas" pans; the code and the linked smoke test pan with Space. Line 478 still lists ST-14 as "fully proven".
- Fix: Add three e2e tests titled with their IDs: ST-03 rotate a rectangle via the rotater; ST-14 Shift-drag an item and assert one axis is unchanged; CB-04 paste the same payload twice and assert offsets of 24 and 48. Rewrite VP-05 as "Space-drag canvas". Until the tests exist, mark those three rows "Gap: no browser test".
- Second read: No e2e title carries ST-03, ST-14, CB-04 or VP-05. transforms.spec rectangle test asserts rotation 0; no Shift body-drag in any spec; no payload pasted twice (unit test only); pan is Space (useCanvasViewport:446, smoke:95). Nuance: groups.spec NI-02/03 rotates a drilled-in rectangle via rotater hook.

#### `DOC/DOC-5` Docs require a cross-browser subset; Playwright is configured for Chromium only

- docs, medium, effort M, not second-checked
- Files: `AGENTS.md:14`, `docs/canvas-interaction-matrix.md:29`, `docs/canvas-interaction-matrix.md:200`, `docs/canvas-interaction-matrix.md:511`, `playwright.config.ts:69`, `e2e/editor.groups.spec.ts:456`, `e2e/editor.export-svg.spec.ts:544`
- Evidence: playwright.config.ts defines one project, chromium. 35 matrix rows carry scope "Cross-browser subset", "Chromium + cross-browser subset" or "Chromium + Firefox" (ST-16). 14 `browserName` guards in two specs (for example `test.skip(browserName !== 'chromium', ...)`) can never fire. ARCHITECTURE.md:61 itself admits Firefox paths have "no browser test".
- Fix: Pick one. (a) Add firefox and webkit projects to playwright.config.ts restricted by `grep: /@cross/`, and tag the subset tests. (b) Delete AGENTS.md:14 and matrix:29, change the 35 Scope cells to "Chromium", and remove the dead browserName guards in editor.groups.spec.ts and editor.export-svg.spec.ts.

#### `DOC/DOC-6` Matrix coverage cannot be verified mechanically and carries a frozen audit log

- docs, medium, effort M, not second-checked
- Files: `docs/canvas-interaction-matrix.md:72`, `docs/canvas-interaction-matrix.md:244`, `docs/canvas-interaction-matrix.md:297`, `docs/canvas-interaction-matrix.md:444`, `docs/canvas-interaction-matrix.md:466`, `docs/canvas-interaction-matrix.md:516`, `scripts/check-e2e-hook-usage.mjs:15`
- Evidence: 114 of 297 rows link to a spec that never mentions the row's ID (all CT, IC, FL and most LY rows). Seven rows (GT-01..03, LY-01, UI-05, UI-08, UI-09) say only "Covered in grouped/rotated suites", breaking the rule at line 72. Lines 466-512 are a one-off audit: a stale "fully proven" list (CS-01..CS-18; CS now ends at 29), duplicate ID tables, commit hashes of fixed flakes. Line 516 says no gaps; 10 rows say "Gap".
- Fix: Delete lines 466-512 and fix line 516. Put each row's ID in the title of the test that proves it, as 183 rows already do. Extend scripts/check-e2e-hook-usage.mjs to parse the matrix and fail when a "Covered in" row's ID is absent from its linked spec, and run it from `npm run lint`.

#### `DOC/DOC-7` reviewer-prompt.md tells the reviewer CI already ran the e2e suite; CI runs no e2e

- docs, medium, effort S, not second-checked
- Files: `.claude/skills/start-review/reviewer-prompt.md:74`, `.github/workflows/ci.yml:23`, `.claude/skills/start-review/author-protocol.md:51`
- Evidence: reviewer-prompt.md:74: "Do not run the full e2e suite; CI already has." ci.yml runs only `npm ci`, `npm run lint`, `npm run typecheck` and `npm test`. E2e runs only in the local pre-push hook, which `git push --no-verify` skips (CLAUDE.md documents that escape hatch). A reviewer trusting "green CI" (author-protocol.md:51) has no e2e evidence.
- Fix: Change line 74 to: "Do not run the full e2e suite: the author's pre-push gate ran it; CI runs lint, typecheck and unit tests only. Run the specs that cover the changed behaviour if in doubt." (Owner's correction, 2026-12-03: an e2e job in ci.yml is not an option; e2e cannot run on GitHub CI (free-tier runners have no usable GPU), so the pre-push gate is the deliberate substitute.)

#### `DOC/DOC-8` ARCHITECTURE.md is 72% text-rendering decision log and has no overview of how the app works

- docs, medium, effort M, not second-checked
- Files: `ARCHITECTURE.md:5`, `ARCHITECTURE.md:36`, `ARCHITECTURE.md:63`, `ARCHITECTURE.md:70`, `ARCHITECTURE.md:73`
- Evidence: 4,137 words in total. Lines 36-81 (bold, emoji, line breaking, rich text, outlines, SVG filters) are 2,986 of them; line 70 is one 267-word bullet. There is no data flow, no store shape, no account of how a pointer event becomes a document change, no export pipeline, and "Layer ownership" omits fonts, io, persistence, generators and color (about 7.9k lines).
- Fix: Move lines 36-81 verbatim into docs/text-rendering.md and docs/svg-export.md. Restructure ARCHITECTURE.md as: 1 What it is, and the stack. 2 Directory map, all ten editor directories plus app. 3 State: EditorState, history, the two stores. 4 Edit flow: pointer, interaction session, transaction, reducer, normalizer, autosave. 5 Render and export flow. 6 Document invariants. 7 Document library. 8 Shell rules. 9 Links to the deep-dive docs.

#### `DOC/DOC-9` README shortcut and feature tables disagree with the code

- docs, medium, effort S, not second-checked
- Files: `README.md:7`, `README.md:163`, `README.md:173`, `README.md:207`, `README.md:208`, `src/app/useEditorShortcuts.ts:172`, `src/app/useEditorShortcuts.ts:192`, `src/app/useEditorShortcuts.test.tsx:652`
- Evidence: README:207 says Shift+Arrow nudges 10px; the code uses 5 and the unit test asserts -5. The tools table omits G (N-gon) and P (Polygon), and the 1/2/3 inspector-tab keys. README:208 "Ctrl+Arrow keys" is really Ctrl+Up/Down, with Shift for front/back. README:7 lists "snap-to-grid"; no grid snapping exists in src. README:163 calls src/styles "CSS modules"; main.tsx imports plain global .css files.
- Fix: Edit the README: 10px to 5px; add G and P tool rows and a "1 / 2 / 3: Properties / Layers / Favorites" row; change the reorder row to "Ctrl+Up/Down (with Shift: to front/back)"; replace "snap-to-grid" with "snapping to other items and the canvas centre"; add n-gon and polygon to the Canvas tools sentence; change "CSS modules" to "Global stylesheets".

#### `DOC/DOC-10` AGENTS.md and CLAUDE.md are disjoint, so each agent sees half the rules

- docs, medium, effort S, not second-checked
- Files: `AGENTS.md:1`, `AGENTS.md:3`, `AGENTS.md:6`, `CLAUDE.md:1`, `.claude/skills/start-review/reviewer-prompt.md:119`
- Evidence: No contradiction and no duplication. AGENTS.md ("for Codex and other agents", last edited 2026-03-19) holds TDD, the matrix contract and the layer rules. CLAUDE.md holds the gate, e2e, fonts and PR review. CLAUDE.md never references AGENTS.md, ARCHITECTURE.md or the matrix, so Claude sessions are never told about the matrix or layer rules. reviewer-prompt.md:119 lists the docs to keep true and omits AGENTS.md.
- Fix: Make AGENTS.md the single file of agent rules by moving CLAUDE.md's sections into it under headings. Reduce CLAUDE.md to one line, `@AGENTS.md`, plus anything Claude-specific (the /start-review section). Add AGENTS.md to the list at reviewer-prompt.md:119.

#### `DOC/DOC-11` README setup omits Git LFS and two scripts

- docs, low, effort S, not second-checked
- Files: `README.md:42`, `README.md:53`, `.gitattributes:1`, `.githooks/post-checkout:2`, `package.json:15`, `package.json:18`
- Evidence: The setup commands are otherwise correct against package.json. Prerequisites lists only Node.js 22+, but bundled .ttf and .otf fonts are LFS objects, and .githooks/post-checkout exits 2 when git-lfs is not installed. The Scripts table omits `npm run preflight` (the push gate) and `npm run lint:e2e-hooks`. README never mentions that `npm install` wires a pre-push hook that runs the whole suite.
- Fix: In README.md add "Git LFS (`git lfs install`): the bundled fonts are LFS objects" under Prerequisites. Add `npm run preflight` and `npm run lint:e2e-hooks` rows to the Scripts table. Add one sentence under Testing: "`npm install` sets a pre-push hook that runs `npm run preflight`; see CLAUDE.md."

#### `DOC/DOC-12` The lint that enforces the matrix's no-hook rule is never run, and its usage line names a file that does not exist

- docs, low, effort S, not second-checked
- Files: `scripts/check-e2e-hook-usage.mjs:7`, `package.json:15`, `scripts/preflight.mjs:20`, `.github/workflows/ci.yml:24`
- Evidence: check-e2e-hook-usage.mjs fails user-flow tests that call dragCanvasHookToPoint, which is the rule in AGENTS.md:11 and matrix:21. The only reference to it is the `lint:e2e-hooks` script in package.json; preflight.mjs and ci.yml run `npm run lint`, which is eslint only. Its header says "Usage: node scripts/check-e2e-hook-usage.js"; the file is .mjs.
- Fix: Change package.json `lint` to `eslint --max-warnings 0 . && node scripts/check-e2e-hook-usage.mjs`, so the gate and CI both run it. Fix the usage line to `.mjs`. If the check is no longer wanted, delete the script and the package.json entry instead.

#### `DOC/DOC-13` poc/ holds a finished migration plan describing files that no longer exist

- docs, low, effort S, not second-checked
- Files: `poc/MIGRATION_PLAN.md:1`, `poc/MIGRATION_PLAN.md:18`, `poc/pixi-seam-test.html:1`
- Evidence: poc/MIGRATION_PLAN.md is the "Konva to PixiJS Migration Plan" from 2026-04-09: "~25 files import from konva", with a table of CanvasScene.tsx, CanvasItemLayer.tsx, ShapeItemView.tsx and others to replace. The migration finished in PR 82 and none of those files exist. The directory is not in README's Project Structure and nothing references it.
- Fix: Delete the poc/ directory (git history keeps it). If the MSAA seam rationale is worth keeping, put two sentences on why WebGL was chosen (no seams between adjacent semi-transparent shapes) into the stack section of ARCHITECTURE.md.

#### `DOC/DOC-14` Core pure solvers take 8-11 positional parameters with no doc comment

- docs, low, effort S, not second-checked
- Files: `src/editor/rendering/interactionGeometry.ts:377`, `src/editor/rendering/interactionGeometry.ts:537`, `src/editor/rendering/interactionGeometry.ts:752`, `src/editor/document/sceneGraph.ts:241`, `src/editor/document/sceneGraph.ts:633`
- Evidence: Newer modules (textLineBreaking, textStroke, vectorTextOutline) document every export. The older pure core does not: solveResizeSession has 11 positional parameters (item, handle, pointer, pointerOffset, siblingItems, stageRect, snapEnabled, threshold, cache, shiftConstrain, scaleContents) and no JSDoc, and solveDragSession is the same. normalizeLeafZIndices and getNextDrilldownNodeId in sceneGraph.ts have none either. A grep suggests the rotate solver at line 752 is the same; I did not open it.
- Fix: Add a two-to-four line JSDoc to solveDragSession, solveResizeSession, solveRotateSession and solvePolygonVertexSession stating the coordinate space of each point, what pointerOffset is, and what the returned preview means. Do the same for normalizeLeafZIndices and getNextDrilldownNodeId. Change the solvers' trailing optional parameters into one options object.

### TOOL: Tooling, CI and e2e support

**Assessment.** Grade: C+. The scripts are small and readable, and the per-run e2e port design is good. But several guards are placebo, and the gate is not coherent.

- Gate: CI runs lint, typecheck and unit tests only. E2e and `vite build` run only in the local pre-push hook, which `--no-verify` bypasses. The Pixi components have no unit tests, so CI never exercises rendering. `lint:e2e-hooks` is wired into nothing.
- Type-check: `e2e/**`, `playwright.config.ts` and `scripts/*.mjs` are in no tsconfig. An ad hoc strict `tsc --noEmit` over e2e reported 60 errors. `src` is checked twice per typecheck, and again inside the e2e build.
- ESLint: `import/no-cycle` is configured but inert for `.ts`; three real cycles exist. Layer rules catch only one directory depth and cover 4 of 10 editor directories. There are no type-aware rules such as no-floating-promises. The 13 eslint-disables are mostly justified; there are no ts-ignores. `no-console` is not needed (24 `console.warn` only).
- Coverage: no thresholds (87.4% lines now); excludes are sensible.
- Stray files: a git-ignored `vite.config.js` at root shadows `vite.config.ts` for Vite.
- Dependencies: none unused or misplaced, except Prettier, which has no config or script.
- Test code in production: not tree-shaken; about 1,700 lines are gated at runtime by `?bb-test=1`.
- `editor.ts`: a grab-bag with dead helpers and hand-copied app types. Its 22 hard waits mostly test the 400 ms double-click threshold and are legitimate.

Not covered: I did not run lint, tests or builds. I skimmed rather than read `rotatedGroups.ts`, `googleFonts.ts`, `persistence.ts`, the Python script body and most specs. I did run a read-only strict `tsc --noEmit` on e2e (output captured to the session scratchpad, outside the repo) and an inline import-graph script.

Beyond the 15 findings, about five low ones: deploy-pages is not gated on CI; six dead `test.skip(browserName !== 'chromium')` calls; no `engines`/.nvmrc (CI Node 22, local 24); `.gitignore` cruft (`tmp`, `.design_spec.md.swp`); `npm start` is a dev server without StrictMode.

**Strengths.**
- The e2e server design is sound: it binds port 0, announces its address on stderr, and Playwright captures it via `webServer.wait`, so parallel checkouts cannot test each other's build (`scripts/e2e-server.mjs`, `playwright.config.ts`).
- The scripts are short, single-purpose and cross-platform: `preflight.mjs` is 69 lines, `run-e2e.mjs` 35, `install-hooks.mjs` 21.
- Suppressions are rare: 13 eslint-disable comments in about 120k lines, most with a reason, zero `@ts-ignore`/`@ts-expect-error`, zero `as any` in non-test source.
- `--max-warnings 0` turns react-hooks/exhaustive-deps and react-refresh warnings into gate failures.
- `src/test/setup.ts` filters React console noise narrowly (only Pixi tags and props) rather than silencing `console.error` wholesale.
- The `src/test` helpers are tiny and all used (`editorStore.ts` by 7 files, `svgExportFakes.ts` by 10).
- `scripts/patch-noto-emoji-keycaps.py` documents its invariant and is backed by a unit test against the bundled font.
- Coverage excludes are sensible, and `.gitattributes` pins `*.snap` to LF so the clean-tree check holds on Windows.
- The e2e storage helpers leave the app for a blank same-origin page before touching IndexedDB, which avoids racing the autosave timer (`gotoStoragePage` in `e2e/support/editor.ts`).

**With a free hand.** One gate, defined once: `npm run check` (lint, typecheck, unit) plus `npm run e2e`, called identically by CI and the hook. CI runs e2e sharded on a runner; the pre-push hook keeps only the fast checks, so a push is not hostage to a ten-minute suite or to an open SSH session. (Owner's correction, 2026-12-03: this is not available; e2e cannot run on GitHub CI (free-tier runners have no usable GPU), so the pre-push gate is the deliberate substitute. The plan keeps e2e in the local gate.)

Two tsconfigs: `src`, and tooling plus e2e. ESLint with working import settings, layer zones generated from one table, and type-aware promise rules.

The test harness as a single lazy-loaded module exposing one typed `window.__BB_TEST__`, whose types e2e imports from src. No DOM hook overlay and no debug-JSON div.

E2e support split by concern (fixtures, canvas, panels, storage), each under about 400 lines.

Prettier either enforced or removed. No emitted files possible at the repo root.

#### `TOOL/TOOL-1` `import/no-cycle` is inert for TypeScript; three import cycles exist

- bug, high, effort S, confirmed by second read
- Files: `eslint.config.js:37`, `eslint.config.js:45`, `src/editor/document/sceneGraph.ts:1`, `src/editor/document/documentDefaults.ts:26`, `src/editor/rendering/transformGeometry.ts:32`, `src/editor/ui/inspector/inspectorFieldHelpers.ts:146`
- Evidence: Settings define only `import/resolver`. `node_modules/eslint-module-utils/ignore.js:17` defaults valid extensions to .js/.mjs/.cjs, so the plugin skips every .ts dependency. Cycles present: sceneGraph&lt;->documentDefaults; transformGeometry&lt;->selectionGeometry/groupTransforms (a 'backward compatibility' re-export); inspectorFieldHelpers&lt;->dimensionsField. Lint was not run to confirm it passes.
- Fix: In eslint.config.js add `settings: { 'import/extensions': ['.ts', '.tsx'], 'import/parsers': { '@typescript-eslint/parser': ['.ts', '.tsx'] } }`, or spread `importPlugin.flatConfigs.typescript.settings`. Run lint, then break the three cycles: delete the re-export blocks in transformGeometry.ts and inspectorFieldHelpers.ts and import from the real modules; move DUPLICATE_ITEM_OFFSET or createGroupNode.
- Second read: Settings hold only import/resolver; ignore.js:17 defaults to .js/.mjs/.cjs and exportMap/builder.js:62 returns null for .ts, so no-cycle bails at `imported == null`. All three cycles are value imports/re-exports (not type-only), read in source. Lint not run; inertness established statically.

#### `TOOL/TOOL-2` A git-ignored, emitted `vite.config.js` shadows `vite.config.ts` for Vite

- bug, high, effort S, confirmed with corrections
- Files: `tsconfig.node.json:3`, `tsconfig.json:21`, `.gitignore:14`, `eslint.config.js:17`, `vite.config.ts:1`
- Evidence: This checkout's root holds vite.config.js, vite.config.d.ts and two .tsbuildinfo files: output of the composite tsconfig.node.json, which has no noEmit. Vite resolves `vite.config.js` before `.ts` (`node_modules/vite/dist/node/chunks/logger.js:152`); Vitest prefers `.ts`. `.gitignore` hides `*.js`/`*.d.ts` repo-wide, so the clean-tree check never sees them.
- Fix: Delete the four stray files. In tsconfig.node.json remove `composite` and add `"noEmit": true`; remove `references` from tsconfig.json. Remove `*.d.ts` and `*.js` from .gitignore and eslint ignores so a stray emit shows as a dirty tree. Drop `eslint.config.js` from the include (ignored without allowJs).
- Correction: All facts hold: the four ignored files exist, Vite lists vite.config.js first, Vitest .ts first. But the .js is currently equivalent to the .ts, no repo script emits it (typecheck passes --noEmit; tsconfig.tsbuildinfo implies an ad-hoc `tsc -b`), and CI/deploy use fresh checkouts. Latent local hazard, not high.

#### `TOOL/TOOL-3` CI never runs e2e or the production build; rendering is verified only by a bypassable local hook

- tooling, high, effort L, confirmed with corrections
- Files: `.github/workflows/ci.yml:24`, `scripts/preflight.mjs:24`, `playwright.config.ts:51`, `src/test/setup.ts:86`, `src/editor/rendering/CanvasStage.test.tsx:1`
- Evidence: ci.yml runs lint, typecheck and `npm test` only. Preflight adds `npm run e2e` (which builds). Unit tests mock `@pixi/react` and stub `getContext` to null; PixiItemLayer, PixiCanvasScene, PixiSelectionOverlay and PixiImageCropOverlay have no unit test file. The 26k lines of e2e run only pre-push on a Windows d3d11 config, with `--no-verify` documented.
- Owner's correction, 2026-12-03: e2e cannot run on GitHub CI (free-tier runners have no usable GPU), so the pre-push gate is the deliberate substitute. The fix that stands is `npm run build` in ci.yml, writing the constraint down, and moving coverage to unit level where CI can see it. The reviewer's original text follows.
- Fix: Add a CI job that runs `npm run e2e -- --forbid-only`: try `windows-latest` with the current flags, or ubuntu with `--use-angle=swiftshader` selected by `process.env.CI` in playwright.config.ts. Shard with `--shard`. If the full suite is too slow or flaky, start with editor.smoke plus the export specs, and at least add `npm run build` to ci.yml.
- Correction: ci.yml runs only lint, typecheck, npm test; e2e runs only in the bypassable pre-push hook; Pixi* components have no unit test files; getContext stubbed null. But deploy-pages.yml does run `npm run build` on push to main, so the build runs in CI post-merge, just not as a PR check.

#### `TOOL/TOOL-4` No tsconfig covers `e2e/`, `playwright.config.ts` or `scripts/`; 60 latent type errors

- tooling, high, effort M, confirmed by second read
- Files: `package.json:11`, `tsconfig.node.json:9`, `e2e/support/editor.ts:1363`, `e2e/editor.image-crop.spec.ts:557`, `playwright.config.ts:23`
- Evidence: `typecheck` runs the app, node and test configs; all include only `src` or vite.config.ts. A strict `tsc --noEmit` over e2e, the Playwright config and canvasTestApi.ts gave 60 errors: 41 implicit-any, plus editor.ts:1363 passing 3 arguments to a 2-parameter function, and `documentItem` missing from the hand-copied StageDebugInfo.
- Fix: Add tsconfig.e2e.json: `{"extends": "./tsconfig.app.json", "compilerOptions": {"types": ["node", "vite/client"]}, "include": ["e2e", "playwright.config.ts", "src/editor/rendering/stage/canvasTestApi.ts"], "exclude": []}` (canvasTestApi.ts supplies the `Window.__BB_TEST__` declaration). Append `&& tsc --noEmit -p tsconfig.e2e.json` to `typecheck`. Fix the 60 errors.
- Second read: All three tsconfigs include only src or vite.config.ts. I ran tsc --noEmit (strict, app options) over e2e, playwright.config.ts and canvasTestApi.ts: exactly 60 errors, 41 TS7006, including editor.ts:1363 TS2554, image-crop:557 documentItem TS2339, playwright.config.ts:23 NO_COLOR. scripts/ is .mjs, also unlinted.

#### `TOOL/TOOL-5` CLAUDE.md describes a Claude Code gate that does not exist as documented

- docs, medium, effort S, not second-checked
- Files: `CLAUDE.md:15`, `CLAUDE.md:24`, `.claude/settings.json:1`, `scripts/preflight.mjs:16`
- Evidence: CLAUDE.md says `.claude/settings.json` triggers the preflight on any `git push` or `gh pr create`. The tracked file is `{}`. The only hook is in git-ignored `.claude/settings.local.json`: it runs `npm run lint && npm test` (no typecheck, no e2e) on `gh pr create` only. `--skip-clean-check` is documented as 'used by Claude Code hooks'; nothing calls it.
- Fix: Either move a real hook into the tracked `.claude/settings.json` (PreToolUse on Bash matching `gh pr create`, running `node scripts/preflight.mjs --skip-clean-check --skip-e2e` from the session's cwd), or delete CLAUDE.md lines 15-16 and the 'used by Claude Code hooks' note. If no hook uses `--skip-clean-check`, remove the flag from preflight.mjs.

#### `TOOL/TOOL-6` ESLint layer rules catch only one directory depth and cover 4 of 10 editor directories

- invariant-violation, medium, effort M, confirmed by second read
- Files: `eslint.config.js:53`, `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/rendering/CanvasStage.tsx:23`, `src/editor/core/editorReducer.ts:11`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`
- Evidence: Rules are `no-restricted-imports` patterns such as `'../../app/*'`, which match only that exact relative depth. `rendering/stage/useCanvasViewport.ts` imports `'../../../app/useKeyHeld'` unflagged. CanvasStage.tsx imports `../state/store`, and core/editorReducer.ts imports `../fonts/*` ('core may depend on document only'). fonts, io, generators, persistence, color and ui have no rule.
- Fix: Replace the four blocks with one `import/no-restricted-paths` rule using `zones` of `{target: './src/editor/<layer>', from: [...]}` built from the ARCHITECTURE.md table; it resolves real paths, so depth is irrelevant. Add zones for the six missing directories and update ARCHITECTURE.md to place them. Move `useKeyHeld` below `app`; fix or allow-list the rest.
- Second read: Patterns are fixed-depth relative strings; rendering/stage/useCanvasViewport.ts imports ../../../app/useKeyHeld, a real violation of 'rendering not app', unflagged. Only document/core/state/rendering of 10 editor dirs have rules. Core->fonts breaks 'document only'; rendering->state is excluded only by omission in ARCHITECTURE.md, not explicitly forbidden.

#### `TOOL/TOOL-7` `lint:e2e-hooks` is orphaned and its pass message overstates what it checks

- misleading-test, medium, effort S, confirmed by second read
- Files: `package.json:15`, `scripts/check-e2e-hook-usage.mjs:16`, `scripts/check-e2e-hook-usage.mjs:81`, `e2e/editor.transforms.spec.ts:71`, `src/editor/rendering/stage/canvasTestApi.ts:408`
- Evidence: No script, hook or workflow calls `lint:e2e-hooks`. It bans only `dragCanvasHookToPoint` in tests with matrix IDs, then prints 'All user-flow e2e tests use real interactions.' Test 'ST-01 ST-02 ... through real canvas interactions' uses `clickItem`/`dragItemTo`, which dispatch synthetic PointerEvent/MouseEvent on the canvas in-page. Its header cites a `.js` filename.
- Fix: Decide one way. Either delete the script and the package.json entry and reword AGENTS.md and test titles to call in-page dispatch what it is; or append `&& npm run lint:e2e-hooks` to `lint` and widen HOOK_CALL_PATTERN to `clickItem|dragItemTo|dragHandle|beginGroupHandleDrag|beginCanvasDrag|dragCanvasHookToPoint`, with `hook-ok:` as the escape.
- Second read: Nothing references lint:e2e-hooks except package.json. Script flags only dragCanvasHookToPoint yet prints 'All user-flow e2e tests use real interactions'; header says .js. clickItem/dragItemTo call window.__BB_TEST__, which dispatches synthetic Pointer/MouseEvents on the canvas. Nuance: that test's ST-02 step does use real page.mouse.

#### `TOOL/TOOL-8` A committed `.only` passes the local gate, and for Playwright nothing ever catches it

- tooling, medium, effort S, not second-checked
- Files: `playwright.config.ts:26`, `scripts/preflight.mjs:23`, `scripts/preflight.mjs:24`, `vite.config.ts:19`
- Evidence: playwright.config.ts has no `forbidOnly`, and preflight runs plain `npm run e2e`: a stray `test.only` runs one of about 374 tests and the gate prints OK. CI does not run e2e, so it never surfaces. Vitest allows `.only` whenever `CI` is unset, which is the local preflight case. No `.only` is committed today.
- Fix: In scripts/preflight.mjs change the steps to `run("npm", ["test", "--", "--allowOnly=false"])` and `run("npm", ["run", "e2e", "--", "--forbid-only"])`. This keeps `.only` usable in ad hoc `npm run e2e` runs while making the gate reject it.

#### `TOOL/TOOL-9` Three near-identical tsconfigs; `src` is type-checked four times per gate

- simplification, medium, effort S, not second-checked
- Files: `tsconfig.app.json:18`, `tsconfig.test.json:3`, `tsconfig.json:1`, `package.json:9`, `package.json:11`, `playwright.config.ts:59`
- Evidence: tsconfig.json and tsconfig.app.json repeat the same 17 compilerOptions. tsconfig.test.json includes `src` with `exclude: []`, a superset of the app pass, so the app pass adds nothing; it does not isolate test types either, since the app config loads `vitest/globals`. `build` re-runs `typecheck`, and the e2e webServer runs `npm run build`.
- Fix: Keep one tsconfig.json for `src` (current options, include `src`); delete tsconfig.app.json and tsconfig.test.json. Set `typecheck` to `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.node.json` (plus the e2e config from TOOL-4). Change the webServer command to `npx vite build && node scripts/e2e-server.mjs`.

#### `TOOL/TOOL-10` Dead tooling code: six e2e helpers, a dead parameter and `poc/`

- dead-code, medium, effort S, not second-checked
- Files: `e2e/support/editor.ts:590`, `e2e/support/editor.ts:623`, `e2e/support/editor.ts:680`, `e2e/support/editor.ts:1676`, `e2e/support/editor.ts:1705`, `e2e/support/editor.ts:1733`, `e2e/support/editor.ts:1356`, `scripts/check-e2e-hook-usage.mjs:77`, `poc/MIGRATION_PLAN.md:1`
- Evidence: Grep finds no caller for createNestedGroupFixture, createMixedShapeTextGroupFixture, createLayersPanelMockParityFixture (about 120 lines), dragRealHandle, dragRealHandleByDelta or expectPropertyValue: about 270 lines. The lint script's error text recommends the dead `dragRealHandle`. `dragCanvasHookToPoint` takes `steps` and passes it to a 2-parameter function. `poc/` is unreferenced; that migration finished in #82.
- Fix: Delete the six functions, the `steps` parameter of dragCanvasHookToPoint, and the `poc/` directory. Un-export helpers used only inside editor.ts (`beginCanvasHookDrag`, `clickCanvasLoadItem`). Fix the message at check-e2e-hook-usage.mjs:77 or remove the script per TOOL-7.

#### `TOOL/TOOL-11` `e2e/support/editor.ts` is a 2,075-line grab-bag with hand-copied app types and repeated boilerplate

- structure, medium, effort M, not second-checked
- Files: `e2e/support/editor.ts:7`, `e2e/support/editor.ts:9`, `e2e/support/editor.ts:16`, `e2e/support/editor.ts:993`, `e2e/support/editor.ts:1071`, `e2e/support/editor.ts:2014`, `e2e/support/persistence.ts:10`
- Evidence: One file holds fixtures (lines 185-805), navigation, canvas gestures, panel helpers, clipboard, downloads and IndexedDB. It redeclares ClickOpts, DragOpts, HandleName, GroupHandleName, APP_CLIPBOARD_MIME_TYPE and the database version, which src exports or defines. The `window.__BB_TEST__` null-check thunk appears 13 times, and `indexedDB.open('billboard-builder', 2)` boilerplate 6 times across e2e.
- Fix: Split into e2e/support/fixtures.ts, canvas.ts, panels.ts, clipboard.ts, downloads.ts and storage.ts, keeping editor.ts as a re-export barrel so specs need no edits. Type-import ClickOpts and friends from `src/editor/rendering/stage/canvasTestApi`; export and import a StageDebugInfo type. Add one `callTestApi(page, method, ...args)` and one `withEditorDb(page, fn)`.

#### `TOOL/TOOL-12` The test harness ships in production, behind two always-equal flags and three interaction channels

- architecture, medium, effort L, not second-checked
- Files: `src/app/editorRuntimeFlags.ts:21`, `src/editor/rendering/CanvasStage.tsx:12`, `src/editor/rendering/CanvasStage.tsx:368`, `src/editor/rendering/stage/canvasTestApi.ts:694`, `src/editor/rendering/stage/CanvasTestHooks.tsx:90`, `e2e/support/editor.ts:1239`
- Evidence: No define or env flag strips test code: canvasTestApi.ts (747 lines), useCanvasDebugSnapshot.ts (480) and CanvasTestHooks.tsx (481) are static imports, enabled by `?bb-test=1`. `debugMode` and `enableCanvasTestHooks` are always the same value. Specs call `setCanvasTestHooksEnabled(page, false)` 86 times to hide the DOM hook overlay the harness mounted.
- Fix: Collapse the two flags into one `testHarness` boolean. Move CanvasStageDebug and CanvasTestHooks into one module loaded with `React.lazy(() => import('./stage/CanvasTestHarness'))` so production users do not download it. Then retire the DOM overlay: port the 11 `dragCanvasHookToPoint` calls and 25 handle `getByTestId` lookups to `__BB_TEST__`, and delete CanvasTestHooks.tsx and `setCanvasTestHooksEnabled`.

#### `TOOL/TOOL-13` Coverage is computed on every test run but enforces nothing

- tooling, low, effort S, not second-checked
- Files: `package.json:13`, `vite.config.ts:24`, `vite.config.ts:26`
- Evidence: `test` is `vitest run --coverage`, with a `text` table and an `html` report, and no `thresholds`. The last report in `coverage/` shows 87.4% statements, 90.4% branches, 86.8% functions. Every gate and CI run pays for V8 instrumentation and prints the table, and no number can fail.
- Fix: Pick one. Enforce: add `thresholds: { lines: 85, functions: 85, branches: 88, statements: 85 }` to `test.coverage` in vite.config.ts and drop the `html` reporter from the gate. Or stop paying: set `test` to `vitest run`, add `"test:coverage": "vitest run --coverage"`, and update README lines 61 and 115.

#### `TOOL/TOOL-14` Prettier is installed but never run; `scripts/*.mjs` have no lint rules

- tooling, low, effort S, not second-checked
- Files: `package.json:53`, `eslint.config.js:23`, `eslint.config.js:24`, `scripts/preflight.mjs:11`, `src/test/setup.ts:44`
- Evidence: `prettier` and `eslint-config-prettier` are devDependencies, but there is no .prettierrc, no format script and no check in lint, preflight or CI. Style has drifted: scripts use double quotes, src single; setup.ts:44 has a one-line method body. The only rule block targets `**/*.{ts,tsx}`, so the .mjs scripts get none.
- Fix: Either add `.prettierrc` (`{"singleQuote": true, "printWidth": 100}`), a `"format:check": "prettier --check ."` script chained into `lint`, and one formatting commit; or remove `prettier` and `eslint-config-prettier`. Add `files: ['scripts/**/*.mjs'], extends: [js.configs.recommended], languageOptions: { globals: globals.node }` to eslint.config.js.

#### `TOOL/TOOL-15` The pre-push hook uploads LFS after a failed gate and fails silently without git-lfs

- error-handling, low, effort S, not second-checked
- Files: `.githooks/pre-push:5`, `.githooks/pre-push:9`, `.githooks/pre-push:13`, `scripts/preflight.mjs:55`
- Evidence: The hook runs the gate, then `command -v git-lfs ... && git lfs pre-push` regardless of the gate result, so LFS objects upload for a push it then rejects. Without git-lfs, `LFS` is 1 and the push is refused with no message. The whole suite runs while git holds the remote connection. `run()` passes args with `shell: true`.
- Fix: Rewrite the hook as `node scripts/preflight.mjs || exit $?`, then `command -v git-lfs >/dev/null 2>&1 || { echo 'git-lfs not found' >&2; exit 2; }`, then `exec git lfs pre-push "$@"`. In preflight.mjs build the command as one string for the shell (`execSync("npm run lint", ...)`).

### TR: Unit tests: rendering

**Assessment.** Grade: B. (Paths below are relative to .)

Comprehensive? The pure layer is well covered: interactionGeometry, interactionSession, hit testing, crop, snapping, text wrapping and ink overhang have dense tests with concrete numbers. The Pixi layer is not: stage/Pixi*.tsx (about 3,500 lines) has no unit test, and the stage-shell tests (CanvasStage, stageDerived, CanvasTestHooks, useCanvasDebugSnapshot) mostly verify the e2e hook DOM and debug JSON, not what the scene is given.

Honesty: no .skip/.only/.todo, no snapshots, no test that mocks its own unit. I found two loops that assert nothing about what their titles claim, one "snaps" test where snapping is a no-op, one title naming a case that is absent, and a handful of not.toBeNull assertions under strong titles. That is a small share of roughly 600 tests.

Readability: titles are mostly plain behaviour sentences. The weak spots are a 3,771-line single describe, copy-pasted fixtures, and a hidden fixture default (100x100 fake stage) that silently decides which move path most drag tests exercise.

Coupling: hook tests read session internals (previewItem, axisLock), which is acceptable since that is the hook's output. CanvasStage.test mocks all of pixi.js and the session hook with an untyped object that has already drifted.

transformGeometry.test.ts: 2 of its 22 tests touch the 47-line module (one on a dead function); the rest test groupTransforms and selectionGeometry through a "backward compatibility" re-export. Misfiled.

useCanvasInteractionSession.test.tsx fakes no Pixi: it calls the hook's handlers with plain-object events and a stub renderer handle. That seam is sound; the only distortion is the stage-size default above.

Not covered: bodies of imageCropGeometry, textInkOverhang, vectorTextOutline, useCanvasViewport and useCanvasDebugSnapshot tests were read by title only; nothing was run, so no coverage numbers. 14 findings reported; none withheld.

**Strengths.**
- No .skip/.only/.todo/.fixme, no snapshot tests, and no test mocks the unit it sits beside (checked by grep over all 52 test files).
- useCanvasInteractionSession.test.tsx needs no vi.mock at all: the hook is driven through CanvasRendererHandle/CanvasPointerEvent stubs, so its ~150 tests exercise real session, geometry and snapping code end to end.
- groupTransforms.test.ts uses metamorphic checks (a rotated resize must equal the upright resize turned by the angle; frame from getGroupResizeFrame must wrap the previews), which is the right pattern for this geometry.
- textMeasurement.test.ts and richTextLayout.test.ts run differential tests against Pixi's own wordWrap on random texts, backing the ARCHITECTURE.md line-breaking invariant with a test that fails on a Pixi upgrade.
- downsampledDropShadowFilter.stock.test.ts pins the private pixi-filters properties the subclass relies on, so the heavy mock in the sibling test cannot silently drift from the real library.
- Regression tests carry issue numbers and concrete values (screen-pixel thresholds at 10% and 800% zoom, lost-release cancellation, locked and generator selections), and most titles state behaviour rather than function names.

**With a free hand.** Keep the pure-geometry and session tests as they are; they are the asset. Change the shape around them. One test file per source module, no barrels, so file size tracks the module. Replace the 3,771-line hook test with topic files over a tiny shared harness whose helpers name the path taken (moveInStage, moveOutsideStage, pressItem). Pull every decision out of the Pixi components into pure functions (item press resolution, text layer building) and test those; leave the components to e2e. Stop unit-testing e2e scaffolding through a fully mocked pixi.js: give CanvasTestHooks and the debug snapshot one thin smoke test each and move the pan-versus-gesture rule into a shared function with its own test. Type every mock against the real return type. Net effect: fewer test lines, and each title checkable against a literal number.

#### `TR/RT-1` "keeps rotated group preview frames aligned across all resize handles" asserts nothing about alignment

- misleading-test, high, effort S, confirmed by second read
- Files: `src/editor/rendering/useCanvasInteractionSession.test.tsx:739-839`, `src/editor/rendering/selectionGeometry.ts:68-80`
- Evidence: The 100-line loop over 8 handles ends with only expect(session.kind).toBe('group-resize') and expect(getSelectionFrameForRotation(session.previewItems, ...)).toBeTruthy(). That function returns null only for an empty item list, so any preview geometry passes. It also `continue`s after a failed kind check.
- Fix: Per handle, compare getSelectionFrameForRotation(session.previewItems, 90, centre).bounds with getGroupResizeFrame(rotatedFrame.bounds, handle, resizeTarget, 90).bounds using toBeCloseTo, as groupTransforms.test.ts:86-92 does. Or delete the test and extend the handle list in groupTransforms.test.ts:51-56 to all eight handles.
- Second read: Only assertions are session.kind and frame toBeTruthy; getSelectionFrameForRotation is null only for empty items. One detail off: expect() throws first, so the `continue` is unreachable narrowing, not a silent skip. Alignment is really checked in groupTransforms.test.ts:86-92 (three handles), so medium severity fits better.

#### `TR/RT-2` "keeps rotated group resize previews tight" is a tautology on the frame helper, not a check of the resize

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/transformGeometry.test.ts:482-527`, `src/editor/rendering/transformGeometry.test.ts:157-174`
- Evidence: For 3 angles x 8 handles it derives `frame` from the previews with getSelectionFrameForRotation, then assertFrameTightAroundItems checks that same frame is the min/max of the same previews' points. A frame built as min/max is tight by construction; wrong buildGroupResizePreviews output still passes. `if (!frame) continue` also skips silently.
- Fix: Replace assertFrameTightAroundItems(previews, frame) with a comparison of frame.bounds against getGroupResizeFrame(bounds, handle, pointer, angle).bounds (toBeCloseTo, 4 fields). Drop the `continue`. Then delete the now-unused itemOutlinePoints and assertFrameTightAroundItems helpers.
- Second read: Frame is built as min/max of the previews' points, then checked against min/max of the same points (itemOutlinePoints equals getItemSelectionPoints for these items). Any buildGroupResizePreviews output passes. Helpers are used only here. `if (!frame) continue` is dead after a throwing expect, not a silent skip.

#### `TR/RT-3` Shift-snapped group rotation of the items is untested; the test that claims it uses an exact 90 degree pointer

- test-gap, medium, effort S, not second-checked
- Files: `src/editor/rendering/transformGeometry.test.ts:434-457`, `src/editor/rendering/groupTransforms.ts:453-460`, `src/editor/rendering/interactionSession.ts:351-365`, `src/editor/rendering/interactionSession.test.ts:644-680`
- Evidence: "...and snaps when requested" drags from straight up to straight right: 90 with or without snap. Its line assertion is x/y expect.any(Number). The 15-degree snap is written twice (items in buildGroupRotatePreviews, frame in rotateGroupPointerDelta); only the frame's is tested. Single-item rotate snaps to 22.5 (interactionGeometry.ts:762): inconsistent, possibly unintended.
- Fix: Make buildGroupRotatePreviews(items, bounds, deltaDegrees) take the angle; compute it once with rotateGroupPointerDelta at interactionSession.ts:1186 and :1266. Add a test with a pointer at about 54 degrees and snap on: every item's rotation and the committed frame rotation equal 60. Ask the owner whether 15 vs 22.5 is intended.

#### `TR/RT-4` transformGeometry.test.ts is misfiled: 20 of 22 tests exercise groupTransforms/selectionGeometry through a compatibility barrel

- structure, medium, effort M, not second-checked
- Files: `src/editor/rendering/transformGeometry.ts:32-47`, `src/editor/rendering/transformGeometry.test.ts:1-16`, `src/editor/rendering/groupTransforms.ts:8`, `src/editor/rendering/selectionGeometry.ts:4`, `src/editor/rendering/selectionGeometry.test.ts:17`
- Evidence: transformGeometry.ts owns getRenderBox and translateRenderBox, then re-exports 10 functions "for backward compatibility"; both source modules import getRenderBox back from it (import cycle). The 749-line test imports everything via the barrel. selectionGeometry.test.ts covers only getRigidTurn. ARCHITECTURE.md:132 forbids compatibility copies.
- Fix: Delete the re-export block. Point interactionSession.ts:23, stage/stageDerived.ts:12, useInteractionDerivedState.ts:5, useCanvasInteractionSession.ts:10 and the tests at the real modules. Move the group tests into groupTransforms.test.ts, the frame/intersect tests into selectionGeometry.test.ts, and keep a ~30-line transformGeometry.test.ts for getRenderBox.

#### `TR/RT-5` Dead code, some of it kept looking alive by its own tests

- dead-code, medium, effort S, not second-checked
- Files: `src/editor/rendering/transformMode.ts:1`, `src/editor/rendering/transformMode.test.ts:1-12`, `src/editor/rendering/transformGeometry.ts:24`, `src/editor/rendering/transformGeometry.test.ts:303-310`, `src/editor/rendering/stage/itemPointerHandlers.ts:11`, `src/editor/rendering/interactionSession.ts:431-460`
- Evidence: Grep over src and e2e: shouldApplyLiveTransform is referenced only by its test; translateRenderBox only by a test titled "translates group frames without recomputing from rendered item bounds" (it adds a delta to a box); createItemPointerDownHandler has no importer; getCanvasConstrainedMarqueeRect has no caller and intersectRenderBoxes only that one.
- Fix: Delete transformMode.ts and its test, translateRenderBox and its test, stage/itemPointerHandlers.ts, and getCanvasConstrainedMarqueeRect plus intersectRenderBoxes. Run typecheck to confirm nothing else referenced them.

#### `TR/RT-6` CanvasStage test titled "for drag, resize, and rotate sessions" has no rotate case and takes its expected values from the production function

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/CanvasStage.test.tsx:606-689`, `src/editor/rendering/CanvasStage.test.tsx:490-604`
- Evidence: `cases` holds group-drag and group-resize only. Expected frames come from getGroupResizeFrame / getSelectionFrameForRotation, the same functions stageDerived calls, read with `?.bounds.x ?? 0`, so a null frame compares against 0. The resize expectation ignores previewItems despite "from preview items". The body repeats the test at :490.
- Fix: Delete the test at :606 (the one at :490 covers drag and resize). If rotate matters, add a group-rotate case to stageDerived.test.ts asserting groupOverlayFrame against literal numbers. In the remaining test replace `?? 0` with a non-null assertion so a missing frame fails.
- Second read: cases holds group-drag and group-resize only; no rotate. Expected values come from getGroupResizeFrame/getSelectionFrameForRotation, exactly what stageDerived.ts:89-103 calls; resize ignores previewItems. Near-duplicate of :490 (only preview rotation differs). `?? 0` is harmless: neither call can return null here.

#### `TR/RT-7` CanvasStage.test mocks the session hook with an untyped, already stale object

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/editor/rendering/CanvasStage.test.tsx:1`, `src/editor/rendering/CanvasStage.test.tsx:7-40`, `src/editor/rendering/CanvasStage.test.tsx:162-193`, `src/editor/rendering/useCanvasInteractionSession.ts:1444-1480`
- Evidence: The mock still has beginLineHandle (no longer returned by the hook) and lacks beginPolygonVertexHandle, beginPolygonEdgeInsert, lastDrilldownSource, marqueeInProgress, selectionHasGenerator, selectionLocked. Nothing types it, so drift is silent. The 30-key literal is written twice. Line 1 says the file "mocks Konva"; it mocks pixi.js and @pixi/react.
- Fix: Write one factory `createMockSession(): ReturnType<typeof useCanvasInteractionSession>` (type-only import), use it in vi.hoisted and in beforeEach via Object.assign, and let the compiler list the missing and extra keys. Fix the header comment.
- Second read: Hook return (ts:1444-1480) has no beginLineHandle (it exists nowhere else in the repo) and has the six keys the mock lacks. The mock is an untyped vi.hoisted literal, 30 keys, repeated in beforeEach at :162-193. Line 1 says Konva; the file mocks pixi.js and @pixi/react.

#### `TR/RT-8` Stage-shell unit tests verify the e2e hook DOM and debug JSON; the real Pixi press path has no unit test

- test-gap, medium, effort M, not second-checked
- Files: `src/editor/rendering/CanvasStage.test.tsx:287-488`, `src/editor/rendering/stage/CanvasTestHooks.tsx:279`, `src/editor/rendering/stage/PixiItemLayer.tsx:1386-1403`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:511-513`, `src/editor/rendering/CanvasStage.tsx:208-232`
- Evidence: Six CanvasStage tests fire mouseDown on canvas-*-hook test ids and read stage-debug JSON; they exercise CanvasTestHooks' own `button === 1 || spacebarHeld` branches (6 copies). The shipped decision lives in PixiItemView.handleMouseDown and the overlay's `button !== 0` guards, untested. 10 of buildStageDerivedState's 12 outputs feed only hooks and debug.
- Fix: Extract the press decision from PixiItemView.handleMouseDown into a pure `resolveItemPress({locked, pressMode, button, altKey, lastClick, press})` next to isItemDoubleClick in stage/itemDoubleClick.ts and unit-test pan/canvas/alt/double-click outcomes. Have CanvasTestHooks call one shared `isPanPress(button, spacebarHeld)` instead of six inline copies.

#### `TR/RT-9` Text layer building (shadow/stroke/fill order, alphas, fragment layout) is 320 lines of untested logic inside PixiItemLayer.tsx

- test-gap, medium, effort M, not second-checked
- Files: `src/editor/rendering/stage/PixiItemLayer.tsx:246-342`, `src/editor/rendering/stage/PixiItemLayer.tsx:373-567`, `ARCHITECTURE.md:67-69`
- Evidence: buildTextLayers and buildRichTextFragments are module-private functions returning plain data (key, style, x, y, resolution, alpha). They implement the documented outline rules: lowest-first shadow, stroke, fill; opaque paint with whole-text alpha; one resolution for all. No test imports PixiItemLayer; only e2e pixel checks would notice a wrong order or alpha.
- Fix: Move both functions and PixiTextLayer to stage/textLayers.ts and export them. Add tests in jsdom (measureTextRasterPadding returns 0 there): plain text gives ['fill']; stroke gives ['stroke','fill']; stroke plus shadow gives ['shadow','stroke','fill'] with shadow style alpha 1 and layer alpha = shadow alpha; all layers share resolution.

#### `TR/RT-10` Small pure modules and documented rules with no test

- test-gap, low, effort S, not second-checked
- Files: `src/editor/rendering/imageAdjustments.ts:24`, `src/editor/rendering/domUtils.ts:1-39`, `src/editor/rendering/renderer/normalizePixiEvent.ts:13`, `src/editor/rendering/textLineBreaking.ts:254-281`, `src/editor/rendering/selectionGeometry.ts:230-261`
- Evidence: No test file imports imageAdjustments, domUtils (isEditableTarget, isTextEntryTarget decide Escape and undo routing) or normalizePixiEvent. textBlockTop and alignedLineLeft are named in no test. itemIntersectsSelectionRect has one 3-assert test; the commented rule that a marquee inside a U-shaped open line selects nothing, and a marquee wholly inside a closed shape, are unchecked.
- Fix: Add imageAdjustments.test.ts (defaults inactive; brightness 150 gives 0.5; tint hex to rgb), domUtils.test.ts (input, range input, contenteditable, data-editor-interactive), a textLineBreaking.test.ts for textBlockTop/alignedLineLeft per alignment including overflow, and two selectionGeometry cases: marquee in the mouth of a U line is false, marquee inside a rectangle is true.

#### `TR/RT-11` Hook-test fixture default (100x100 fake stage) silently routes most drag tests through the outside-the-stage fallback

- misleading-test, medium, effort M, confirmed with corrections
- Files: `src/editor/rendering/useCanvasInteractionSession.test.tsx:66-104`, `src/editor/rendering/useCanvasInteractionSession.test.tsx:1008-1016`, `src/editor/rendering/useCanvasInteractionSession.test.tsx:1384-1385`, `src/editor/rendering/useCanvasInteractionSession.ts:784-788`
- Evidence: handleWindowMouseMove returns early when the client point is inside the stage. makeStageRef defaults to 0..100, so the 28 window 'mousemove' dispatches at points like (584,180) only advance sessions because they count as outside. The normal in-stage path (handleStagePointerMove) is used 10 times. Only one describe comments on this.
- Fix: Default makeStageRef to 1000x1000. Add helpers moveInStage(result, point, modifiers) calling handleStagePointerMove and moveOutsideStage(point) dispatching the window event. Switch ordinary drag tests to moveInStage and keep window dispatches only in tests whose title is about leaving the stage or the window fallback.
- Correction: Facts hold: 100x100 default, 28 window mousemove dispatches, 10 handleStagePointerMove calls, one comment (:1384). But about 5 dispatches are deliberately outside-stage tests, and both paths end in advanceSessionAtPointer, so results are not falsified. Fixture-realism issue, low severity, not a misleading test.

#### `TR/RT-12` Keyboard modifier tracking in the session hook is an identity function; its two tests only pin `??`

- simplification, low, effort S, not second-checked
- Files: `src/editor/rendering/useCanvasInteractionSession.ts:290`, `src/editor/rendering/useCanvasInteractionSession.ts:770-774`, `src/editor/rendering/useCanvasInteractionSession.ts:1093`, `src/editor/rendering/useModifierKeys.test.tsx:7-28`, `src/editor/rendering/stage/useCanvasViewport.ts:113-119`
- Evidence: Every resolveModifierKeys call passes event booleans for each field its consumer reads (crop advance takes ctrl/shift only), so tracked state never wins; yet the hook adds three capture listeners and re-renders the 1,481-line hook on each modifier key. useModifierKeys.test never asserts Shift was tracked. useCanvasViewport's inline onBlur re-subscribes listeners every render.
- Fix: In useCanvasInteractionSession drop useModifierKeys and read altKey/ctrlKey/shiftKey straight off the event; delete the test at useCanvasInteractionSession.test.tsx:1458. Reduce useModifierKeys to what useCanvasViewport needs (tracked altKey plus blur reset), keep onBlur in a ref, and test keydown, keyup and blur.

#### `TR/RT-13` Weak assertions under strong titles in four tests

- misleading-test, low, effort S, confirmed by second read
- Files: `src/editor/rendering/stage/CanvasTestHooks.test.tsx:93-163`, `src/editor/rendering/stage/stageDerived.test.ts:62-98`, `src/editor/rendering/interactionSession.test.ts:124-137`, `src/editor/rendering/useCanvasInteractionSession.test.tsx:2441-2485`
- Evidence: "forwards ... shape handle, and group overlay events" asserts beginResize and beginGroupDrag were NOT called; beginRotate is an anonymous vi.fn(). "derives group overlay geometry" is four not.toBeNull. "without a frame or enough items" tests one combined case. "Escape before selection-climb" never checks propagation stopped or that selection was untouched.
- Fix: Name the beginRotate mock and assert its call; add a left-button group overlay press asserting beginGroupDrag. Assert groupOverlayFrame bounds and rotation 15 literally. Split the null-session test into no-frame and one-item cases for drag, resize and rotate. In the Escape test assert event.defaultPrevented and onSelectNode not called.
- Second read: All four as described: beginRotate is anonymous and unasserted, group overlay press is button 1 (pan); group geometry is four not.toBeNull; only createGroupDragSession with one item and null frame together; Escape test checks cropSession and onUpdateItem only. Fix caveat: defaultPrevented needs a cancelable KeyboardEvent.

#### `TR/RT-14` 3,771-line single describe with copy-pasted fixtures and helpers duplicated across test files

- duplication, low, effort M, not second-checked
- Files: `src/editor/rendering/useCanvasInteractionSession.test.tsx:24-64`, `src/editor/rendering/transformGeometry.test.ts:33-69`, `src/editor/rendering/useCanvasInteractionSession.test.tsx:451-455`, `src/editor/rendering/stage/stageDerived.test.ts:35-43`, `src/editor/rendering/textMeasurement.test.ts:340`
- Evidence: rotatePoint and mapPointBetweenFrames are defined identically in two test files. The "apply onUpdateItems changes to items" block appears 9 times and the same createImageItem data-URL fixture 11 times in the hook test; the identity viewport stub 9 times in stageDerived.test; textMeasurement.test inlines the canvas spy twice beside its own withCanvasMeasurement helper.
- Fix: Create src/editor/rendering/testSupport.ts with rotatePoint, mapPointBetweenFrames, makeStageRef, makeStageEvent, applyUpdates(items, mock) and a cropImage() fixture. Split the hook test into files by its existing describe topics (create, drag, group frame, marquee, drill-in, crop, snapping, locked, alt-cycle, lost release). Hoist one identityViewport const in stageDerived.test.

### TD: Unit tests: document, core, state, persistence, fonts, io

**Assessment.** Grade: B+. Repo root: . Method: every title in scope mapped, smells grepped, about 25 of 60 test files read in full or large part (biggest first). No tests or coverage were run.

Comprehensive? Mostly yes. document, core, fonts and io/svg are tested at behaviour level with real bundled fonts, injected fakes and table-driven cases derived from the generator specs. Real gaps: seven of nine generators have no draw test, and two of the three IndexedDB stores are never instantiated in a unit test.

Honesty: no skip/only/todo, no test that mocks its own unit, and one meaningful snapshot. The dishonest tests cluster in the first describe of store.test.ts, two schema tests and one selector test.

Readability: good. Fixtures are small factory calls; mocks are few. Duplication is in helpers (loadFont in 7 files, exportText in 4) and constant-pinning tests.

Coupling: low. Exceptions are SVG regexes that depend on attribute order and the bands legacy test, which compares full canvas call sequences.

Specific questions:
- color: fine. hexColor.ts is 46 lines; the rest is a name table.
- generators: the gap is real (finding GEN-1).
- store.test vs editorReducer.test: lines 30-317 of store.test.ts retest the reducer's `applyEditorCommand`; two tests are verbatim duplicates. The rest tests store-only logic (nudge, duplicate, vertex delete) and is valuable.
- No test file: clampFinite, textPadding, documentCodec, imageAdjustments, itemStyleScale, svgColor, svgEscape, svgPrimitives, documentPreview (all hit indirectly); documentLibraryStore's IndexedDB class and seven generators (not hit).
- Persistence: no fake-indexeddb; a hand-rolled 125-line mock.
- Random-text tests: seeded (LCG, seed 20261117), deterministic.

Not covered: googleFonts tests, documentFontBytes, svgTextStroke/Fallback/RichText bodies, favoriteLibraryService beyond titles.

Not listed (4, all low): the bands legacy test's 50-line copy of old draw code; untested `updateSelectedGroup` and session actions; documentDefaults.test.ts testing sceneGraph functions; no direct test for itemStyleScale.

**Strengths.**
- No .skip/.only/.todo anywhere in scope, and no test that mocks the unit it tests; module mocks are of collaborators only (browserFontLoader, googleFontsApi, an opentype.parse wrapper).
- SVG export is tested through dependency injection (src/test/svgExportFakes.ts: a fake measurer and a fake outline font whose path encodes the pen position), so the layout assertions are exact numbers, not snapshots.
- glyphSubstitution.test.ts pairs a hand-built, readable GSUB font for each lookup type with checks against real bundled fonts (Albertus, Barlow, Linefont), plus malformed-table cases.
- documentNormalizer.test.ts derives its generator cases from getAllGenerators(), so a new integer field is covered without editing the test.
- Legacy-format migrations (old line shape, scanlines alpha, uncentred bands, missing padding/crop/blur) each have a test at both the normalizer and the parse level.
- Store tests for nudge, duplicate, lock and vertex sub-selection assert user-visible outcomes and undo-step counts, and cite the issue numbers they pin.
- The property-style wrap tests use a fixed-seed LCG, so they are deterministic.
- UploadedFontPersistenceService tests cover the save-overlapping-prune race explicitly.

**With a free hand.** Three changes. First, every persistence store would be tested through one contract suite run against the real IndexedDB class (via fake-indexeddb) and its in-memory twin, so the in-memory store is proven equivalent instead of assumed. Second, store.test.ts would test only what the store adds (nudge, duplicate, vertex delete, lock), and those rules would move into core as pure functions returning commands, as selectionLock and textStyleToggle already do; the store test then shrinks to wiring. Third, generators would share one table-driven test over getAllGenerators() with a shared recording context, and identity-preservation of normalization (the same input object back when nothing changes) would be a single property test over every item kind and generator, since rendering depends on it. Test helpers (bundled font loading, SVG text export, seeded random) would live once in src/test.

#### `TD/UT-1` Scanlines layers get new params on every edit, so they are redrawn and re-uploaded each time; the test that should catch it uses toMatchObject

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/document/documentNormalizer.ts:239`, `src/editor/document/documentNormalizer.test.ts:728`, `src/editor/document/documentNormalizer.test.ts:766`, `src/editor/generators/useGeneratorCanvas.ts:32`, `src/editor/rendering/stage/PixiItemLayer.tsx:1163`, `src/editor/core/editorReducer.ts:101`
- Evidence: normalizeGeneratorParams returns `{ ...params, opacity: clamp }` for any scanlines layer with an opacity, a new object each time. The reducer normalizes the whole document on every command; useGeneratorCanvas and texture.source.update() key on params identity. The bands test asserts toBe 'so the layer is not drawn again after every edit'; the scanlines test only toMatchObject. Read statically, not profiled.
- Fix: In normalizeGeneratorParams return `params` unchanged when the clamped opacity equals params.opacity. Change the test at documentNormalizer.test.ts:728 to `toBe(scanlines.generatorParams)`, and add an it.each over getAllGenerators() asserting that normalizing default params returns the same generatorParams object.
- Second read: documentNormalizer.ts:239-240 always spreads scanlines params; bands and others return the same object. applyDocumentCommandWithEffects normalizes before and after every document command, no structural sharing in store.ts. useGeneratorCanvas and PixiItemLayer:1163-1167 key on params identity. Test :740 uses toMatchObject. Scanlines only; selection-only actions unaffected.

#### `TD/UT-2` Two of three IndexedDB stores have no unit test; the third runs against a hand-rolled mock that cannot show transaction behaviour

- test-gap, medium, effort M, not second-checked
- Files: `src/editor/persistence/indexedDbCanvasStore.test.ts:13`, `src/editor/persistence/indexedDbCanvasStore.test.ts:182`, `src/editor/persistence/documentLibraryStore.ts:47`, `src/editor/persistence/uploadedFontPersistenceService.ts:49`, `src/editor/persistence/documentLibraryService.test.ts:42`
- Evidence: IndexedDbDocumentLibraryStore (key prefixes, the IDBKeyRange in keysWithPrefix, getAll) and IndexedDbUploadedFontStore are instantiated in no test; every service test uses InMemoryDocumentLibraryStore or vi.fn stores. The canvas store's harness (lines 13-136) shares one transaction object. Its 'round-trips read, write, and clear' test reads a canned 'saved' before writing 'next': nothing round-trips.
- Fix: Add fake-indexeddb as a devDependency. Write one contract suite (write/read/list/remove, preview kept on null, prefix isolation from 'current') and run it against both InMemoryDocumentLibraryStore and IndexedDbDocumentLibraryStore. Do the same for the canvas and uploaded-font stores, then delete createDbRequest/createDatabaseHarness.

#### `TD/UT-3` withEditorObjectStore resolves writes before the transaction commits and never closes the database on error or abort

- bug, medium, effort S, confirmed by second read
- Files: `src/editor/persistence/indexedDbEditorDatabase.ts:77`, `src/editor/persistence/uploadedFontPersistenceService.ts:74`, `src/editor/persistence/indexedDbCanvasStore.test.ts:276`
- Evidence: It resolves in request.onsuccess; only transaction.oncomplete calls database.close(), and onerror/onabort reject without closing. IndexedDbUploadedFontStore uses it for put, delete and clear, so a font save resolves even if the transaction aborts afterwards (quota is the likely case for font bytes). The reject after resolve is a no-op. No test asserts close on failure.
- Fix: Make write/delete/clear in IndexedDbUploadedFontStore use withEditorStoreTransaction, which already resolves on oncomplete and closes on failure. In withEditorObjectStore, call database.close() in onerror and onabort, and wrap database.transaction() in try/catch as its sibling does. Add a test that a failed read closes the database.
- Second read: withEditorObjectStore resolves in request.onsuccess, closes only in oncomplete; onerror/onabort reject without close; a synchronous transaction() throw also leaks. Font store put/delete/clear use it; canvas writes use withEditorStoreTransaction. Only close assertion in tests is the upgrade test (:179); :276 asserts rejection only.

#### `TD/UT-4` A working copy the schema rejects is deleted silently, and no test checks that what the inspector accepts passes the schema

- error-handling, medium, effort M, not second-checked
- Files: `src/editor/persistence/canvasPersistenceService.ts:21`, `src/editor/persistence/canvasPersistenceService.test.ts:101`, `src/editor/document/documentSchema.ts:48`, `src/editor/document/documentSchema.ts:322`
- Evidence: load() catches any parse or Zod error, calls store.clear() and returns null; the only test feeds '{oops'. The schema has bounds (min(1), max(1), version literal 2) the normalizer does not all enforce. I compared generator text bounds with the schema by hand and found no mismatch today, so this is a hazard, not a known loss. DocumentLibraryService.loadDocument throws instead.
- Fix: Stop clearing in load(): throw or return a 'corrupt' result and let runEditorStartup decide, leaving the stored string in place until the next save overwrites it. Add a table test: for each generator range field set textMin and textMax (where finite), run through applyEditorCommand, serialize, and expect parseProjectDocument not to throw.

#### `TD/UT-5` store.test.ts 'editor command reducer' block retests the reducer, with a title its body does not check and an assertion on an untouched store

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/editor/state/store.test.ts:31`, `src/editor/state/store.test.ts:65`, `src/editor/state/store.test.ts:176`, `src/editor/state/store.test.ts:198`, `src/editor/core/editorReducer.test.ts:144`, `src/editor/core/editorReducer.test.ts:200`
- Evidence: Lines 30-317 call `applyEditorCommand`, a core function re-exported by store.ts. ':31 adds an item and selects it immediately' asserts only a leaf count. ':65' passes clear_selection to the pure function, then asserts selectedNodeIds on the global store, which nothing touched. ':176' and ':198' are verbatim copies of editorReducer.test.ts :200 and :144. The block has no store reset.
- Fix: Delete store.test.ts :31, :176 and :198. Move the remaining applyEditorCommand tests (reorder, canvas resize of generators, delete, line stroke clamp) into editorReducer.test.ts. Drop the selectedNodeIds assertion at :99. Move the loadDocument test at :273 into 'editor store history', which resets the store.
- Second read: store.ts:51 re-exports core applyEditorCommand. :31 asserts only leaf count. :65 runs clear_selection through the pure function then reads the untouched global store (:99). :176 and :198 match editorReducer.test :200 and :144 apart from whitespace and a variable name. Describe 30-317 has no beforeEach; :273 dispatches unreset.

#### `TD/UT-6` Seven of nine generators have no draw test

- test-gap, medium, effort M, not second-checked
- Files: `src/editor/generators/shapesGenerator.ts:84`, `src/editor/generators/burstGenerator.ts:47`, `src/editor/generators/noiseGenerator.ts:23`, `src/editor/generators/flatGridGenerator.ts:39`, `src/editor/generators/bandsGenerator.test.ts:11`
- Evidence: Only bands and scanlines have test files. No unit test imports the burst, flatGrid, noise, perspectiveGrid, shapes, vignette or zigzags modules. Their early returns (opacity/intensity/count &lt;= 0), seedOverride precedence, flatGrid's offset wrap and noise's physical-pixel sizing run only in e2e, if at all. generatorRasterizer.test.ts passes a vi.fn as draw.
- Fix: Move createRecordingContext from bandsGenerator.test.ts to src/test/recordingContext.ts. Add generators/allGenerators.test.ts with it.each(getAllGenerators()): default params draw something; save and restore counts match; the same seed gives the same calls; seedOverride beats seed; zero opacity/intensity/count draws nothing. Add one flatGrid offset-wrap case.

#### `TD/UT-7` Two schema tests cannot fail for the reason they name

- misleading-test, low, effort S, confirmed with corrections
- Files: `src/editor/document/documentSchema.test.ts:33`, `src/editor/document/documentSchema.test.ts:180`, `src/editor/document/documentCodec.ts:35`
- Evidence: 'rejects unsupported document versions' parses `{ version: 3 }` alone; it throws for the missing canvas, background, nodes and fonts whatever the version rule is. 'does not serialize selection' builds a document with no selection (ProjectDocument has no such field; documentToFileDto writes a fixed list of keys) and asserts `serialized.selectedNodeIds` is undefined.
- Fix: Version test: take JSON.parse(serializeProjectDocument(createDefaultProjectDocument())), set version to 3, expect a throw, and expect the same object with version 2 to parse. Delete the selection test, or replace it with `expect(Object.keys(serialized).sort())` equal to the six DTO keys.
- Correction: Version test confirmed: schema requires canvas, background, nodes, fonts, so {version:3} throws regardless; no other test checks version. Selection test is vacuous today (no such field, fixed DTO keys, nothing selected) but would fail if that exact key were ever added, so 'cannot fail' overstates it.

#### `TD/UT-8` selectors.test 'in document order' asserts selection order; the group branch of selectSelectedItems is untested

- misleading-test, low, effort S, confirmed by second read
- Files: `src/editor/core/selectors.test.ts:41`, `src/editor/core/selectors.ts:47`
- Evidence: The test selects [items[1], items[0]] and expects [items[1].id, items[0].id]: selection order, the reverse of document order. selectSelectedItems maps over selectedNodeIds, so that is what it returns. Its other branch, a selected group expanding to its leaves via collectLeafItems, has no test here, and neither do selectSelectedGroup or selectSelectedNodes.
- Fix: Rename the test to 'returns the selected items in selection order'. Add one test with a group and a loose item selected that expects the group's leaves followed by the item, and one for selectSelectedGroup returning the group and undefined for a leaf.
- Second read: selectors.test.ts:41-46 selects [items[1], items[0]] and expects that same order, the reverse of document order; selectSelectedItems maps selectedNodeIds. No test anywhere names selectSelectedGroup or selectSelectedNodes; the group branch is unexercised (TextControls.test uses selectSelectedItems only as wiring with text items).

#### `TD/UT-9` Exports that only tests use, or nothing uses

- dead-code, low, effort S, not second-checked
- Files: `src/editor/core/editorReducer.ts:715`, `src/editor/core/editorReducer.ts:90`, `src/editor/core/editorReducer.ts:686`, `src/editor/core/editorActions.ts:24`, `src/editor/state/store.ts:51`, `src/editor/document/sceneGraph.ts:629`, `src/editor/document/sceneGraph.ts:97`
- Evidence: Grep over src and e2e: ensureFontRegistered has no caller, and applyDocumentCommand is called only by it. The 'reset_editor' history action is dispatched nowhere and tested nowhere. collectSelectableNodeIds has no reference. getParentNodeId is referenced only by sceneGraph.test.ts:215. applyEditorCommand is called only by the two test files; store.ts re-exports it and ensureFontRegistered.
- Fix: Delete ensureFontRegistered, applyDocumentCommand, the reset_editor action and its case, collectSelectableNodeIds, getParentNodeId (with its two assertions) and the re-export line store.ts:51. Keep applyEditorCommand in editorReducer.ts as a test convenience, imported from core only.

#### `TD/UT-10` The same constants and spec lists are pinned in several tests, some in a file about something else

- duplication, low, effort S, not second-checked
- Files: `src/editor/document/documentNormalizer.test.ts:862`, `src/editor/document/documentNormalizer.test.ts:873`, `src/editor/generators/generatorLimits.test.ts:26`, `src/editor/generators/generatorLimits.test.ts:34`, `src/editor/document/documentDefaults.test.ts:148`, `src/editor/generators/scanlinesGenerator.test.ts:16`, `src/editor/core/editorState.test.ts:11`
- Evidence: documentNormalizer.test.ts :862 and :873 never call the normalizer; they list the integer generator fields, the same list generatorLimits.test.ts:26 holds. Scanlines defaults are asserted literally in two files. editorState.test.ts spells out the default session twice. `expect(MAX_GENERATOR_COUNT).toBe(1_000_000)` and `expect(MAX_CANVAS_DIMENSION).toBe(16384)` restate constants.
- Fix: Delete documentNormalizer.test.ts :862-886, documentDefaults.test.ts :148-158, generatorLimits.test.ts :34-36, the MAX_CANVAS_DIMENSION line at documentNormalizer.test.ts:643, and the first test of editorState.test.ts (the second covers it).

#### `TD/UT-11` Store test 'enables Group and the layer-order buttons' rebuilds App.tsx's wiring inside the test

- misleading-test, low, effort S, confirmed by second read
- Files: `src/editor/state/store.test.ts:753`, `src/App.tsx:165`, `src/App.tsx:263`
- Evidence: The test's local `toolbar()` calls resolveActionNodeIds, canGroupNodes and canReorderNodes itself ("what the toolbar is told"). The real wiring is three lines in App.tsx. If App.tsx stopped resolving the selection first, which is the regression the title describes, this test would still pass.
- Fix: Add `selectionActionAvailability(nodes, selectedNodeIds): { canGroup, canReorder }` to sceneGraph.ts next to resolveActionNodeIds. Call it from App.tsx:165 and from this test in place of the local helper.
- Second read: Test's local toolbar() (:755-762) recomputes resolveActionNodeIds/canGroupNodes/canReorderNodes; App.tsx:165,263-264 is never exercised. e2e and App tests only cover Group disabled for no/single/mixed-parent selections, which hold without resolving. The group-plus-own-child case (reorder enabled) has no test through App.

#### `TD/UT-12` Test helpers copied between files: loadFont in 7, exportText in 4, the seeded random in 2

- duplication, low, effort S, not second-checked
- Files: `src/editor/io/svg/svgText.test.ts:12`, `src/editor/io/svg/glyphOutline.test.ts:30`, `src/editor/io/svg/exportToSvg.test.ts:14`, `src/editor/io/svg/glyphSubstitution.test.ts:1089`, `src/editor/io/svg/svgTextStroke.test.ts:15`, `src/editor/io/svg/svgTextSynthetic.test.ts:15`, `src/editor/rendering/textMeasurement.test.ts:79`, `src/editor/test/svgExportFakes.ts:1`
- Evidence: Seven io/svg test files each define the same `readFileSync(resolve('src/assets/fonts', file))` plus buffer slice. svgTextStroke and svgTextSynthetic have near-identical exportText helpers; svgTextFallback and svgTextSubstitution have variants. The M-position regex is re-derived as glyphPositions, glyphBoxes and penPositions. The LCG with seed 20261117 is copied into richTextLayout.test.ts:181.
- Fix: Add src/test/bundledFonts.ts with `loadBundledFontBytes(file): ArrayBuffer` and use it in the seven files. Move one `exportTextSvg(overrides, { font, synthetic, measurer })` and one `glyphPositions(svg)` into src/test/svgExportFakes.ts. Add `seededRandom(seed)` to src/test and use it in both wrap tests.

#### `TD/UT-13` Three hex colour parsers with different fallbacks; the generator one's fallback and 3-digit path are untested

- duplication, low, effort M, not second-checked
- Files: `src/editor/color/hexColor.ts:10`, `src/editor/generators/colorUtils.ts:8`, `src/editor/document/richText.ts:50`, `src/editor/generators/colorUtils.test.ts:5`
- Evidence: parseHexColor takes 6 or 8 digits and falls back to opaque black. parseColorChannels in generators takes 3, 6 or 8 and falls back to opaque white. parseRichTextColor takes 3, 4, 6 or 8 and returns null. So one invalid stored colour is black in SVG paint and white in a generator. colorUtils.test.ts never feeds rgba or mixColor an invalid or 3-digit colour.
- Fix: Make color/hexColor.ts the one parser: add 3- and 4-digit expansion there, have parseColorChannels call parseHexColor and derive r, g, b from its hex, and have parseRichTextColor reuse the same digit expansion. Pick one fallback and add tests for invalid, 3-digit and upper-case input.

### TA: Unit tests: app and UI

**Assessment.** Grade: B. Scope: 53 test files (~14k lines). I listed every title, ran smell greps (no .skip/.only/.todo, no snapshots, no assertion-free tests), read App.test, App.integration, useEditorController.test, most of useEditorShortcuts.test, useCanvasPersistence/useFileIOController/inspectorControls tests and src/test/* in full, and sampled about 15 more. Not read: DocumentLibraryDialog, UnsavedChangesDialog, useKeyHeld (beyond the header), useWheelStep, useListReorder, favoritesSort, librarySort, editorStartup and documentLibrarySession test bodies. Coverage claims rest on greps, not a coverage run.

Comprehensive? Mostly. The library controller, startup, shortcuts-by-issue-number, Google font and dialog tests are behaviour specs against real stores with mocks only at the IO edge. Gaps: favourite delete/rename/recolour, several shortcut branches, toolbar button clicks, autosave failure, the busy input lock.

Honest? No fake tests found. The problems are overclaiming titles (wraparound never wrapped, order checked with arrayContaining, one test that passes because the fixture helper normalizes) and one overclaiming file: App.integration mocks more modules (11) than App.test (6), Pixi and findMissingFonts included.

Readable? The newer files are; the older cohort (SelectionInspector, PropertiesPanel, LayersInspectorTab, the useEditorController omnibus test) repeat 7–14-prop renders 75 times and carry three copies of the same 60–90-line mock scaffold.

Mocked wiring: every src/editor/ui component is prop-driven, so all ~350 UI tests pass callbacks as vi.fn() and would pass with App.tsx wiring broken. Only the 24 App tests and e2e guard the wiring. That design is fine, but several callbacks are never asserted at any unit level.

Interactions: roughly 620 user-event calls to 230 fireEvent. fireEvent-only files are App.integration, inspectorControls.test and FavoriteRow.test; hooks are driven by calling actions directly, which is appropriate.

Untested files are covered through parents, except useFavoritesController and ToolPalette's generator menu.

Outside scope, noted in passing: ARCHITECTURE.md lines 18 and 127 still say Konva; useFileIOController is not a hook, so its test needs an eslint-disable. I had about four more low-value findings: real-time waits in FavoriteRow.test, no store reset in useEditorShortcuts.test, pinned generator slider constants, and settleRender's 133-line test for a one-line helper.

**Strengths.**
- useDocumentLibraryController.test.tsx (54 tests) runs the real editor store, real session store and real in-memory library service, mocking only projectFile, capturePreview and confirmLeave. Titles read as the ARCHITECTURE.md invariants (Save/Discard/Cancel, busy exclusivity, failed save calls the switch off).
- No .skip/.only/.todo, no snapshot tests and no assertion-free tests anywhere in scope.
- Inspector tests assert the patch an updater produces (expectLatestChange calls the function with the item) instead of pinning call shapes, so they survive refactors.
- Regression tests carry issue numbers and state the user-visible rule (#52, #53, #54, #93, #104 in useEditorShortcuts.test.tsx), including the preventDefault result of each key.
- Dialog, picker and toolbar tests query by role and name and drive with user-event; Toolbar.test.tsx's renderToolbar(overrides) is the pattern the other component tests should copy.
- src/test is small (four helpers, 227 lines); the console.error filter in setup.ts only suppresses messages it can tie to Pixi tags or props, so unrelated React warnings still surface.
- Pure model modules (layersTabModel, favoritesSort, librarySort, colorPickerPosition, selectionInspectorModel) are tested directly with no rendering.

**With a free hand.** Three tiers, each with one job. (1) Pure model tests, as now. (2) Component tests: every file gets one render helper with overrides, and each callback prop is asserted at least once in a table test. (3) One App-level suite on the real stores and real services, with in-memory fakes injected at the storage and IO edge (as the document library service already works in jsdom), replacing App.test, App.integration and the mock-heavy half of useEditorController.test. That removes all vi.mock of persistence modules and the three scaffolds. I would give the canvas and font services the same in-memory fallback the library has, so no test mocks a module path. Shortcut tests would all run against the real store and assert documents. Tool hotkeys, labels and shortcut titles would come from one table that the tests iterate.

#### `TA/TEST-1` App.integration.test.tsx is not an integration test: it mocks more than App.test.tsx

- misleading-test, high, effort M, confirmed with corrections
- Files: `src/App.integration.test.tsx:43-148`, `src/App.integration.test.tsx:277`, `src/App.integration.test.tsx:306`, `src/App.test.tsx:51-106`
- Evidence: It mocks 11 modules: pixi.js (empty classes), @pixi/react, pixi-filters, useImageElement, exportPng, images, projectFile, three persistence services and fonts (findMissingFonts always []). App.test mocks 6 and keeps projectFile and findMissingFonts real. The only stage assertion is expect.anything() for the export handle. All 27 interactions are fireEvent. The title says 'real controller boundaries'.
- Fix: Keep two tests as App.stage-smoke.test.tsx: real CanvasStage mounts and PNG export gets a handle; nothing shows or saves before load. Delete the nudge/Delete/undo, corner-radius and import-error tests, which App.test.tsx and useEditorController.test.tsx already cover. Drop the findMissingFonts mock.
- Correction: Facts hold: 11 mocks vs 6, projectFile and findMissingFonts mocked, only stage check is expect.anything(), 27 fireEvent calls. But App.test replaces CanvasStage wholesale; this file mounts the real one. Fix premise wrong: Delete+Ctrl+Z and corner-radius are not covered in App.test.tsx or useEditorController.test.tsx (only nudge, errors).

#### `TA/TEST-2` Three copies of the same persistence/font mock scaffold, plus copied fixture helpers

- duplication, medium, effort M, not second-checked
- Files: `src/App.test.tsx:23-92`, `src/App.test.tsx:147-162`, `src/App.integration.test.tsx:5-148`, `src/App.integration.test.tsx:183-200`, `src/app/useEditorController.test.tsx:20-110`, `src/app/useEditorController.test.tsx:156-177`, `src/App.test.tsx:108-135`, `src/app/useEditorShortcuts.test.tsx:21-48`
- Evidence: Each file hoists its own mocks for canvasPersistenceService, favoriteLibraryService, uploadedFontPersistenceService and fonts, then resets them in a 15-line beforeEach. makeClipboardItem/makeClipboardData are byte-identical in App.test, useEditorShortcuts.test and io/images.test. makeFileList exists twice and createEntry three times.
- Fix: Add src/test/appServices.ts exporting stubAppServices(), which vi.spyOn()s the default* singletons (as useCanvasPersistence.test.ts:29 already does) and returns the spies; call it in beforeEach and delete the vi.hoisted/vi.mock blocks. Move makeClipboardData, makeClipboardItem, makeFileList and createEntry into src/test.

#### `TA/TEST-3` useFavoritesController: delete, rename, recolour and four error paths have no test; recolour is asserted nowhere

- test-gap, medium, effort M, not second-checked
- Files: `src/app/useFavoritesController.ts:38-48`, `src/app/useFavoritesController.ts:130-198`, `src/editor/ui/inspector/FavoriteRow.tsx:166`, `src/editor/ui/inspector/FavoritesInspectorTab.test.tsx:40`, `src/App.tsx:326-328`
- Evidence: No test references deleteFavorite, renameFavorite, recolorFavorite or the 'Failed to load/delete/rename/reorder/update favorite' messages. useEditorController.test covers only save, insert and reorder. onRecolorFavorite is passed as vi.fn() and never asserted; e2e/editor.favorites.spec.ts titles (TL-01..09) cover no recolour. deleteFavorite also clears the insert-offset counter, untested.
- Fix: Add src/app/useFavoritesController.test.ts using renderHook and vi.spyOn(defaultFavoriteLibraryService). Cover: delete persists and resets the insert offset; rename and recolour persist and bump updatedAt; load() throwing sets the error and favoritesReady; save throwing in each action sets its message and leaves state unchanged. Add a FavoriteRow test changing the swatch input.

#### `TA/TEST-4` 'reorders favorites and persists the new order' does not check the persisted order

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/app/useEditorController.test.tsx:989`, `src/app/useEditorController.test.tsx:1019-1024`
- Evidence: The save assertion is toHaveBeenCalledWith(expect.arrayContaining([fav-b, fav-a])). arrayContaining ignores order, so the test passes if the old order [fav-a, fav-b] is written to storage. Only the in-memory state order is checked exactly (line 1018).
- Fix: Replace expect.arrayContaining([...]) with the plain array [expect.objectContaining({ id: 'fav-b' }), expect.objectContaining({ id: 'fav-a' })].
- Second read: useEditorController.test.tsx:1019-1024 uses expect.arrayContaining, which ignores order; only state order is exact. Severity is low: persistFavorites (useFavoritesController.ts:49-52) passes the same array to save and setFavorites, so the state assertion pins it indirectly today.

#### `TA/TEST-5` 'ignores stale missing-font references' passes because the fixture helper strips them, not the controller

- misleading-test, medium, effort S, confirmed by second read
- Files: `src/app/useEditorController.test.tsx:394-419`, `src/test/editorStore.ts:13-17`, `src/editor/document/documentNormalizer.ts:539-550`
- Evidence: The test seeds a 'Ghost Font' reference through resetEditorStore, whose createEditorState runs normalizeProjectDocument, which filters out fonts no text uses. document.fonts is already [] before useEditorController mounts, so both assertions hold with any controller code.
- Fix: Delete the test from useEditorController.test.tsx. If documentNormalizer.test.ts lacks a case for 'drops a font reference no text uses', add it there.
- Second read: resetEditorStore -> createEditorState -> normalizeProjectDocument -> normalizeDocumentFonts drops 'Ghost Font' before the hook mounts; missingFontFamilies is findMissingFonts(document.fonts=[]). documentNormalizer.test.ts:339-352 already asserts an unused Ghost Font reference is dropped, so no new case is needed.

#### `TA/TEST-6` Seven titles claim behaviour their bodies never exercise

- misleading-test, medium, effort S, confirmed with corrections
- Files: `src/editor/ui/FontFamilyPicker.test.tsx:138-149`, `src/editor/ui/inspector/SelectionInspector.test.tsx:138-182`, `src/editor/ui/inspector/SelectionInspector.test.tsx:716-745`, `src/editor/ui/inspector/inspectorControls.test.tsx:36-62`, `src/editor/ui/inspector/LayersInspectorTab.test.tsx:438`, `src/editor/ui/Toolbar.test.tsx:335`, `src/App.test.tsx:265`
- Evidence: Both 'wraparound' tests start mid-list (Georgia; Verdana), so no click wraps. 'All controls in a single field' queries screen, not within(widget). 'Empty or NaN drafts' only types ''. 'Each non-generator row' is contradicted by line 463. 'Next to the export trigger' asserts a CSS class. 'Nor a missing-font warning while pending' is asserted after restore.
- Fix: Start the wraparound tests on the first and last option. Use within(widget) in the gradient test. Type 'abc' in the NaN test or retitle it. Retitle the layer-grip test 'on every row'. Retitle the bubble tests to what they assert. Split or retitle App.test.tsx:265.
- Correction: Five hold: both wraparound tests never wrap, gradient test queries screen, bubble test checks a class used in two places, App.test:319 asserts after restore. Layer-grip title is accurate for its body. NumberInput is type=number, so jsdom sanitises 'abc' to '': retitle instead. FontFamilyPicker.test:151 does test wrapping.

#### `TA/TEST-7` useEditorShortcuts: seven branches have only negative assertions; tool hotkeys live in two lists with 2 of 9 tested

- test-gap, medium, effort M, not second-checked
- Files: `src/app/useEditorShortcuts.test.tsx:84-98`, `src/app/useEditorShortcuts.ts:129-142`, `src/app/useEditorShortcuts.ts:160-190`, `src/app/useEditorShortcuts.ts:192-202`, `src/editor/ui/ToolPalette.tsx:49-59`
- Evidence: The harness creates duplicateSelectedNodes, groupSelectedNodes and ungroupSelectedNode mocks that no test asserts. Delete is only ever asserted not-called; Backspace, the vertex-first rule (line 186), 'front' and 'backward' are never dispatched. hotkeyMap is rebuilt per keydown and repeats ToolPalette's TOOLS hotkeys; only 't' and 'r' are tested here.
- Fix: Export one TOOLS table (id, label, hotkey) from a shared module; build the palette and a module-level hotkey map from it. Add an it.each over it, plus cases for Ctrl+D, Ctrl+G, Ctrl+Shift+G, Delete, Backspace, Delete with a selected vertex, Ctrl+Shift+Up and Ctrl+Down.

#### `TA/TEST-8` 127-line omnibus controller test; JSON export arguments are never asserted

- misleading-test, medium, effort M, confirmed with corrections
- Files: `src/app/useEditorController.test.tsx:266-392`, `src/app/useEditorController.test.tsx:391`, `src/App.integration.test.tsx:305`, `src/app/useFileIOController.ts:114-117`, `src/app/useEditorController.test.tsx:199`
- Evidence: 'registers uploaded fonts, opens projects, and delegates save/export actions' checks font upload, persistence, font reference, leave prompt, PNG export, clipboard success/no-handle/failure and JSON export in one body. JSON export is only toHaveBeenCalledOnce() in both files, so the document and the '&lt;name>.json' filename are unchecked. Line 199 asserts typeof handleNewProject === 'function'.
- Fix: Split into four tests: font upload registers and persists; opening over unsaved changes asks; PNG and clipboard export; JSON export. Assert mockDownloadProject toHaveBeenCalledWith(result.current.state.document, 'Untitled canvas.json'). Delete the typeof assertion.
- Correction: Omnibus test (266-392) and the typeof assertion (199) are as described; handleExportJson arguments are unchecked in every unit test. But e2e LIB-07 (e2e/editor.library.spec.ts:403-417) asserts Save > To JSON downloads 'Beta.json' with the unsaved contents, so 'never asserted' is true only at unit level.

#### `TA/TEST-9` 75 hand-written component renders repeat the same props; intent is buried

- duplication, medium, effort M, not second-checked
- Files: `src/editor/ui/inspector/SelectionInspector.test.tsx:28-46`, `src/editor/ui/inspector/LayersInspectorTab.test.tsx:442-457`, `src/editor/ui/inspector/LayersInspectorTab.test.tsx:529`, `src/editor/ui/PropertiesPanel.test.tsx:246-311`, `src/editor/ui/Toolbar.test.tsx:33-81`
- Evidence: SelectionInspector.test has 32 literal &lt;SelectionInspector> blocks, LayersInspectorTab.test 20 literal renders with 12 props each (a renderGroupRow helper exists only inside one nested describe), and PropertiesPanel.test 23. Toolbar.test shows the alternative: one renderToolbar(overrides). Roughly 600 of these files' 2,250 lines are prop boilerplate.
- Fix: Add renderInspector(items, overrides), renderLayers(nodes, overrides) and renderPanel(overrides) at the top of each file, modelled on renderToolbar, returning the vi.fn() props. Replace the literal JSX. In the scroll test, use a local tab(name) element factory for the five rerenders.

#### `TA/TEST-10` The same behaviour is tested in two files or twice in one file

- duplication, low, effort S, not second-checked
- Files: `src/editor/ui/inspector/inspectorControls.test.tsx:1-156`, `src/editor/ui/inspector/controls/NumberControls.test.tsx:1`, `src/editor/ui/ColorPickerControl.test.tsx:311-333`, `src/editor/ui/colorPickerPosition.test.ts:5-15`, `src/editor/ui/PropertiesPanel.test.tsx:321-487`, `src/editor/ui/inspector/SelectionInspector.test.tsx:321`, `src/editor/ui/inspector/SelectionInspector.test.tsx:716`
- Evidence: inspectorControls.test.tsx tests NumberInput through a 13-line re-export barrel while controls/NumberControls.test.tsx tests the same component. computePickerPosition has a describe in both ColorPickerControl.test.tsx and colorPickerPosition.test.ts. PropertiesPanel.test re-tests favourite rename/delete owned by FavoritesInspectorTab and FavoriteRow tests. SelectionInspector tests at 321 and 716 both check the gradient widget's controls exist.
- Fix: Move the six inspectorControls.test.tsx cases into NumberControls.test.tsx and delete the file. Move the four computePickerPosition cases into colorPickerPosition.test.ts. Delete PropertiesPanel.test.tsx:350-487, keeping one 'favorites tab renders rows' test. Delete SelectionInspector.test.tsx:716-745.

#### `TA/TEST-11` Toolbar and inspector callbacks are passed as vi.fn() and never asserted

- test-gap, medium, effort S, not second-checked
- Files: `src/editor/ui/Toolbar.test.tsx:84-96`, `src/editor/ui/Toolbar.test.tsx:313-333`, `src/editor/ui/Toolbar.test.tsx:410-419`, `src/editor/ui/inspector/SelectionInspector.test.tsx:41`
- Evidence: Toolbar.test checks Undo, Redo, Delete, Group and Ungroup only for disabled state and title text. No test enables and clicks them, the inspector tab buttons, the canvas focus toggle or Export > SVG (onUndo, onRedo, onDelete, onGroup, onUngroup, onInspectorTabChange, onCanvasFocusToggle, onExportSvg have zero expects). onGroupOpacityChange is passed 28 times in SelectionInspector.test, never asserted.
- Fix: In Toolbar.test.tsx add an it.each over [button name, enabling prop, callback] that renders enabled, clicks and expects the callback once; add SVG to the export-menu test. In SelectionInspector.test.tsx add one test that changes Group Opacity on a selected group and expects onGroupOpacityChange.

#### `TA/ERR-1` A failed autosave is an unhandled rejection; the user is never told

- error-handling, medium, effort S, not second-checked
- Files: `src/app/useCanvasPersistence.ts:30`, `src/editor/persistence/canvasPersistenceService.ts:35-37`, `src/editor/persistence/indexedDbEditorDatabase.ts:63-67`, `src/app/useCanvasPersistence.test.ts:29`
- Evidence: The hook calls `void defaultCanvasPersistenceService.save(document, documentId)`. save awaits store.write, which rejects on a transaction error or abort (quota, blocked database). Nothing catches it, so the working copy silently stops surviving reloads, against ARCHITECTURE.md's working-copy promise. Every test mocks save as resolved.
- Fix: Give useCanvasPersistence a setErrorMessage argument and append .catch((error) => setErrorMessage(`Failed to autosave: ${getErrorMessage(error, 'Unknown error.')}`)). Pass it from useEditorController. Add a test with save.mockRejectedValue asserting the message.

#### `TA/TEST-12` 'Editor takes no input while a library operation runs' has one of three legs tested

- test-gap, low, effort S, not second-checked
- Files: `src/app/useEditorController.ts:260`, `src/app/useEditorController.test.tsx:1082-1109`, `src/App.tsx:443`
- Evidence: Shortcuts are suspended by `libraryOpen || libraryState.busy || dialogOpen`. The only unit test (#56) toggles dialogOpen. Nothing in the controller or App tests presses a key while a save is pending or the library dialog is open, nor checks that the library-busy-overlay is rendered. e2e reads data-library-busy only as a wait condition.
- Fix: Extend the #56 test in useEditorController.test.tsx with two cases: hold a save open (capturePreview pending via a getRendererHandle stub, or spy defaultDocumentLibraryService.save with a pending promise) and press Delete; call actions.openLibrary() and press Delete. Expect the node to remain in both.

#### `TA/TEST-13` Half of useEditorShortcuts.test pins transaction shapes on mocks instead of results in the store

- misleading-test, low, effort M, confirmed with corrections
- Files: `src/app/useEditorShortcuts.test.tsx:82-139`, `src/app/useEditorShortcuts.test.tsx:238-259`, `src/app/useEditorShortcuts.test.tsx:276-302`, `src/app/useEditorShortcuts.test.tsx:553-576`, `src/app/useEditorShortcuts.test.tsx:636-638`
- Evidence: The paste tests assert the exact applyTransaction argument ([{family:'document', command:{type:'insert_nodes'...}}, {family:'selection'...}]), and Escape asserts the clear_selection command object. Renaming a command or reordering the transaction breaks them with behaviour unchanged. The '#52', 'pasting text' and 'bold/italic' describes in the same file already use the real store and assert documents.
- Fix: Add a renderWithRealStore() helper that passes the store's own actions (as setUpTextAboveRectangle does at lines 317-320). Rewrite the paste, repeated-paste and Escape tests to assert resulting item positions and selectedNodeIds in useEditorStore. Keep the mock harness only for the 'not called' tests.
- Correction: Only 4 of about 44 tests pin applyTransaction shapes (lines 221, 262, 540, and Escape at 636), not half. The other mock-harness tests assert named callbacks (undo, redo, nudge), which is the hook's injected contract. Real-store pattern at 317-320 exists as stated. Brittleness, not misleading.

#### `TA/ARCH-1` rendering and ui import from app, against the layer rules (found while tracing test coverage)

- abstraction-leak, medium, effort S, not second-checked
- Files: `src/editor/rendering/stage/useCanvasViewport.ts:3`, `src/editor/ui/inspector/LayersInspectorTab.tsx:3`, `ARCHITECTURE.md:17-22`
- Evidence: useCanvasViewport.ts imports useKeyHeld from '../../../app/useKeyHeld'; LayersInspectorTab.tsx imports usePointerFocus from '../../../app/pointerFocus'. ARCHITECTURE.md says rendering may depend on document and core 'but not ui or app', and ui on 'lower layers'. A grep for app imports under src/editor found exactly these two.
- Fix: Move useKeyHeld.ts, pointerFocus.ts and useKeyHeld.test.ts out of src/app into a layer both may import (for example src/editor/input/) and update the three importers. Add an eslint no-restricted-imports rule forbidding '**/app/*' from src/editor/**.

### EA: E2E specs, a to h

**Assessment.** Grade: B-. Scope: e2e/editor.[a-h]*.spec.ts (23 files, about 10k lines).

Comprehensive? Broad for happy paths. Text and SVG export, fonts, persistence and group gestures are covered in depth. Gaps: no failure message is asserted anywhere, generators are never checked for what they draw, and a rotated real group node has no re-drag or re-resize test although the matrix says it is covered.

Honest? Mostly, with one structural hole. There are three ways to drive the canvas: real page.mouse, synthetic PointerEvents dispatched in-page, and direct begin* calls. There are two shadow models of what is "visible": the stage-debug flags and a "render snapshot" that reads invisible test-hook divs. Several regression titles (middle-button pan, stale capture, UI stays visible, named drill-in routes) name behaviour that the harness path bypasses or that the assertion cannot see. The real-mouse specs (click-thresholds, group-resize, hover-outline HO-10) are the honest model. Nothing is effectively skipped: there is no .only or .fixme, and the six browserName skips never fire because Chromium is the only project.

Readable? The pixel specs are careful but each carries its own 60-100 lines of image decoding. groups.spec repeats 30-line fixtures and a five-line select/assert ritual. Some tests pack up to 12 matrix IDs.

Coupled to implementation? Moderately: .layer-row.active class selectors, the stage-debug JSON shape, and generator slider min/max/step pinned through the DOM.

Not covered: bold-weight, bundled-fonts, drilled-selection-actions, emoji-fallback, export-png-alpha, google-font-suggestions, group-resize, and the body of export-svg-filter. Partly read: export-svg (helpers and three tests), favorites (one test), font-menu (five tests), groups.layers and files-and-persistence (about 60% each), entrypoints (about 70%). Nothing was run.

Not listed (about 6, all low): mega-tests where the first failure hides the rest (entrypoints:166 and :874, groups:292); the VP-19a 50 ms timing budget under 8 workers; directional toBeGreaterThan where exact values are computable; TL-03 "selected" never asserted; the .catch(() => false) in the tab-opening helpers; a silently discarded corrupt saved canvas pinned as correct (files-and-persistence:509).

**Strengths.**
- Export specs (export-svg, export-png, checkerboard) use the canvas's own PNG as the oracle and document the failing value beside each threshold (export-svg.spec.ts:572 '0.92 faked ... 0.72 for bold left unfaked'), so the tolerances can demonstrably fail.
- font-menu.spec.ts mocks only the network boundary (mockGoogleFonts) and asserts real effects: IndexedDB font records, measured glyph widths against the bundled file, request URLs and where the API key went.
- click-thresholds.spec.ts drives the real mouse and freezes Date.now (stopPageClock, :90), so double-click pairing is decided by order and place and not by machine speed.
- hover-outline.spec.ts checks both the drawn pixels (amber count in a screenshot clip) and the data-hover-outline attribute published by the app, and HO-10 uses the real mouse because the bug lives in DOM-to-canvas event routing.
- No .only, .fixme or .todo. The 11 waitForTimeout calls in scope are deliberate waits around the 400 ms double-click window, not sleeps for readiness; readiness uses expect.poll throughout.
- Storage edits leave the app first (gotoStoragePage in support/editor.ts:839), so autosave cannot race a test's IndexedDB writes.
- docs/canvas-interaction-matrix.md grades proof as A/B/C and admits UI-01..07 are debug-state only; scripts/check-e2e-hook-usage.mjs lints hook use in ID-tagged tests.

**With a free hand.** One way to touch the canvas: real page.mouse at coordinates resolved in a single evaluate. Keep the in-page synthetic dispatch only as an explicitly named fast path for setup steps, never for the gesture under test. Delete the CanvasTestHooks DOM layer and the begin* bypass in canvasTestApi.

One way to know what is drawn: each Pixi overlay publishes what it mounted as data attributes on the stage root (as hover outline already does), plus a shared pixel helper for the few cases that need ink. Then stage-debug shrinks to viewport and session, and "visible" claims come from the component that draws.

Type-check e2e. One matrix ID per test, with the matrix's Covered column generated or verified by a script that greps titles, so doc and suite cannot drift. Split groups.spec (1,554 lines) by matrix section and build fixtures with a tiny `group(rect(...), rect(...))` builder.

#### `EA/E2E-1` Middle-drag pan test exercises a branch inside the test harness, not the app

- misleading-test, high, effort S, confirmed by second read
- Files: `e2e/editor.grouped-regressions.spec.ts:203`, `src/editor/rendering/stage/canvasTestApi.ts:628`, `src/editor/rendering/stage/PixiSelectionOverlay.tsx:513`
- Evidence: 'pans the viewport when middle-dragging from the multi-select overlay' calls beginGroupHandleDrag(page,'overlay',{button:1}). canvasTestApi.ts:628-633 then does `if (merged.button === 1) { startPanDragRef.current(viewportPoint); return; }`. The 'middle button means pan' decision is made by the harness. Production routing (PixiSelectionOverlay.tsx:513 ignores non-left presses so the stage pans) is never reached.
- Fix: Rewrite the test with the real mouse: canvasPointsToPage for the frame centre, then page.mouse.move, down({button:'middle'}), move, up({button:'middle'}), and assert pan changed and sessionKind is null. Then delete the button===1 branch from beginGroupHandleDrag in canvasTestApi.ts.
- Second read: canvasTestApi.ts:628-633 calls startPanDragRef itself on button===1; no app routing runs. Caveats: line 513 is the handle handler (frame centre would reach stageHandlers), and the proposed real-mouse fix must also call setCanvasTestHooksEnabled(false), or the press lands on the canvas-group-overlay hook div's own button===1 branch.

#### `EA/E2E-2` 'Render snapshot' and 'selection UI visible' assertions read invisible test-hook divs, not what Pixi draws

- misleading-test, high, effort M, confirmed by second read
- Files: `src/editor/rendering/stage/useCanvasDebugSnapshot.ts:397`, `e2e/support/rotatedGroups.ts:128`, `e2e/editor.grouped-regressions.spec.ts:160`, `e2e/editor.entrypoints.spec.ts:122`, `src/editor/rendering/stage/stageDerived.ts:151`
- Evidence: captureRenderSnapshot builds groupOverlay, groupHandles, groupRotater and hasShapeHandles with querySelector on [data-testid="canvas-group-*"] divs from CanvasTestHooks. assertRenderSelectionUiVisible counts 8 of them. Stage-debug hasShapeHandles is Boolean(selectedShapeHandleRects), a derivation parallel to PixiSelectionOverlay.tsx:274-289. 'keeps the manipulation UI visible across commit and immediate re-grab' passes if the Pixi overlay disappears. entrypoints:122 measures only hook divs.
- Fix: Have PixiSelectionOverlay publish what it mounted (for example data-selection-overlay="group\|shape\|line\|outline" on canvas-stage-root, as data-hover-outline does) and assert that. Add one screenshot count of selection-colour pixels to grouped-regressions:160, reusing hover-outline's counter. Rename captureRenderSnapshot to captureHookSnapshot.
- Second read: captureRenderSnapshot (useCanvasDebugSnapshot.ts:397-419) reads only CanvasTestHooks divs; assertRenderSelectionUiVisible counts them. Stage-debug flags are Boolean(selected*HandleRects) from stageDerived. No e2e samples selection-colour pixels or Pixi overlay labels. Nuance: entrypoints:122's title honestly says 'handle hooks'; hooks and Pixi share derived inputs.

#### `EA/E2E-3` 'drops stale capture when switching directly' neither switches directly nor takes a pointer capture

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.grouped-regressions.spec.ts:110`, `src/editor/rendering/stage/canvasTestApi.ts:635`
- Evidence: The body starts each resize with beginGroupHandleDrag, which calls beginGroupResizeRef.current(handle, pointer, 'overlay') (canvasTestApi.ts:646, comment: 'bypassing the canvas event system'). Between the two handles it runs releasePointer and readSettledGroupSnapshot. No press ever reaches a Pixi handle, and the first gesture is fully committed and settled before the second. I am unsure whether 'capture' meant pointer capture or captured session state; neither is stale here.
- Fix: Drive both handles with page.mouse at groupHandleViewportPoints (as dragGroupRotaterTo in groups.spec.ts:120 does), with the second mouse.down immediately after the first mouse.up and no settle wait. Otherwise rename it to 'a second resize from another handle starts from the committed frame'.
- Second read: Both resizes start via beginGroupResizeRef (source 'overlay'), no Pixi press. releasePointer polls sessionKind to null and readSettledGroupSnapshot waits between them, so nothing is direct. The canvas code has no pointer capture at all (setPointerCapture only in useListReorder).

#### `EA/E2E-4` Matrix IDs and route names in titles that the body does not exercise

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.groups.spec.ts:167`, `e2e/editor.groups.spec.ts:452`, `e2e/editor.groups.spec.ts:539`, `e2e/editor.entrypoints.spec.ts:293`, `docs/canvas-interaction-matrix.md:142`
- Evidence: groups:167 is tagged GD-11/12/13 (mixed-parent, single-node, non-group: Group/Ungroup disabled) but checks disabled only with nothing selected, then tests the positive group/ungroup flow. GD-09 'direct item-hit path' and GD-10 'stage-surface fallback path' never assert lastDrilldownSource; only GD-14 does (:532). CS-11 (entrypoints:293-295) runs a zero-distance drag after selection is already cleared and never checks marquee UI.
- Fix: Add expect(stageDebug.lastDrilldownSource).toBe('item-hit') at groups:467 and 'stage-surface' at :589. In :167, click one rectangle and assert Group is disabled, then with two selected assert Ungroup is disabled; move the GD-11 tag to groups.layers.spec.ts:558. For CS-11, assert canvas-marquee-preview has count 0 and sessionKind is null.
- Second read: groups:167 asserts disabled only with empty selection (194-195); the matrix itself maps GD-11 to groups.layers and GD-12/13 to shortcuts.spec. lastDrilldownSource is asserted only at groups:532. CS-11 (entrypoints:293-295) drags after selection is cleared; expectNoActiveSelection checks only .layer-row.active.

#### `EA/E2E-5` Rotated real-group transforms (GT-06/07/08) are marked Covered but have no test

- test-gap, medium, effort M, not second-checked
- Files: `docs/canvas-interaction-matrix.md:249`, `e2e/editor.groups.spec.ts:1282`, `e2e/editor.groups.spec.ts:866`
- Evidence: The matrix says GT-04, GT-06, GT-07 and GT-08 are 'Covered in e2e/editor.groups.spec.ts'. No test title in e2e/ carries those IDs. rotated-groups*.spec and group-resize*.spec use no group fixture (0 matches). In groups.spec a real group is rotated at :1314 (asserts frame rotation only) and through the hook divs at :944. Nothing drags or resizes an already-rotated group node.
- Fix: Add one real-mouse test to groups.spec.ts: load createSimpleGroupFixture, click a child, dragGroupRotaterTo(page, 30), assert both saved children have rotation near 30, then drag the group and resize by a handle and assert the frame still wraps the children (assertGroupFrameTightlyWrapsSelectedItems). Tag it GT-06 GT-07 GT-08, or correct the matrix rows.

#### `EA/E2E-6` No browser test for any user-facing failure message; file flows are happy-path only

- test-gap, medium, effort M, not second-checked
- Files: `e2e/editor.files-and-persistence.spec.ts:509`, `src/app/useDocumentLibraryController.ts:383`, `src/app/useFileIOController.ts:59`, `src/app/useFontController.ts:58`, `src/app/editorStartup.ts:82`
- Evidence: A grep of e2e/*.spec.ts for 'Failed to open project', 'Failed to import image', 'Failed to register font', 'Failed to export SVG' and 'no longer in the library' returns nothing. The only bad-input test (:509) stores '{not-valid-json' as the saved canvas and asserts zero layer rows. That pins a silent discard (console.warn only, editorStartup.ts:82) as correct behaviour.
- Fix: In files-and-persistence.spec.ts add tests that pass startProjectFileChooser (a) non-JSON text and (b) valid JSON failing the schema, over a canvas holding one rectangle. Assert the 'Failed to open project' text is visible and the rectangle's layer row remains. Add the same for a garbage .ttf through uploadFont and a broken image.

#### `EA/E2E-7` Double-click pairing regression test depends on wall-clock speed and can pass vacuously

- misleading-test, medium, effort S, confirmed with corrections
- Files: `e2e/editor.groups.spec.ts:1527`, `e2e/editor.click-thresholds.spec.ts:90`, `e2e/editor.click-thresholds.spec.ts:227`
- Evidence: 'does not pair two quick presses ... when another item is pressed in between' does three page.mouse.click calls with two waitForTimeout(100) on the real clock. Pairing needs under 400 ms (itemDoubleClick.ts:12). On a loaded 8-worker run the first and third press can be over 400 ms apart, and then the test passes even if the pressSerial rule is removed. click-thresholds.spec.ts has stopPageClock for exactly this, and a near-twin test at :227.
- Fix: Move the test into the 'only a second click in place makes a double-click' describe of click-thresholds.spec.ts, call stopPageClock(page) before the three realClick calls and delete both waitForTimeout(100) lines.
- Correction: Wall-clock dependence is real (two 100 ms sleeps plus CDP round trips against a 400 ms window, 8 workers). But this test never exercises pressSerial: lastClickRef is one layer-wide record, so the press on the second item overwrites it and itemId blocks pairing. It guards only a per-item-record regression.

#### `EA/E2E-8` e2e/ is not type-checked; an arity bug sits in a shared helper

- tooling, medium, effort M, not second-checked
- Files: `e2e/support/editor.ts:1363`, `e2e/support/editor.ts:1330`, `tsconfig.json:1`
- Evidence: Every tsconfig has include ['src'] (the node one: vite.config.ts and eslint.config.js). dragCanvasHookToPoint calls movePointerToCanvasPoint(page, destination, steps), but that function takes (page, destination). tsc would reject it (TS2554). The steps=18 parameter is silently ignored and the drag is one pointermove. A missing import in a spec likewise fails only at run time, after a full build.
- Fix: Add e2e/tsconfig.json (extends the app config, include ['./**/*.ts'], types ['node'], plus a d.ts declaring window.__BB_TEST__ from canvasTestApi.ts) and add `tsc -p e2e --noEmit` to the typecheck script. Fix the errors it reports, starting by dropping `steps` from dragCanvasHookToPoint.

#### `EA/E2E-9` setCanvasTestHooksEnabled(false) is ritual before in-page dispatch, and synthetic events are called 'real'

- simplification, medium, effort M, not second-checked
- Files: `e2e/support/editor.ts:1239`, `src/editor/rendering/stage/canvasTestApi.ts:408`, `e2e/editor.entrypoints.spec.ts:582`, `e2e/editor.entrypoints.spec.ts:874`, `scripts/check-e2e-hook-usage.mjs:16`
- Evidence: About 39 calls in scope. The hook divs only intercept real mouse input (click-thresholds.spec.ts:19 says so). clickItem and dragEmptyCanvas dispatch straight on the canvas element, so the 16 calls in entrypoints, drilled-selection-actions, files-and-persistence and groups.layers (no page.mouse on the canvas) change nothing. Comments and titles call untrusted dispatchEvent input 'Real presses' and 'real browser entrypoints'. The lint flags dragCanvasHookToPoint but not beginGroupHandleDrag, which is the same bypass.
- Fix: Hide the hooks by default inside openFreshEditor and openEditorWithSavedCanvas. Call setCanvasTestHooksEnabled(page, true) only in the tests that use canvas-*-handle test ids (groups:829, :941, entrypoints:122). Delete the other calls. Add beginGroupHandleDrag to HOOK_CALL_PATTERN in check-e2e-hook-usage.mjs. Reserve 'real' for page.mouse.

#### `EA/E2E-10` Pixel-readback and small helpers are re-implemented spec by spec

- duplication, medium, effort M, not second-checked
- Files: `e2e/editor.export-svg-filter.spec.ts:281`, `e2e/editor.files-and-persistence.spec.ts:79`, `e2e/editor.files-and-persistence.spec.ts:749`, `e2e/editor.groups.spec.ts:656`, `e2e/support/editor.ts:1779`
- Evidence: 33 `new Image()` decode-to-canvas blocks across 19 specs. 13 specs hand-roll Export > PNG, download, base64. compareSvgWithCanvas exists in export-svg-filter:281 and text-stroke:251 (same skeleton, about 20 differing lines). bundledFontPath is defined three times although support/fonts.ts:6 exports it. chooseFontFamily, zoomInAt (click-thresholds:32, groups:656), expectAlignedZoom and rotatePoint each appear twice, and `modifier` four times.
- Fix: Create e2e/support/pixels.ts with exportPngBase64(page), exportSvg(page) and readImageData(page, base64) (decode once, return width, height and data), and use it in the export, emoji, bold-weight, hover-outline and checkerboard specs. Move zoomInAt, chooseFontFamily, modifier and expectAlignedZoom into support/editor.ts. Import bundledFontPath from support/fonts.ts.

#### `EA/E2E-11` Assertions that cannot fail or check less than the title and comments say

- misleading-test, low, effort S, confirmed by second read
- Files: `e2e/editor.groups.spec.ts:974`, `e2e/editor.generators.spec.ts:265`, `e2e/editor.export-svg.spec.ts:194`, `e2e/editor.groups.layers.spec.ts:823`, `e2e/editor.files-and-persistence.spec.ts:386`
- Evidence: groups.spec has 21 expect.any(Number) matchers; :974-981 asserts only that for inner-right-leaf. 'colorless generator shows muted fallback G icon' asserts only that the colour is not the Bands purple. export-svg:194 asserts no '&lt;text' on a document with no text. groups.layers:823 comments 'group survives with 2 remaining children' and never checks it. 'round-trips project save/open' checks node count 2 and row count 2.
- Fix: Delete the expect.any blocks and assert inner-right-leaf moved and rotated. Assert the Noise icon's actual fallback colour. Drop the '&lt;text' line or add a text item. Assert source-group.children equals ['stay-rect','stay-rect-2'] and the exact root order. After reopening, assert expect(await saveAndReadProject(page)).toEqual(savedDocument).
- Second read: All five verified: groups:974-981 only type-checks inner-right-leaf (21 expect.any(Number) in file); generators:277 asserts only not-purple; export-svg:194 checks '&lt;text' on a generator-only document; groups.layers:823-828 never reads source-group.children; persistence:386 checks version, canvas, node count 2, row count 2. Weak, not strictly unfailable.

#### `EA/E2E-12` Generator specs pin inspector config and never look at what a generator draws

- test-gap, low, effort M, not second-checked
- Files: `e2e/editor.generators.spec.ts:56`, `e2e/editor.generators.spec.ts:221`, `e2e/editor.export-svg.spec.ts:182`
- Evidence: 'shows the updated generator slider bounds in the live inspector' asserts about 17 min/max/step attribute triples across six generators. That is the GeneratorFieldSpec table read through the DOM, a unit test in disguise that breaks on any range tweak. No test in e2e/ samples a generator's pixels. The SVG test only checks that an '&lt;image' exists. The Shapes toggles test asserts aria-pressed only.
- Fix: Move the bounds table to a Vitest test over the generator specs in src/editor/generators, keeping one e2e check that a text box exceeds its slider. Add one e2e: addGenerator 'Diagonal Bands', exportPngPixels along a row, and expect both band colours (#8d1fff and #30f2ff) to appear. After toggling Circle off, assert the saved generatorParams.

#### `EA/E2E-13` Dead helpers and fixtures in e2e/support/editor.ts, one of them recommended by the lint

- dead-code, low, effort S, not second-checked
- Files: `e2e/support/editor.ts:590`, `e2e/support/editor.ts:623`, `e2e/support/editor.ts:680`, `e2e/support/editor.ts:1676`, `e2e/support/editor.ts:1733`
- Evidence: No spec references createNestedGroupFixture, createMixedShapeTextGroupFixture, createLayersPanelMockParityFixture (about 120 lines), dragRealHandle, dragRealHandleByDelta or expectPropertyValue. expectPropertyValue is also wrong: it polls parseFloat(value) toBeTruthy (so 0 times out) and then applies `compare` once, unpolled. check-e2e-hook-usage.mjs tells authors to 'Use dragRealHandle()', which nothing uses.
- Fix: Delete those six exports (about 250 lines) from e2e/support/editor.ts and reword the lint's advice to 'drive the handle with page.mouse at canvasPointsToPage coordinates'. beginCanvasHookDrag is used only by dragCanvasHookToPoint; inline it.

#### `EA/E2E-14` Browser-conditional code for browsers the suite never runs

- dead-code, low, effort S, not second-checked
- Files: `e2e/editor.groups.spec.ts:456`, `e2e/editor.groups.spec.ts:780`, `e2e/editor.export-svg.spec.ts:544`, `playwright.config.ts:69`
- Evidence: playwright.config.ts defines one project, chromium. groups.spec.ts has six test.skip(browserName !== 'chromium', ...) lines (456, 484, 543, 780, 870, 1241) with reasons like 'Lane A precision handles stay Chromium-only'. export-svg:544 has `const stroked = browserName !== 'firefox'`. None can ever be true. The matrix still carries 27 'Cross-browser subset' rows.
- Fix: Delete the six test.skip lines and their browserName fixture parameters. Replace `stroked` with true at export-svg.spec.ts:544-545, and keep the Firefox note as a comment pointing at ARCHITECTURE.md's 'no browser test' limit. Change the matrix's 'Cross-browser subset' cells to Chromium, or add the projects.

#### `EA/E2E-15` Serial mode on 18 independent persistence tests

- structure, low, effort S, not second-checked
- Files: `e2e/editor.files-and-persistence.spec.ts:166`
- Evidence: test.describe.configure({ mode: 'serial' }) wraps the whole 'editor file and persistence flows' describe with no comment. Every test starts with openFreshEditor on its own page and context. In serial mode the first failure marks all later tests as skipped (not run), and retries: 1 reruns the group from the top. One flaky font test therefore hides up to 17 results. I did not find the reason; lower confidence that it is unneeded.
- Fix: Remove the configure line and run the file a few times under the full suite. If something really needs ordering (a comment at :722 hints the contexts were once shared), move only those tests into a small nested serial describe with a comment saying why.

### EB: E2E specs, i to z

**Assessment.** Grade: B.

These specs are better than most e2e suites. In scope there is no skip/fixme/only, no try/catch that swallows a failure, no browser-name branch and no snapshot file. The pixel specs (rich-text, text-rendering, text-stroke, late-fonts, the toolbar veil) use tight tolerances (stray ink 0, edges within 1 px) and assert their own preconditions. I found no test that sets state through the test hook and reads the same state back: state goes in through pointer and keyboard events and comes out through saved JSON, Export PNG or the DOM.

Weak spots:
1. Input reaches the app by five routes: in-page synthetic events, DOM hook divs that call handlers directly, hook-located real mouse, raw page.mouse, and a private dispatcher in scene-handler-lag. The hook overlay is on by default and takes presses, so a few "real canvas" tests never touch Pixi's hit-testing.
2. The older specs (transforms, image-crop, the first properties tests) have loose or mis-titled assertions, and the coverage matrix claims three scenarios (PI-05, ST-03, ST-14) that no test performs.
3. Readers and PNG decoding are copy-pasted widely, and e2e/ is not typechecked.
4. Gaps: the app error banner, Shift-drag axis lock, uncaught page errors, and any browser but Chromium (ARCHITECTURE.md describes Firefox/WebKit-only paths).

scene-handler-lag is not a timing assertion. It removes timing by dispatching events with no task between them and asserts outcomes. Its only time dependence is a fixed 30 ms settle: low flake risk, and it would still pass, correctly, if the lag disappeared.

Not read in depth: inspector-fields, item-scale, line, image-mirror, image-filter-clipping, shadow-rendering, short-window, small-item, the bodies of resize-handles and text-stroke, and the second halves of shortcuts, library and polygon (titles and assertions grepped only). Nothing was run.

No product bug found; two test-helper bugs (E2E-6, E2E-14).

Not listed (4, low): ten hard-coded 410/450 ms double-click waits where click-thresholds' stopped clock would do; late-fonts counting Pixi's fillText calls; a `modifier` constant duplicating ControlOrMeta; env-var debug dumps in rich-text.

**Strengths.**
- No .skip/.fixme/.only/.todo, no try/catch and no browser-name conditionals anywhere in scope; hard waits are few (12) and each is commented.
- Pixel specs assert their own preconditions and use tight tolerances, e.g. e2e/editor.text-rendering.spec.ts:383-401 and e2e/editor.rich-text.spec.ts:573-576; e2e/editor.toolbar.spec.ts:324-345 documents why its limit is 4 levels and says not to raise it.
- Results are read through what a user gets: the Canvas > Save > To JSON download (saveAndReadProject), Export > PNG, layer rows, aria-pressed. No hook-set/hook-read round trips found.
- polygon and line specs assert exact vertices and hold Ctrl to switch snapping off (e2e/editor.polygon.spec.ts:75-162).
- library and startup specs read as user stories (LIB-01..14, SU-01..04) and hold font requests back with page.route instead of sleeping.
- scene-handler-lag and viewport specs explain the browser mechanism they reproduce; comments say why, not what.
- Storage is seeded from an app-free page (gotoStoragePage, e2e/support/editor.ts:839), which removes autosave races from setup.

**With a free hand.** One way in: real page.mouse and page.keyboard for every gesture, with coordinates from a single `__BB_TEST__.pointOf(target)` and a stopped page clock for double-click timing. No DOM hook overlay and no second in-page dispatcher, except the ordered-dispatch one that scene-handler-lag needs.

One way out: saved JSON for data and Export PNG for pixels, through three shared helpers (readSavedItems, exportPng, readPng). The debug snapshot only locates things.

Every matrix id appears in a test title, and a small script fails the gate when the matrix cites an id that no title carries. Geometry properties (rotated groups, snapping) live in Vitest; the browser keeps one case per gesture.

An auto fixture fails any test on an uncaught page error. e2e/ is typechecked and imports its types from src. A small Firefox subset covers the browser-specific text paths.

#### `EB/E2E-1` DOM test hooks are on by default and take real presses; specs must remember to switch them off

- architecture, high, effort L, confirmed with corrections
- Files: `src/editor/rendering/stage/CanvasTestHooks.tsx:277`, `e2e/support/editor.ts:1239`, `e2e/support/editor.ts:1356`, `e2e/editor.scene-handler-lag.spec.ts:34`
- Evidence: In ?bb-test mode a 481-line DOM overlay sits over the canvas. Its divs have pointer-events:auto and call beginResize/beginRotate/handleItemPointerDown directly. 14 specs call setCanvasTestHooksEnabled(page, false) 86 times to get past it; only 9 calls (dragCanvasHookToPoint) drive it. Five hook ids are referenced by no e2e spec.
- Fix: Add `__BB_TEST__.handleClientPoint(handle)` to canvasTestApi.ts. Replace the enable-locate-disable blocks (12 re-enables in 5 specs) with it, the 9 dragCanvasHookToPoint calls with beginGroupHandleDrag, and `canvas-group-rotater` presence checks with readStageDebug().hasGroupOverlay. Then delete CanvasTestHooks.tsx, setCanvasTestHooksEnabled and its calls.
- Correction: Counts all check out (481 lines, 86 disables in 14 specs, 12 re-enables in 5, 9 hook drags). Fix is incomplete: captureRenderSnapshot (useCanvasDebugSnapshot.ts:397-418) reads the hook divs for groupOverlay/groupHandles/hasShapeHandles; groups.spec:830-831 drag child shape handles, not group handles. Only real-mouse presses are intercepted.

#### `EB/E2E-2` ST-08/ST-09 'real canvas interaction' presses the hook div, not the Pixi handle

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.transforms.spec.ts:297`, `e2e/editor.transforms.spec.ts:307`, `e2e/editor.keyboard-routing.spec.ts:392`, `e2e/editor.properties.spec.ts:616`
- Evidence: The image test never disables the hooks, so page.mouse.down() at the centre of `canvas-shape-handle-middle-right` and `-rotater` lands on the hook div, whose onMouseDown calls beginResize/beginRotate (CanvasTestHooks.tsx:315-336). ST-02 in the same file disables hooks first. KB-17's second drag and PI-16's drag press a selected item with hooks on, so likely the same.
- Fix: Until E2E-1 lands, call setCanvasTestHooksEnabled(page, false) before each page.mouse press in these tests, as transforms.spec.ts:112 does, or use dragHandle(page, id, 'middle-right', dx, dy), which dispatches on the canvas itself.
- Second read: transforms.spec:273-314 never disables hooks; page.mouse.down lands on the pointer-events:auto hook div, which calls beginResize/beginRotate with source 'overlay'. KB-17's second drag and PI-16's drag press an already-selected item with hooks on, so canvas-selected-item-overlay takes them.

#### `EB/E2E-3` Matrix marks ST-03 and ST-14 covered in transforms.spec; no such tests exist

- test-gap, medium, effort S, not second-checked
- Files: `docs/canvas-interaction-matrix.md:187`, `docs/canvas-interaction-matrix.md:198`, `e2e/editor.transforms.spec.ts:71`, `src/editor/rendering/interactionSession.ts:962`
- Evidence: The matrix says ST-03 (rectangle rotater drag) and ST-14 (Shift-drag locks to an axis) are covered in e2e/editor.transforms.spec.ts. No title there carries either id; the rectangle test only drags and resizes. No item drag in any e2e spec holds Shift (resize-handles uses it for resize only). Axis lock is unit-tested only.
- Fix: Add to transforms.spec.ts: dragHandle(page, 'drag-resize-rect', 'rotater', ...) asserting the saved rotation; and dragItemTo(..., { shiftKey: true }) along a diagonal asserting y unchanged and x moved. Otherwise change both matrix rows to 'unit only'.

#### `EB/E2E-4` PI-05 test is titled 'updates shared opacity' but edits Rotation

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.properties.spec.ts:77`, `e2e/editor.properties.spec.ts:112`, `docs/canvas-interaction-matrix.md:319`
- Evidence: 'PI-01 PI-05 shows the empty state and updates shared opacity for multi-selection' uses fixtures named multi-opacity-*, fills Rotation with 45 and asserts rotation: 45. No test in the file edits a shared opacity (the word appears only in shadow fixtures and slider-presence checks). The matrix marks PI-05 'Edit shared opacity' covered here.
- Fix: In that test, also set the shared opacity field for the two rectangles and assert both saved nodes; rename the test to what it edits. If a multi-selection has no shared opacity field, correct matrix row PI-05 instead.
- Second read: Test at properties.spec:77 only fills Rotation and asserts rotation 45; no test edits a shared opacity. Rectangles have no Opacity field at all (only images and groups do), so the applicable fix is correcting matrix row PI-05 or using two images.

#### `EB/E2E-5` No browser test ever sees the app's error banner

- test-gap, medium, effort S, not second-checked
- Files: `src/App.tsx:382`, `e2e/support/editor.ts:1530`
- Evidence: The banner (`.app-status-error`, role="alert") is fed by 42 setErrorMessage call sites. No spec in e2e/ asserts it: the only getByRole('alert') checks are inside the Google-font and Library dialogs. Opening malformed JSON, an unreadable image or a bad font through the real file chooser is never exercised in a browser.
- Fix: Add e2e/editor.errors.spec.ts: load `{not json` through startProjectFileChooser, upload a zero-byte .ttf and a corrupt image. Each case asserts page.getByRole('alert') text, an unchanged layer count and a disabled Undo button.

#### `EB/E2E-6` 'aligned across repeated transforms' checks nothing after the repeat; its drags drop their steps

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.transforms.spec.ts:572`, `e2e/editor.transforms.spec.ts:652`, `e2e/editor.transforms.spec.ts:660`, `e2e/support/editor.ts:1363`
- Evidence: After the second rotate and resize the only assertion is that JSON.stringify(nodes) changed. All four gestures go through dragCanvasHookToPoint (hook div, not Pixi). It passes `steps` to movePointerToCanvasPoint, which takes two parameters, so the argument is dropped and each drag is a single jump.
- Fix: Repeat the mapPointBetweenFrames check after the second resize, or delete lines 652-660 and 'repeated' from the title. Drive the gestures with beginGroupHandleDrag + movePointerToCanvasPoint + releasePointer; delete dragCanvasHookToPoint and beginCanvasHookDrag.
- Second read: After the second rotate and resize (transforms.spec:652-660) the only assertion is that saved nodes JSON differs. dragCanvasHookToPoint passes steps to two-parameter movePointerToCanvasPoint, so each drag is one pointermove; e2e/ is in no tsconfig, so nothing flags it.

#### `EB/E2E-7` Crop 'hook sizing stable' test compares a hard-coded 16px div with itself

- misleading-test, medium, effort S, confirmed by second read
- Files: `e2e/editor.image-crop.spec.ts:50`, `e2e/editor.image-crop.spec.ts:89`, `src/editor/rendering/stage/CanvasTestHooks.tsx:222`
- Evidence: The test compares the width and height of `canvas-crop-handle-middle-right` before and after a zoom change. That div is test scaffolding styled with literal `width: '16px', height: '16px'`, so those two assertions cannot fail. Only the rotater-offset check depends on app state, and it too measures hook divs.
- Fix: Read cropSession.cropHandleViewportPoints and the full-image rotater point from readStageDebug before and after the zoom, and assert the rotater's screen distance from the frame is unchanged. Drop the width/height assertions.
- Second read: canvas-crop-handle-* divs have literal 16px width/height (CanvasTestHooks.tsx:222-223), so the two size assertions cannot fail. Only the rotater-offset check depends on app-derived points. The debug snapshot does expose cropHandleViewportPoints and fullImageRotaterViewportPoint for the proposed fix.

#### `EB/E2E-8` e2e/ and playwright.config.ts are not typechecked

- tooling, medium, effort M, not second-checked
- Files: `package.json:11`, `tsconfig.test.json:3`, `e2e/support/editor.ts:1363`, `e2e/support/editor.ts:1005`
- Evidence: `npm run typecheck` runs three tsconfigs that include only src, vite.config.ts and eslint.config.js. editor.ts:1363 passes three arguments to a two-parameter function unnoticed. editor.ts re-declares HandleName, GroupHandleName and ClickOpts, which canvasTestApi.ts already exports, so the copies can drift.
- Fix: Add tsconfig.e2e.json (include e2e and playwright.config.ts; types node and @playwright/test), append it to the typecheck script and fix what surfaces. Import HandleName, GroupHandleName, ClickOpts and BBTestApi from src/editor/rendering/stage/canvasTestApi.ts instead of the copies.

#### `EB/E2E-9` Rotated-group specs are unit tests in a browser, backed by 921 lines of re-derived geometry

- structure, medium, effort M, not second-checked
- Files: `e2e/support/rotatedGroups.ts:267`, `e2e/support/rotatedGroups.ts:591`, `e2e/editor.rotated-groups.matrix.spec.ts:103`, `e2e/editor.transforms.spec.ts:42`
- Evidence: The support file re-derives the group transform (mapPointBetweenFrames, getSignedResizeAxes, expectedResizeFrame). The six matrix tests compare readStageDebug geometry with it and check nothing in pixels or the saved file. transforms.spec.ts:28-68 holds a second rotatePoint/mapPointBetweenFrames; groups.spec.ts:84 a third rotatePoint.
- Fix: Move 'items follow the frame' to Vitest beside interactionSession.groupResize.test.ts, calling the session functions over many angles. Keep one browser case per gesture that asserts saved JSON. Delete the copies in transforms.spec.ts and groups.spec.ts.

#### `EB/E2E-10` Readers, PNG decoding and font helpers are copy-pasted across specs

- duplication, medium, effort M, not second-checked
- Files: `e2e/editor.scene-handler-lag.spec.ts:138`, `e2e/editor.selection-gestures.spec.ts:25`, `e2e/editor.resize-handles.spec.ts:87`, `e2e/editor.rich-text.spec.ts:142`, `e2e/editor.shortcuts.spec.ts:42`, `e2e/support/editor.ts:1779`
- Evidence: Seven specs each define a 'save, flatten to leaves, pick by id' reader. 20 specs decode a PNG inside page.evaluate (43 getImageData uses) and 13 inline the Export > PNG download although exportPngPixels exists. bundledFontPath and chooseFontFamily are redefined in shortcuts and files-and-persistence; expectAlignedZoom and undoButton exist twice.
- Fix: Add to e2e/support: readSavedItems(page) returning nodes by id, exportPng(page) returning a Buffer, and one in-page readPng(base64) returning width, height and data. Replace the local copies. Import bundledFontPath from support/fonts.ts; move chooseFontFamily and undoButton into support/editor.ts.

#### `EB/E2E-11` Transform and crop tests assert loose inequalities where the result is computable

- misleading-test, low, effort S, confirmed by second read
- Files: `e2e/editor.transforms.spec.ts:99`, `e2e/editor.transforms.spec.ts:130`, `e2e/editor.transforms.spec.ts:339`, `e2e/editor.image-crop.spec.ts:213`, `e2e/editor.smoke.spec.ts:99`
- Evidence: ST-01 drags a rectangle by (180, 100) from x=140 and asserts only x > 200 and y > 200. Resizes assert width > 280 or > 320; pans assert panX !== before; crop drags assert width > 100. A gesture off by 60 px, or applied twice, passes. polygon.spec.ts asserts exact vertices for the same gestures.
- Fix: Pass { ctrlKey: true } to switch snapping off, or pick targets clear of the 512 guides, and assert exact values: x 320 and y 240 for ST-01, start width plus dx for resizes, pan delta equal to pointer travel as expectPannedBy does in scene-handler-lag.
- Second read: ST-01 moves by (180,100) and asserts only x>200, y>200; resizes assert >280/>320; image x>620, width>240; crop width>100; smoke pan !== initial. polygon.spec uses exact toEqual. Real-mouse resizes need a zoom conversion for exact values; snapping near 512 is real.

#### `EB/E2E-12` Uncaught page errors pass silently

- test-gap, low, effort M, not second-checked
- Files: `e2e/support/editor.ts:809`, `playwright.config.ts:27`
- Evidence: Nothing in e2e/ listens for `pageerror` or console errors (grep finds no listener). An uncaught exception or a React error logged during a flow fails a test only if it happens to change an asserted value.
- Fix: Export a `test` from e2e/support/editor.ts built with test.extend and an auto fixture that collects page.on('pageerror') and fails in teardown. Import it in the specs instead of @playwright/test's `test`; allow-list known noise by message.

#### `EB/E2E-13` Titles claim more than the body checks (four tests)

- misleading-test, low, effort S, confirmed with corrections
- Files: `e2e/editor.layers-favorites-controls.spec.ts:167`, `e2e/editor.toolbar.spec.ts:511`, `e2e/editor.shortcuts.spec.ts:215`, `e2e/editor.rich-text.spec.ts:130`
- Evidence: 'double-clicking inside the rename field selects a word' never reads the selection. The narrow-viewport test asserts scrollWidth >= tab right edge without asserting the toolbar overflows 900 px, so it passes vacuously if it fits (not verified either way). 'selects all … through keyboard commands' ends with a marquee and asserts through a hook div. 'own weight' is never measured.
- Fix: Assert the input's selectionStart/End span one word. Add expect(tabRightEdge).toBeGreaterThan(900). Assert the `.layer-row.active` count and drop the marquee step. Compare bold and regular ink widths in the 'bold on the baseline' row, or drop 'weight' from the title.
- Correction: Rename test never reads the selection; rich-text test never measures weight: both right. Toolbar test's vacuity at 900px is unproven (app-shell is min-width: max-content). Shortcuts test does check select-all and clear, via hook-div presence; the marquee step is extra, not over-claiming.

#### `EB/E2E-14` Dead helpers in e2e/support/editor.ts, one of them wrong

- dead-code, low, effort S, not second-checked
- Files: `e2e/support/editor.ts:1733`, `e2e/support/editor.ts:1676`, `e2e/support/editor.ts:1705`, `e2e/support/editor.ts:680`, `e2e/support/editor.ts:590`
- Evidence: No spec imports expectPropertyValue, dragRealHandle, dragRealHandleByDelta, createLayersPanelMockParityFixture (about 120 lines) or createNestedGroupFixture. expectPropertyValue is also broken: it polls parseFloat(value) with toBeTruthy, so a value of 0 can never pass, and the `compare` callback is checked once, unpolled.
- Fix: Delete the five exports. beginCanvasHookDrag goes with E2E-6.

#### `EB/E2E-15` Two crop tests still work around bug #106, which was fixed

- docs, low, effort S, not second-checked
- Files: `e2e/editor.image-crop.spec.ts:560`, `e2e/editor.image-crop.spec.ts:1115`, `e2e/editor.click-thresholds.spec.ts:120`
- Evidence: Comments say a click on a selected item commits a zero-length move that drops Width % or adds an undo step, and both tests deselect first to avoid it. Commit 642e444 (#223) fixed #106; click-thresholds.spec.ts:120 asserts Undo stays disabled after such a click. IC-22 therefore never double-clicks an already selected scaled image.
- Fix: Delete the deselect steps and comments in both tests so IC-22 double-clicks the selected image. If either test then fails, that is a live bug to report, not a reason to restore the workaround. Also reword selection-gestures.spec.ts:164 ('once the fix is in').
