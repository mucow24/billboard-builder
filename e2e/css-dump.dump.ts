/**
 * The computed-style dump: opens a fixed list of UI states and writes the
 * computed style and box of every element in each, so that two builds can be
 * compared (`npm run css-dump`, see scripts/css-dump.mjs). Not part of the
 * e2e suite: only playwright.css-dump.config.ts matches `*.dump.ts`.
 *
 * Each state is a test of its own on a fresh page, so a state never depends on
 * how the one before it was closed. A test writes one file,
 * `<BB_CSS_DUMP_DIR>/<state>.json`; the script merges them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import {
  createEllipseFixture,
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createLineFixture,
  createNgonFixture,
  createPolygonFixture,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openEditorWithSavedCanvas, waitForBundledFonts } from './support/startup';
import {
  addGenerator,
  openFavoritesTab,
  openLayersTab,
  openLibrary,
  openPropertiesTab,
  openToolbarPopover,
} from './support/panels';
import { mockGoogleFonts } from './support/googleFonts';
import { expect, test } from './support/test';

/** One of each kind of item, apart from generators, which a state adds itself. */
const DOCUMENT = createGroupedProjectDocument([
  createRectangleFixture({ x: 40, y: 40 }),
  createEllipseFixture({ x: 300, y: 40 }),
  createNgonFixture({ x: 560, y: 40 }),
  createLineFixture(),
  createPolygonFixture(),
  createTextFixture({ x: 40, y: 600 }),
  createImageFixture({ x: 600, y: 600 }),
  createGroupNodeFixture(
    [
      createRectangleFixture({ id: 'group-rect-a', name: 'Group Rect A', x: 40, y: 800, width: 100, height: 60 }),
      createRectangleFixture({ id: 'group-rect-b', name: 'Group Rect B', x: 200, y: 820, width: 100, height: 60 }),
    ],
    { id: 'dump-group', name: 'Simple Group' },
  ),
]);

async function showProperties(page: Page) {
  await openPropertiesTab(page);
  await expect(page.getByTestId('properties-tab-body')).toBeVisible();
}

/**
 * Selects the items with these ids from their Layers rows (by test id: a row
 * is labelled with its kind, so the group's rectangles share a label with the
 * top-level one), then shows the Properties tab.
 */
async function inspect(page: Page, ...ids: string[]) {
  await openLayersTab(page);
  for (const [index, id] of ids.entries()) {
    await page.getByTestId(`layers-row-${id}`).click({ modifiers: index === 0 ? [] : ['Shift'] });
  }
  await showProperties(page);
}

async function openFontMenu(page: Page) {
  await inspect(page, 'text-item');
  await page.getByTestId('font-family-picker-trigger').click();
  await expect(page.getByTestId('font-family-picker-scroller')).toBeVisible();
}

async function saveFavorite(page: Page, id: string) {
  await inspect(page, id);
  await page.getByRole('button', { name: 'Save as favorite' }).click();
  await expect(page.getByRole('status')).toHaveText('Added to favorites');
  // The toast fades out on a timer; a state is dumped without it.
  await expect(page.getByRole('status')).toHaveCount(0);
}

async function openFavorites(page: Page) {
  await saveFavorite(page, 'rectangle-item');
  await saveFavorite(page, 'text-item');
  await openFavoritesTab(page);
  await expect(page.getByRole('button', { name: 'Insert Text:Integration text' })).toBeVisible();
}

async function openCanvasSubmenu(page: Page, item: string, shown: string) {
  await openToolbarPopover(page, 'Canvas');
  const canvasMenu = page.getByRole('group', { name: 'Canvas actions' });
  await canvasMenu.getByRole('button', { name: item, exact: true }).hover();
  await expect(canvasMenu.getByRole('button', { name: shown, exact: true })).toBeVisible();
}

/** The states, by name. Add to the end; a renamed state no longer compares. */
const STATES: Record<string, (page: Page) => Promise<void>> = {
  'properties-empty': (page) => openPropertiesTab(page),
  'layers-tab': (page) => openLayersTab(page),
  'inspector-rectangle': (page) => inspect(page, 'rectangle-item'),
  'inspector-ellipse': (page) => inspect(page, 'ellipse-item'),
  'inspector-ngon': (page) => inspect(page, 'ngon-item'),
  'inspector-line': (page) => inspect(page, 'line-item'),
  'inspector-polygon': (page) => inspect(page, 'polygon-item'),
  'inspector-text': (page) => inspect(page, 'text-item'),
  'inspector-image': (page) => inspect(page, 'image-item'),
  'inspector-group': (page) => inspect(page, 'dump-group'),
  'inspector-multiple': (page) => inspect(page, 'rectangle-item', 'text-item'),
  'inspector-generator': async (page) => {
    await addGenerator(page, 'Diagonal Bands');
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Diagonal Bands', exact: true }).click();
    await showProperties(page);
  },
  'popover-fill-colour': async (page) => {
    await inspect(page, 'rectangle-item');
    await page.getByLabel('Fill', { exact: true }).click();
    await expect(page.getByLabel('Fill hex')).toBeVisible();
  },
  'popover-font-menu': openFontMenu,
  'popover-font-submenu': async (page) => {
    await openFontMenu(page);
    const family = page.getByTestId('font-menu-section-all').getByRole('option', { name: 'Barlow', exact: true });
    await family.scrollIntoViewIfNeeded();
    await family.hover();
    await expect(page.getByTestId('font-family-picker-submenu')).toBeVisible();
  },
  'menu-canvas': async (page) => {
    await openToolbarPopover(page, 'Canvas');
    await expect(page.getByRole('group', { name: 'Canvas actions' })).toBeVisible();
  },
  'menu-canvas-load': (page) => openCanvasSubmenu(page, 'Load', 'From library...'),
  'menu-canvas-save': (page) => openCanvasSubmenu(page, 'Save', 'To library'),
  'menu-canvas-size': (page) => openCanvasSubmenu(page, 'Size', '1024 x 1024'),
  'menu-canvas-background': async (page) => {
    await openToolbarPopover(page, 'Canvas');
    await page.getByRole('button', { name: 'Canvas background', exact: true }).hover();
    await expect(page.locator('.color-picker-panel-inline')).toBeVisible();
  },
  'menu-export': async (page) => {
    await openToolbarPopover(page, 'Export');
    await expect(page.getByRole('group', { name: 'Export actions' })).toBeVisible();
  },
  'menu-add-generator': async (page) => {
    await openToolbarPopover(page, 'Add generator');
    await expect(page.getByRole('group', { name: 'Generator types' })).toBeVisible();
  },
  'favorites-tab': openFavorites,
  // The sort is a native select, whose open list the page cannot style: the
  // state is the toolbar sorted by name, which shows the reverse button.
  'favorites-sorted': async (page) => {
    await openFavorites(page);
    await page.getByTestId('favorites-tab-body').getByRole('combobox', { name: 'Sort favorites' }).selectOption('name');
    await expect(page.getByTestId('favorites-tab-body').getByTitle('Reverse the order')).toBeVisible();
  },
  'dialog-library': async (page) => {
    await openLibrary(page);
  },
  'dialog-google-fonts': async (page) => {
    await mockGoogleFonts(page, []);
    await openFontMenu(page);
    await page.getByRole('button', { name: 'Import font from Google…' }).click();
    await expect(page.getByRole('dialog', { name: 'Import font from Google' })).toBeVisible();
  },
};

type Styles = Record<string, string>;

interface DumpedElement {
  rect: [number, number, number, number];
  style: Styles;
  before?: Styles;
  after?: Styles;
}

/** `namespace tag` of every element in the page's body, the body included. */
function listTags(): string[] {
  const tags = new Set<string>(['http://www.w3.org/1999/xhtml span']);
  for (const element of [document.body, ...document.body.querySelectorAll('*')]) {
    tags.add(`${element.namespaceURI} ${element.localName}`);
  }
  return [...tags];
}

/** Every computed property of a new element of each tag on a blank page. */
function readDefaults(tags: string[]): Record<string, Styles> {
  const defaults: Record<string, Styles> = {};
  for (const tag of tags) {
    const [namespace, name] = tag.split(' ');
    const svgRoot = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const element = document.createElementNS(namespace, name);
    if (namespace === 'http://www.w3.org/2000/svg' && name !== 'svg') {
      svgRoot.append(element);
      document.body.append(svgRoot);
    } else {
      document.body.append(element);
    }
    const style = getComputedStyle(element);
    defaults[tag] = Object.fromEntries([...style].sort().map((property) => [property, style.getPropertyValue(property)]));
    element.remove();
    svgRoot.remove();
  }
  return defaults;
}

/**
 * Every element of the body: a path that names it, its box, and each computed
 * property that differs from the default for its tag. ::before and ::after are
 * included where they have content, against the defaults of a span.
 */
async function readElements(defaults: Record<string, Styles>): Promise<Record<string, DumpedElement>> {
  // Let transitions and other finite animations end, so no value is caught mid-way.
  const finite = document
    .getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity);
  await Promise.race([
    Promise.all(finite.map((animation) => animation.finished.catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  const round = (value: number) => Math.round(value * 100) / 100;
  const diff = (style: CSSStyleDeclaration, base: Styles): Styles => {
    const changed: Styles = {};
    for (const property of [...style].sort()) {
      const value = style.getPropertyValue(property);
      if (base[property] !== value) changed[property] = value;
    }
    return changed;
  };
  const segment = (element: Element) => {
    // React's useId ids (`_r_1_`) depend on the component tree, not on the element: left out.
    const id = element.id && !/^(_r_|:r)/.test(element.id) ? `#${element.id}` : '';
    const testId = element.getAttribute('data-testid');
    const classes = [...element.classList].map((name) => `.${name}`).join('');
    return `${element.localName}${id}${testId ? `[${testId}]` : ''}${classes}`;
  };
  const span = defaults['http://www.w3.org/1999/xhtml span'];
  const elements: Record<string, DumpedElement> = {};
  const visit = (element: Element, path: string) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const entry: DumpedElement = {
      rect: [round(box.x), round(box.y), round(box.width), round(box.height)],
      // A tag that appeared after the defaults were read is compared with nothing.
      style: diff(style, defaults[`${element.namespaceURI} ${element.localName}`] ?? {}),
    };
    for (const pseudo of ['before', 'after'] as const) {
      const pseudoStyle = getComputedStyle(element, `::${pseudo}`);
      if (pseudoStyle.content !== 'none' && pseudoStyle.content !== 'normal') {
        entry[pseudo] = diff(pseudoStyle, span);
      }
    }
    elements[path] = entry;
    // Siblings with the same segment are told apart by their position among them.
    const seen = new Map<string, number>();
    for (const child of element.children) {
      if (['script', 'style', 'link', 'template', 'noscript'].includes(child.localName)) continue;
      const name = segment(child);
      const index = seen.get(name) ?? 0;
      seen.set(name, index + 1);
      visit(child, `${path} > ${name}${index ? `:${index}` : ''}`);
    }
  };
  visit(document.body, segment(document.body));
  return elements;
}

const outputDir = process.env.BB_CSS_DUMP_DIR;

test.describe('computed-style dump', () => {
  test.skip(!outputDir, 'Run through `npm run css-dump`, which names the output folder.');

  for (const [state, open] of Object.entries(STATES)) {
    test(state, async ({ page }, testInfo) => {
      await openEditorWithSavedCanvas(page, DOCUMENT);
      await waitForBundledFonts(page);
      await open(page);

      const blank = await page.context().newPage();
      await blank.setContent('<!doctype html><html><head></head><body></body></html>');
      const defaults = await blank.evaluate(readDefaults, await page.evaluate(listTags));
      await blank.close();
      const elements = await page.evaluate(readElements, defaults);

      mkdirSync(outputDir!, { recursive: true });
      // With --repeat-each, each repeat makes a dump of its own.
      const { repeatEachIndex: repeat } = testInfo;
      writeFileSync(join(outputDir!, `${state}.${repeat}.json`), JSON.stringify({ state, repeat, defaults, elements }));
    });
  }
});
