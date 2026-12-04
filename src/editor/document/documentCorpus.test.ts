// @vitest-environment node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { normalizeProjectDocument } from './documentNormalizer';
import { parseProjectDocument, serializeProjectDocument } from './documentSchema';
import type { CanvasNode, ProjectDocument } from './documentTypes';
import { collectLeafItems, getNodeEntry, updateItemNode, visitNodes } from './sceneGraph';

// The golden corpus: project files as older builds saved them, each opened
// through parseProjectDocument (the real load path: the schema strips unknown
// keys, then the normalizer fills and repairs) and compared with what that
// returned when it was recorded. A change to loading that changes what any of
// them opens as fails here, and the golden file's diff shows exactly what moved.
//
// Every `*.json` under src/test/fixtures/documents is a case, in any folder,
// except the `*.golden.json` recordings beside them. To add a file (a real
// project exported from the app, for example), drop it in that folder, or in
// its owner/ folder, and record its golden once:
//
//   RECORD_DOCUMENT_GOLDEN=1 npx vitest run src/editor/document/documentCorpus.test.ts
//
// Recording rewrites every golden file; review the diff before committing. A
// change that means to change what a file opens as re-records and lists the
// golden entries it changed. Without the variable a case with no golden fails.

const corpusDir = fileURLToPath(new URL('../../test/fixtures/documents', import.meta.url));
const GOLDEN_SUFFIX = '.golden.json';
const record = process.env.RECORD_DOCUMENT_GOLDEN === '1';

function listCorpusFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return listCorpusFiles(path);
      return entry.name.endsWith('.json') && !entry.name.endsWith(GOLDEN_SUFFIX) ? [path] : [];
    })
    .sort();
}

/**
 * The document as plain JSON data. Comparing data, not text, keeps the test
 * blind to key order; going through JSON drops undefined fields and turns -0
 * into 0, as saving does.
 */
function asData(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

const cases = listCorpusFiles(corpusDir).map((path) => ({
  name: relative(corpusDir, path).replaceAll('\\', '/'),
  path,
  goldenPath: path.replace(/\.json$/, GOLDEN_SUFFIX),
}));

describe('golden document corpus', () => {
  it('has its cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
  });

  it.each(cases)('$name opens as recorded', ({ path, goldenPath }) => {
    const opened = asData(parseProjectDocument(JSON.parse(readFileSync(path, 'utf8'))));

    if (record) {
      writeFileSync(goldenPath, `${JSON.stringify(opened, null, 2)}\n`);
      return;
    }
    if (!existsSync(goldenPath)) {
      throw new Error(
        `No golden recording for ${path}. Record it with RECORD_DOCUMENT_GOLDEN=1 (see the top of this file).`,
      );
    }
    expect(opened).toEqual(JSON.parse(readFileSync(goldenPath, 'utf8')));
  });

  it.each(cases)('$name opens the same after a save', ({ path }) => {
    const opened = parseProjectDocument(JSON.parse(readFileSync(path, 'utf8')));

    const reopened = parseProjectDocument(JSON.parse(serializeProjectDocument(opened)));

    expect(asData(reopened)).toEqual(asData(opened));
  });
});

// Item identity (step B5 of the plan to A): what the normalizer has already
// made normal it returns as itself, so an edit to one item leaves every other
// item the same object, and nothing keyed on an item draws it again.
describe('the document corpus, once open', () => {
  function open(path: string): ProjectDocument {
    return parseProjectDocument(JSON.parse(readFileSync(path, 'utf8')));
  }

  it.each(cases)('$name normalizes to itself, the same object', ({ path }) => {
    const opened = open(path);

    expect(normalizeProjectDocument(opened)).toBe(opened);
  });

  it.each(cases)('$name keeps every node but an edited item and its groups', ({ path }) => {
    const opened = open(path);
    const edited = opened.nodes.flatMap(collectLeafItems).at(-1);
    if (!edited) return;
    const changed = new Set([edited.id, ...getNodeEntry(opened.nodes, edited.id)!.ancestors.map(({ id }) => id)]);

    const next = normalizeProjectDocument({
      ...opened,
      nodes: updateItemNode(opened.nodes, edited.id, { name: `${edited.name} edited` }),
    });

    const before = new Map<string, CanvasNode>();
    visitNodes(opened.nodes, (node) => before.set(node.id, node));
    visitNodes(next.nodes, (node) => {
      if (changed.has(node.id)) expect(node).not.toBe(before.get(node.id));
      else expect(node, node.id).toBe(before.get(node.id));
    });
    expect(next.canvas).toBe(opened.canvas);
    expect(next.fonts).toBe(opened.fonts);
  });
});
