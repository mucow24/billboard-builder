# Bugs: stage and import

The "stage and import" bugs of `docs/reviews/bug-followups.md`: B8 (image import without a load deadline) and B6 (filtered items shimmer) built here; B13 and B14 sized, not built.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B8 (import deadline) | 5cba4e79 | Test first: `images.test.ts` failed (4 new tests), then 16 of 16 pass. eslint on both files, `tsc -p .`. | `getImageDimensions` fails after `IMPORT_IMAGE_LOAD_DEADLINE_MS` (10 s) with "“name” did not finish loading within 10 s.", which the import's existing path shows as "Failed to import image: …"; the timer is cleared on load and on error, and the image's handlers are detached once it settles. The image store's `IMAGE_LOAD_DEADLINE_MS` is not imported: io may not import rendering (layer table), so io has its own constant of the same value. Tests (fake timers): a never-firing PNG fails at 10 s and not at 9.999 s; a never-firing SVG load check fails too; an image that loads or errors at 9.999 s gets its own outcome and leaves no timer. |

## PR description draft

## Problem

Adding an image whose load never finishes leaves the import waiting for ever with no message, and items with a shadow or blur flicker slightly between frames at fit and 25% zoom while nothing changes.
