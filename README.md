# Billboard Builder

A canvas-based design editor for creating billboards, digital signage, and graphic layouts. Built with React, Pixi.js, and TypeScript.

## Features

**Canvas tools** — Select, pan, zoom, and draw with rectangle, ellipse, n-gon, polygon, line, and text tools. Multi-select with Shift-click or a marquee, alignment guides, and snapping to the edges and centres of other items and of the canvas (hold Ctrl, or Cmd on macOS, while dragging to turn it off).

**Text editing** — Full typography controls: font family, size, weight, style, alignment, line height, letter spacing, padding, color, gradients, outline, underline, strikethrough, and shadows. Upload custom fonts (TTF, OTF, WOFF, WOFF2).

**Shapes and images** — Rectangles, ellipses, n-gons, polygons, and lines with fill, stroke, gradients, corner radius, and shadow effects. Images support cropping, brightness/contrast, tint, and mirroring.

**Procedural generators** — Nine built-in pattern generators (bands, burst, zigzags, flat grid, perspective grid, scanlines, noise, vignette, scattered shapes) with configurable parameters for creating dynamic backgrounds and textures.

**Layers and groups** — Full layer panel with visibility, locking, z-ordering, and hierarchical grouping/ungrouping.

**Favorites** — Save selections as reusable components. Rename, recolor, reorder, and re-insert saved designs.

**Undo/redo** — Transaction-based history with unlimited undo/redo.

**Library** — Canvases are kept in a local library in the browser, each with a preview. Canvas > Save stores the open canvas. Canvas > Make a copy saves the open canvas as a new one named "<name> Copy" and switches to it. Starting or loading another canvas over unsaved changes asks first whether to save or discard them. A dot beside the name marks unsaved changes, and Canvas > Revert goes back to the last saved version. Rename, delete, or export any saved canvas from Canvas > Load > From library.

**File I/O** — Export to PNG at the canvas's own size, to SVG, or to a JSON project file, and open JSON project files. Upload images and custom fonts.

**Persistence** — Auto-saves the canvas being edited, the library, favorites, and uploaded fonts in the browser, in IndexedDB.

## Tech Stack

| Layer | Technology |
|---|---|
| UI framework | React 19 |
| Canvas rendering | `pixi.js` 8 with `@pixi/react` and `pixi-filters` |
| Font parsing | `harfbuzzjs` (shaping and glyph outlines for SVG export) |
| State management | Zustand |
| Validation | Zod |
| Build tool | Vite |
| Language | TypeScript (strict mode) |
| Unit tests | Vitest + React Testing Library |
| E2E tests | Playwright |

## Getting Started

**Prerequisites:** Node.js 24 (`engines.node` in `package.json`) and Git LFS: the bundled fonts in `src/assets/fonts/` are LFS objects (`.gitattributes`), and the `pre-push` hook stops a push without `git-lfs`.

```bash
npm install
npm run dev
```

The dev server starts at `http://localhost:5173` with hot module replacement.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start dev server with HMR |
| `npm start` | Start dev server in optimized mode |
| `npm run build` | Build for production (no type-check: see `npm run typecheck`) |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | Run TypeScript type checking |
| `npm run lint` | Run ESLint, then `npm run lint:css` |
| `npm run lint:css` | Fail on a class in `src/styles` that nothing uses, a doubled declaration, a component class styled in two files, or a repeated colour literal (`scripts/check-css.mjs`) |
| `npm test` | Run unit tests with coverage |
| `npm run test:watch` | Run unit tests in watch mode |
| `npm run e2e` | Run E2E tests |
| `npm run e2e:headed` | Run E2E tests with visible browser |
| `npm run e2e:status` | Show the e2e queue: the run holding it, the runs waiting, and whether it is paused |
| `npm run e2e:pause` | Stop new e2e runs from starting (the one in progress finishes) |
| `npm run e2e:resume` | Let e2e runs start again |
| `npm run css-dump` | Write the computed styles of every element in a fixed list of UI states to a file (`--out <file>`), or compare two such files (`--compare <before> <after>`); see `CLAUDE.md` |
| `npm run proof:capture -- <label>` | Export the proof kit's reference documents, and capture them on the screen, into `tmp/proof/<label>/` (see `docs/proof-kit.md`) |
| `npm run proof:compare -- <before> <after>` | Compare two proof kit captures pixel by pixel |
| `npm run proof:perf` | Measure the text path's frame times, textures and memory on the integrated GPU, three times (Windows with an Intel GPU only) |
| `npm run notices` | Write the npm packages part of `public/THIRD-PARTY-NOTICES.txt` from the production dependencies in `package-lock.json`, each with its licence from `node_modules`; a test fails until it is run after a dependency changes |
| `npm run preflight` | Optional, not needed to merge: run the whole suite locally (clean tree, matrix check, lint, dead code, typecheck, unit tests, e2e) on the pushed HEAD and post its `preflight` status (see `CLAUDE.md`) |
| `npm run check-matrix` | Fail when an id of `docs/canvas-interaction-matrix.md` is in no test title and not marked as a gap, or a test title names an id it lacks; the gate runs it second, after the clean-tree check, and so does CI's `quality` job (`node scripts/check-matrix.mjs` alone only reports) |

## Adding Fonts

Place `.ttf`, `.otf`, `.woff`, or `.woff2` files in `src/assets/fonts/`. The app automatically loads every supported font file in that directory at startup and adds it to the font picker.

New text is set in Barlow (`Barlow-Regular.ttf`), a bundled font, so that it exports to SVG, which text in a system font such as Arial does not. Its files load before the editor appears, with the fonts of the saved canvas, and the others load after it (see `runEditorStartup`).

Users can also add fonts at runtime from the font menu: "Import font from file…" takes a font file, and "Import font from Google…" finds a family on Google Fonts by name and downloads the styles that are ticked. Imported fonts are stored in the browser (IndexedDB) for as long as a canvas, a favorite or a starred font uses them.

The font menu lists the fonts of the open canvas and the starred ones above the full list. A star marks a font, or a family with all its weights, as a favorite; favorites are kept in the browser, apart from any canvas.

A canvas that uses fonts the browser does not have (it was made on another computer, or its stored fonts are gone) gets them back by itself: when such a canvas is opened, each missing font is looked up on Google Fonts by name, and the ones found there are downloaded and stored like an imported font, with no action from the user. A font that is not on Google Fonts stays listed under "Missing fonts".

Both use the Google Fonts Developer API, which needs an API key. The build reads it from `VITE_GOOGLE_FONTS_API_KEY` (for local development, in a git-ignored `.env.local`); a build without it lists the "Import font from Google…" menu item greyed out and does not look missing fonts up.

### Rich text

Part of a text layer's text can be styled with tags typed into the text itself:

| Tag | Effect |
|---|---|
| `<b>…</b>` | Bold |
| `<i>…</i>` | Italic |
| `<u>…</u>` | Underline |
| `<s>…</s>` | Strikethrough |
| `<color=red>…</color>` | Solid colour: `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA` or a CSS colour name |
| `<gradient start=red end=blue angle=90>…</gradient>` | Gradient across the tagged text, starting over on each line; `angle` is optional and 0 (top to bottom) by default |
| `<noparse>…</noparse>` | Shown as typed, tags included |

Tag names ignore case. Tags may nest and overlap; a closing tag closes only its own tag, and a tag left open runs to the end of the text. Anything that is not one of these tags, well formed, is ordinary text (`a < b`, `<3`). Tagged text exports to PNG and SVG as it looks on the canvas. See `src/editor/document/richText.ts`.

### Emoji

Emoji that a text's font does not have are drawn from the bundled Noto Emoji (`NotoEmoji-Regular.ttf`), a black-and-white emoji font, instead of the system's colour emoji font, so they take the text's fill, gradient, shadow and outline and export to SVG like any glyph. Noto Emoji is used for no ASCII character: its space, digits, `#` and `*` are as wide as an emoji, so a font that lacks them gets them from the system as before. Keycaps (such as 1️⃣) start with a digit, `#` or `*`, so they reach Noto Emoji another way: before drawing, each keycap is swapped for a private-use character (U+100000 to U+10000B), which the bundled font maps straight to its keycap picture. See `src/editor/fonts/emojiFallback.ts`.

Noto Emoji is not listed in the font picker: every font falls back to it already, and as a text's own font it would draw no letters.

Known limit: Firefox still draws an emoji with a skin tone (such as 👍🏽) from the system's colour emoji font, so there it stays in colour and SVG export does not match it. Chromium and WebKit draw it from Noto Emoji.

The bundled `NotoEmoji-Regular.ttf` is made from Google's by `scripts/patch-noto-emoji-keycaps.py`, which makes two changes. It fixes the weight at 400, the only weight the app uses, which keeps the same outlines and halves the file. It also adds those 12 characters to the font's character map. When updating the font, start from Google's `NotoEmoji[wght].ttf` and run the script on it (needs Python with `fonttools`):

```bash
python scripts/patch-noto-emoji-keycaps.py path/to/NotoEmoji[wght].ttf src/assets/fonts/NotoEmoji-Regular.ttf
```

`src/editor/text/emojiKeycapFont.test.ts` fails if the bundled file lacks the patch.

## Testing

### Unit tests

```bash
npm test              # run once with coverage
npm run test:watch    # watch mode
```

Uses Vitest with jsdom and React Testing Library. Coverage is reported with V8.

The unit suite draws no pixels. It runs with a fake 2D canvas context (`src/test/fakeCanvasContext.ts`) and a stub of `@pixi/react`'s Application (`src/test/pixiReactStub.tsx`), so it checks what is data: the document model, the reducer and stores, storage on fake-indexeddb, text measurement, line breaking and layout, SVG export's output, and what the stage draws as data (shapes, filter settings). Pixels (the Pixi stage, PNG export, the shader filters) and real mouse and keyboard gestures are checked only by the e2e suite, which GitHub runs for every pull request on Windows runners, drawn by a software renderer.

### E2E tests

```bash
npm run e2e           # run E2E tests
npm run e2e:headed    # run with visible browser
```

E2E tests use Playwright against a production build served locally. Each run builds the checkout it is started from and serves it on a free port chosen by the operating system, so runs in several checkouts never share a server. Browser runs still go one at a time on a machine, through the queue in `scripts/e2eQueue.mjs` (see `CLAUDE.md`).

The run a pull request needs is GitHub's, the required check `e2e`, on Windows runners that draw with a software renderer (see "E2E on GitHub" in `CLAUDE.md`). A local run draws the WebGL canvas with the machine's GPU; nothing requires one.

## Architecture

Each directory of `src/editor` is a layer, and which may import which is one table, `layerTable` in `eslint.config.js`, which lint enforces. See [ARCHITECTURE.md](ARCHITECTURE.md) for the map of the code (what each directory owns and may import), the state, the flow of an edit and an export, and the rules every change keeps; the decisions behind each part are in `docs/`.

## Project Structure

```
src/
  app/                  # App bootstrap, persistence hooks, shortcuts
  editor/               # One directory per layer: see the map in ARCHITECTURE.md
    actions/            # Library, file, font and favourite operations the UI calls
    color/              # Color utilities
    core/               # Reducer, actions, selectors
    document/           # Types, schema, normalization, defaults
    fonts/              # Font registry, loading and management
    generators/         # 9 procedural pattern generators
    geometry/           # Pure geometry and snapping, shared by rendering, export and the inspector
    input/              # Keyboard and pointer-focus helpers
    io/                 # PNG/SVG/JSON export, project file reading
    persistence/        # IndexedDB services; older builds' localStorage keys copied in once
    rendering/          # Pixi canvas and pointer interaction
    state/              # Zustand store setup
    text/               # Text measurement, line breaking, layout, shaping, glyph outlines
    ui/                 # Toolbar, inspector, layer panel
  styles/               # Global stylesheets
  assets/fonts/         # Bundled font files
  test/                 # Test utilities and setup
e2e/                    # Playwright E2E tests
scripts/                # Helper scripts (preflight gate, E2E runner)
docs/                   # Design decisions (document model, rendering, SVG export, library), interaction test coverage matrix, the proof kit; the bug list and the latest report card in reviews/
```

## Keyboard Shortcuts

### Tools

| Key | Tool |
|---|---|
| V | Select |
| H | Hand (pan) |
| Z | Zoom |
| T | Text |
| R | Rectangle |
| O | Ellipse |
| G | N-gon |
| P | Polygon |
| L | Line |

### Editing

On macOS, Cmd works wherever Ctrl is listed for a key.

| Shortcut | Action |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Y / Ctrl+Shift+Z | Redo |
| Ctrl+C | Copy |
| Ctrl+X | Cut |
| Ctrl+V | Paste |
| Ctrl+D | Duplicate |
| Ctrl+B | Bold the selected text, or unbold it when all of it is bold |
| Ctrl+I | Italicize the selected text, or straighten it when all of it is italic |
| Ctrl+A | Select all |
| Ctrl+S | Save to the library |
| Alt+Click | Select through the items under the cursor: each click steps to the next one down, including locked and covered items; a group is selected first, then each of its items under the cursor |
| Alt+Drag a corner handle | Scales the selection like a picture of itself: the resize is proportional, and font sizes, letter spacing, padding, outlines, corner radii, shadows and blur scale with the boxes |
| Drag over a covered selected item | Moves the selection, even when another item is on top; a click there selects the top item |
| Ctrl+G | Group |
| Ctrl+Shift+G | Ungroup |
| Delete / Backspace | Delete selected |
| Escape | Select the parent group; with nothing above, deselect and switch to the Select tool |
| Arrow keys | Nudge (1px) |
| Shift+Arrow keys | Nudge (5px) |
| Ctrl+Up / Ctrl+Down | Bring forward / send backward |
| Ctrl+Shift+Up / Ctrl+Shift+Down | Bring to front / send to back |
| 1 / 2 / 3 | Open the Properties / Layers / Favorites tab, or collapse it when it is already open |
| Hold Space | Pan by dragging, with any tool |
| Hold F | Dim everything outside the canvas, to show what an export covers |

### Font menu

| Key | Action |
|---|---|
| Up / Down, Home / End | Move through the fonts of every section |
| Enter / Space | Pick the font, or open a typeface's weights |
| Left / Right | Open a typeface's weights / go back from them |
| * | Star the font, or take its star away |
| Tab / Shift+Tab | Move between the section headers, the import commands and the fonts; past either end, leave the menu |
| Escape | Close the weights, then the menu |
