// Files in and out of the App shell: saving and exporting, opening projects,
// and importing images and fonts from file inputs and the clipboard. On the
// real stores, controllers and services: IndexedDB is fake-indexeddb, and
// @pixi/react's Application a stub (see src/test/setup.ts). PNG export draws
// through the renderer, which the stub does not have: the local e2e gate
// covers it (e2e/editor.export-png.spec.ts), and fileActions.test.ts
// its file name.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAppStatus } from './editor/actions/appStatus';
import { APP_CLIPBOARD_MIME_TYPE } from './app/clipboard';
import { createRectangleItem, createTextItem } from './editor/document/documentDefaults';
import { parseProjectDocument, serializeProjectDocument } from './editor/document/documentSchema';
import type { ProjectDocument } from './editor/document/documentTypes';
import { defaultDocumentLibraryService } from './editor/persistence/documentLibraryService';
import { UploadedFontPersistenceService } from './editor/persistence/uploadedFontPersistenceService';
import { useEditorStore } from './editor/state/store';
import { loadBundledFontBytes } from './test/bundledFonts';
import { makeClipboardData, makeClipboardItem } from './test/clipboard';
import { LIBRARY_DOCUMENT } from './test/documentLibrary';
import { failStorage } from './test/fakeIndexedDb';
import {
  captureDownloads,
  documentWith,
  leafItems,
  renderApp,
  setUpAppTests,
  startWith,
} from './test/renderApp';

type User = Awaited<ReturnType<typeof renderApp>>['user'];

/** What a picked file that is not an image holds. */
const NOT_AN_IMAGE = 'not an image';

/**
 * jsdom never loads an image: `Image` is replaced by one that decodes any
 * data URL as a `width` x `height` picture, unless it holds `NOT_AN_IMAGE`,
 * which fails as a browser fails a file it cannot open. Undone after the test.
 */
function stubImageDecoding(width = 640, height = 320) {
  const BrowserImage = Image;
  vi.stubGlobal('Image', function DecodingImage() {
    const image = new BrowserImage();
    let source = '';
    Object.defineProperties(image, {
      naturalWidth: { get: () => width },
      naturalHeight: { get: () => height },
      src: {
        get: () => source,
        set(value: string) {
          source = value;
          const failed = value.endsWith(btoa(NOT_AN_IMAGE));
          setTimeout(() => (failed ? image.onerror : image.onload)?.call(image, new Event(failed ? 'error' : 'load')));
        },
      },
    });
    return image;
  });
}

function pngFile(name: string, content = 'png bytes') {
  return new File([content], name, { type: 'image/png' });
}

function projectFile(document: ProjectDocument, name = 'project.json') {
  return new File([serializeProjectDocument(document)], name, { type: 'application/json' });
}

function fontFile(name: string) {
  return new File([loadBundledFontBytes('Aldrich-Regular.ttf')], name, { type: 'font/ttf' });
}

async function chooseMenuItem(user: User, ...path: Array<string | RegExp>) {
  for (const name of path) {
    await user.click(await screen.findByRole('button', { name }));
  }
}

async function addImage(user: User, file: File) {
  await user.click(screen.getByRole('button', { name: 'Add image' }));
  await user.upload(screen.getByTestId('image-upload-input'), file);
}

async function openProject(user: User, file: File) {
  await chooseMenuItem(user, 'Canvas', 'Load', 'From JSON...');
  await user.upload(screen.getByTestId('project-open-input'), file);
}

describe('App saving and exporting', () => {
  setUpAppTests();

  it('saves the canvas, unsaved changes included, to a JSON file named after it', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'saved' })]);
    const downloads = captureDownloads();

    await chooseMenuItem(user, 'Canvas', 'Save', 'To JSON');

    expect(downloads.map((download) => download.fileName)).toEqual(['Untitled canvas.json']);
    const saved = parseProjectDocument(JSON.parse(await downloads[0].blob.text()));
    expect(saved.nodes.map((node) => node.id)).toEqual(['saved']);
    expect(downloads[0].blob.type).toBe('application/json');
  });

  it('saves the canvas to the library with Ctrl+S', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'saved' })]);

    await user.keyboard('{Control>}s{/Control}');

    await waitFor(async () =>
      expect((await defaultDocumentLibraryService.listEntries()).entries.map((entry) => entry.name)).toEqual([
        'Untitled canvas',
      ]),
    );
  });

  it('exports the canvas as an SVG file named after it', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'drawn', x: 120, y: 120, width: 240, height: 120 })]);
    const downloads = captureDownloads();

    await chooseMenuItem(user, /^Export/, 'SVG');

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].fileName).toBe('Untitled canvas.svg');
    expect(downloads[0].blob.type).toBe('image/svg+xml');
    const svg = new DOMParser().parseFromString(await downloads[0].blob.text(), 'image/svg+xml');
    expect(svg.documentElement.getAttribute('viewBox')).toBe('0 0 2048 2048');
    const rects = [...svg.querySelectorAll('rect')];
    expect(rects.map((rect) => [rect.getAttribute('width'), rect.getAttribute('height')])).toEqual([['240', '120']]);
    expect(useAppStatus.getState().errorMessage).toBeNull();
  });
});

describe('App error message', () => {
  setUpAppTests();

  it('keeps a failed save to the library in view through a later favorite save, until it is dismissed', async () => {
    failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('quota nope') });
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'starred' })], ['starred']);

    await chooseMenuItem(user, 'Canvas', 'Save', 'To library');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to save "Untitled canvas" to the library: quota nope',
    );

    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Added to favorites');
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to save "Untitled canvas" to the library');

    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes the message away when the user starts something else that can fail', async () => {
    failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('quota nope') });
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'saved' })]);
    captureDownloads();

    await chooseMenuItem(user, 'Canvas', 'Save', 'To library');
    expect(await screen.findByRole('alert')).toHaveTextContent('quota nope');

    await chooseMenuItem(user, 'Canvas', 'Save', 'To JSON');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('App opening files', () => {
  setUpAppTests();

  it('opens a project from a JSON file', async () => {
    const { user } = await renderApp();

    await openProject(user, projectFile(documentWith(createTextItem({ id: 'opened-text', text: 'Opened from file' }))));

    await waitFor(() => expect(leafItems().map((item) => item.id)).toEqual(['opened-text']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a visible error when opening an invalid project file', async () => {
    const { user } = await renderApp();

    await openProject(user, new File(['not valid json'], 'broken-project.json', { type: 'application/json' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to open project: The file is not valid JSON.');
    expect(leafItems()).toEqual([]);
  });

  it('adds a picked image to the canvas, and goes back to the select tool', async () => {
    stubImageDecoding(160, 90);
    const { user } = await renderApp();
    await user.click(screen.getByRole('button', { name: /^Rect/ }));

    await addImage(user, pngFile('fixture.png'));

    await waitFor(() => expect(leafItems()).toHaveLength(1));
    expect(leafItems()[0]).toMatchObject({
      kind: 'image',
      name: 'fixture.png',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    expect(useEditorStore.getState().editor.session.activeTool).toBe('select');
  });

  it('adds a picked font to the font list, and stores it in this browser', async () => {
    const { user } = await renderApp();
    const file = fontFile('PosterSans-Regular.ttf');

    await user.upload(screen.getByTestId('font-upload-input'), file);

    const posterSans = { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' } as const;
    await waitFor(() =>
      expect(useEditorStore.getState().editor.session.availableFonts).toContainEqual({
        ...posterSans,
        weight: '400',
        style: 'normal',
      }),
    );
    await waitFor(async () => {
      const [stored] = await new UploadedFontPersistenceService().loadByReferences([posterSans]);
      expect(stored?.bytes.byteLength).toBe(file.size);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ignores a file picker closed without a file', async () => {
    const { user } = await renderApp();

    await user.upload(screen.getByTestId('image-upload-input'), []);
    await user.upload(screen.getByTestId('font-upload-input'), []);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(leafItems()).toEqual([]);
    expect(useEditorStore.getState().editor.session.availableFonts.filter((font) => font.kind === 'uploaded'))
      .toEqual([]);
  });

  it('shows import errors and clears them after later successful actions', async () => {
    stubImageDecoding();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user } = await renderApp();

    await addImage(user, pngFile('broken.png', NOT_AN_IMAGE));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to import image: “broken.png” is not an image the browser can open.',
    );
    await addImage(user, pngFile('fixed.png'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

    await openProject(user, new File(['{}'], 'broken.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to open project: The file is not a Billboard Builder project.',
    );
    await openProject(user, projectFile(documentWith(createRectangleItem({ id: 'opened-rectangle' })), 'fixed.json'));
    // The canvas holds an image that is not in the library: the app asks before replacing it.
    await user.click(
      within(await screen.findByRole('alertdialog', { name: 'Unsaved changes' })).getByRole('button', {
        name: 'Discard',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(leafItems().map((item) => item.id)).toEqual(['opened-rectangle']);

    // The browser cannot use the file as a font.
    vi.spyOn(FontFace.prototype, 'load').mockRejectedValueOnce(new DOMException('A network error occurred.'));
    await user.upload(screen.getByTestId('font-upload-input'), fontFile('broken.ttf'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to add font: “broken.ttf” is not a font the browser can use.',
    );
    await user.upload(screen.getByTestId('font-upload-input'), fontFile('Fixed-Regular.ttf'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('App pasting', () => {
  setUpAppTests();

  it('pastes a clipboard image into the canvas through the image import', async () => {
    stubImageDecoding(640, 320);
    const { user } = await renderApp();

    await user.paste(makeClipboardData({ items: [makeClipboardItem(pngFile('clipboard.png'))] }));

    await waitFor(() => expect(leafItems()).toHaveLength(1));
    expect(leafItems()[0]).toMatchObject({
      kind: 'image',
      mimeType: 'image/png',
      name: 'clipboard.png',
      originalWidth: 640,
      originalHeight: 320,
    });
  });

  it('prefers the app clipboard payload over a stale system image when pasting app-copied content', async () => {
    stubImageDecoding(640, 320);
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'copied', x: 40, y: 60 })], ['copied']);

    await user.paste(makeClipboardData({ items: [makeClipboardItem(pngFile('first-image.png'))] }));
    await waitFor(() => expect(leafItems()).toHaveLength(2));
    // The pasted image is selected: copy it, then paste with a different image still on the system clipboard.
    const copied = makeClipboardData();
    // user-event copies only a text selection, which the canvas never makes.
    fireEvent.copy(document.body, { clipboardData: copied });
    await user.paste(
      makeClipboardData({
        initialData: { [APP_CLIPBOARD_MIME_TYPE]: copied.getData(APP_CLIPBOARD_MIME_TYPE) },
        items: [makeClipboardItem(pngFile('second-image.png'))],
      }),
    );

    expect(leafItems().map((item) => [item.kind, item.name])).toEqual([
      ['rectangle', expect.any(String)],
      ['image', 'first-image.png'],
      ['image', 'first-image.png'],
    ]);
    expect(leafItems()[0].id).toBe('copied');
  });
});
