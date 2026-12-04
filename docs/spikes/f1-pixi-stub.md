# Spike F1: stage tests on real Pixi under one stub of `Application`

Step F1 of the plan to an A (`UT/T2` in the designs). Written before the
spike ran; the result follows below the condition.

## Question

Can the two test files that render the stage, `src/editor/rendering/CanvasStage.test.tsx`
and `src/App.integration.test.tsx`, run on the real `pixi.js` and `pixi-filters`,
with only `@pixi/react`'s `Application` replaced, by one stub shared by every
test file?

Before the spike each file mocks `pixi.js` with about twenty empty classes,
mocks `pixi-filters`, and mocks all of `@pixi/react` with its own copy of a
stub `Application`. Under `Application` the JSX goes to react-dom either way
(the lowercase `pixi*` tags become unknown DOM elements), so what the spike
changes is what the components themselves construct: filters, gradients, text
styles and measurements are Pixi's own.

## Pass condition

All of these, or the spike fails:

1. `vi.mock('pixi.js', ...)` and `vi.mock('pixi-filters', ...)` are gone from
   both files, and so is their `vi.mock('@pixi/react', ...)`.
2. One stub `Application`, in `src/test/pixiReactStub.tsx`, is registered once
   in `src/test/setup.ts`, keeping the rest of `@pixi/react` real. Afterwards
   the only `vi.mock('@pixi/react'` in `src` is in `src/test/setup.ts`.
3. Both files pass with the same tests as before: 11 in `CanvasStage.test.tsx`
   and 5 in `App.integration.test.tsx`, none skipped.
4. Nothing is added to make them pass: no Pixi spy, mock or stub in either
   file, and no change to code outside the tests.
5. Three runs in a row pass.
6. The other tests that reach Pixi still pass under the shared stub:
   `src/editor/rendering`, `src/app`, `src/App.test.tsx` and `src/test`.
7. The two files take at most twice as long as with the mocks. Baseline, three
   runs of the two files together at two workers, with the mocks:
   `CanvasStage.test.tsx` 621 to 653 ms, `App.integration.test.tsx` 1,184 to
   1,356 ms; Vitest's test time 1.83 to 2.01 s.

`src/editor/rendering/stage/filters/downsampledDropShadowFilter.test.ts` and
`src/editor/rendering/stage/filters/useFocusVeil.test.tsx` keep their `pixi.js` mocks:
each fakes one collaborator of the unit it tests, which is not what is asked
here.

If the spike fails, the Pixi mocks stay, moved into one shared file, and unit
tests for app and UI end at A-.

## Result: PASS

Each part of the condition, in order:

1. Both files have no `pixi.js`, `pixi-filters` or `@pixi/react` mock left
   (about 100 lines deleted).
2. `src/test/pixiReactStub.tsx` holds the one `Application`; `src/test/setup.ts`
   registers it over the real module. `grep -rn "vi.mock('@pixi/react'" src`
   finds only `src/test/setup.ts`.
3. 11 and 5 tests pass, none skipped.
4. Nothing was added to either file or to the app. One line of test-runner
   configuration was needed, which the condition did not foresee: the first run
   could not load the real `@pixi/react` at all, because it imports
   `react-reconciler/constants` without an extension, which Node's own loader
   cannot resolve. `vite.config.ts` now has Vitest load that package through
   Vite (`server.deps.inline`), as the app's build already does. It is
   configuration, not a stand-in, so the spike counts it as a pass.
5. Three runs in a row passed.
6. `src/editor/rendering`, `src/app`, `src/App.test.tsx` and `src/test` pass
   under the shared stub: 66 files, 1,008 tests, nothing on stderr.
7. Times, three runs at two workers: `CanvasStage.test.tsx` 583 to 725 ms
   (621 to 653 with the mocks), `App.integration.test.tsx` 1,297 to 1,324 ms
   (1,184 to 1,356); Vitest's test time 1.89 to 2.05 s (1.83 to 2.01). The
   wall time per run went from 4.4 to 4.6 s to 4.9 to 5.2 s, the difference
   being the time to collect the real `pixi.js`.

What made it pass where the designs' attack expected a break: step F0. The
text of a layer is laid out during render (buildTextLayers, deleted in A7, in
`PixiItemLayer.tsx`), and that measures text and builds gradients on a 2D
canvas. With the fake context of `src/test/fakeCanvasContext.ts` it has one;
under the old setup, which gave none, the real `TextStyle` and
`CanvasTextMetrics` stopped the App suite.

What it does not show: the documents these two files render have no shadow,
blur or focus veil, so the filters are still never constructed in a test
(stage coverage from these two files: `clampingBlurFilter.ts` 12.6% of lines,
`focusVeilFilter.ts` 24.7%, as before). Real Pixi is now there for a test that
adds such a layer; until one does, that the filters construct under jsdom is
unproven.

So the stage tests use the real `pixi.js` from here on. The two `pixi.js` mocks
left, in `downsampledDropShadowFilter.test.ts` and `useFocusVeil.test.tsx`,
each fake one collaborator of the unit under test, as the condition set out.
