// @vitest-environment node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseProjectDocument, serializeProjectDocument } from './documentSchema';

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
