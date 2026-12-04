/**
 * The generated part of docs/spikes/a10-harfbuzz-diff.md: the differential
 * test's tables and every disagreement, and the size and load numbers
 * scripts/harfbuzz-diff.mjs measures. That script loads this module through
 * Vite (it is TypeScript), so nothing imports it.
 */
import {
  CATEGORIES,
  CORPUS_SIZE,
  type Category,
  type DiffResult,
  type Disagreement,
  groupDisagreements,
  KINDS,
  showText,
} from './harfbuzzDiff';

export interface FileSize {
  name: string;
  bytes: number;
  gzip: number;
  brotli: number;
}

export interface Measurements {
  harfbuzzjsVersion: string;
  /** The files of the harfbuzzjs package that the main entry loads. */
  packageFiles: FileSize[];
  /** Fresh Node processes: `import('harfbuzzjs')`, then a face, a font and one shaped string. */
  nodeImportMs: number[];
  nodeFirstShapeMs: number[];
  /** A Vite build of `() => import('harfbuzzjs')`: what a lazy load would fetch. */
  lazyChunk: FileSize[];
  /** Today's production build of the app, by kind of file. */
  app: Record<'js' | 'css' | 'fonts' | 'other', FileSize & { files: number }>;
  /** The differential test in this process, all fonts. */
  differentialRunMs: number;
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const sum = (sizes: FileSize[]): FileSize =>
  sizes.reduce(
    (total, size) => ({
      name: 'total',
      bytes: total.bytes + size.bytes,
      gzip: total.gzip + size.gzip,
      brotli: total.brotli + size.brotli,
    }),
    { name: 'total', bytes: 0, gzip: 0, brotli: 0 },
  );

const ids = (glyphs: number[][]) => glyphs.map((entry) => `[${entry.join(',')}]`).join(' ');
const code = (text: string) => `\`${text.replace(/`/g, "'")}\``;

function agreementTable(result: DiffResult): string[] {
  const lines = ['| Category | Strings shaped | Agree exactly | Share |', '|---|---:|---:|---:|'];
  for (const category of CATEGORIES) {
    let shaped = 0;
    let agree = 0;
    for (const font of result.fonts) {
      shaped += font.counts[category]?.shaped ?? 0;
      agree += font.counts[category]?.agree ?? 0;
    }
    const share = shaped === 0 ? '-' : `${((agree / shaped) * 100).toFixed(1)}%`;
    lines.push(`| ${category} | ${shaped} | ${agree} | ${share} |`);
  }
  return lines;
}

function perFontTable(result: DiffResult): string[] {
  const cell = (counts: { shaped: number; agree: number } | undefined) =>
    counts ? (counts.agree === counts.shaped ? `${counts.agree}` : `**${counts.agree}/${counts.shaped}**`) : '';
  const lines = [
    `| Font | ${CATEGORIES.join(' | ')} |`,
    `|---|${CATEGORIES.map(() => '---:').join('|')}|`,
  ];
  for (const font of result.fonts) {
    const name = font.chainsGlyphs ? `${font.file} (chains glyphs)` : font.file;
    lines.push(`| ${name} | ${CATEGORIES.map((category: Category) => cell(font.counts[category])).join(' | ')} |`);
  }
  return lines;
}

function kindTable(result: DiffResult): string[] {
  const lines = ['| Kind | Disagreements |', '|---|---:|'];
  for (const kind of KINDS) {
    const count = result.disagreements.filter((disagreement) => disagreement.kind === kind).length;
    if (count > 0) lines.push(`| ${kind} | ${count} |`);
  }
  lines.push(`| **all** | ${result.disagreements.length} |`);
  return lines;
}

/** Groups of up to this many fonts list each disagreement; larger ones an example and the fonts' names. */
const LISTED_IN_FULL = 15;

function disagreementLine(disagreement: Disagreement): string {
  return `- ${disagreement.font}: port ${code(ids(disagreement.port))}, HarfBuzz ${code(ids(disagreement.harfBuzz))}`;
}

function groups(result: DiffResult): string[] {
  const lines: string[] = [];
  let kind = '';
  for (const group of groupDisagreements(result.disagreements)) {
    if (group.kind !== kind) {
      kind = group.kind;
      lines.push('', `#### ${kind}`);
    }
    const language = group.language === 'en-US' ? '' : `, language ${group.language}`;
    lines.push(
      '',
      `**${code(showText(group.text))}** (${group.category}${language}): ${group.members.length} font${group.members.length === 1 ? '' : 's'}`,
      '',
    );
    if (group.members.length <= LISTED_IN_FULL) {
      lines.push(...group.members.map(disagreementLine));
    } else {
      lines.push(
        `${disagreementLine(group.members[0]).slice(2)} (example)`,
        '',
        '<details><summary>Fonts</summary>',
        '',
        group.members.map((member) => member.font).join(', '),
        '',
        '</details>',
      );
    }
  }
  return lines;
}

function sizeTable(sizes: FileSize[]): string[] {
  const lines = ['| File | Bytes | gzip | brotli |', '|---|---:|---:|---:|'];
  for (const size of [...sizes, sum(sizes)]) {
    lines.push(`| ${size.name} | ${kb(size.bytes)} | ${kb(size.gzip)} | ${kb(size.brotli)} |`);
  }
  return lines;
}

/** The generated part of the report, between its markers. */
export function renderReport(result: DiffResult, measurements: Measurements): string {
  const { app } = measurements;
  const lazy = sum(measurements.lazyChunk);
  const appCode = sum([app.js, app.css]);
  const scriptRows = Object.entries(result.scriptCoverage).map(
    ([name, fonts]) => `| ${name} | ${fonts.length} | ${fonts.length > 0 && fonts.length <= 3 ? fonts.join(', ') : ''} |`,
  );

  return [
    `Generated by \`npm run harfbuzz:diff\`: harfbuzzjs ${measurements.harfbuzzjsVersion} (HarfBuzz ${result.harfBuzzVersion}), ${result.fonts.length} bundled fonts, ${CORPUS_SIZE} strings in the corpus. The differential test takes ${(measurements.differentialRunMs / 1000).toFixed(1)} s in Node for all fonts.`,
    '',
    '### Agreement by category',
    '',
    'A string agrees when the port and HarfBuzz draw the same glyph ids at every character. "Scripts" shapes each sample only with the fonts that have all of its characters; "small caps" only with the fonts that have `smcp` or `c2sc`; "emoji" and "keycaps" only with Noto Emoji.',
    '',
    ...agreementTable(result),
    '',
    '### Disagreements by kind',
    '',
    ...kindTable(result),
    '',
    '### Scripts the bundled fonts cover',
    '',
    'Fonts that have every character of the sample.',
    '',
    '| Script | Fonts | Which |',
    '|---|---:|---|',
    ...scriptRows,
    '',
    '### Every disagreement',
    '',
    `Glyph ids per character, in text order: \`[a,b]\` is two glyphs drawn at one character, \`[]\` a character an earlier glyph covers. Groups of more than ${LISTED_IN_FULL} fonts show one example and the fonts' names; \`npm run harfbuzz:diff\` writes all of them to tmp/a10-harfbuzz-diff.json.`,
    ...groups(result),
    '',
    '### Agreement per font',
    '',
    'Strings that agree, per category; bold where some disagree (agree/shaped). "Chains glyphs" marks the fonts the exporter gives no substitutions at all (`chainsGlyphs`, GPOS cursive attachment); the port is compared on them anyway.',
    '',
    ...perFontTable(result),
    '',
    '### Size and load time',
    '',
    'The harfbuzzjs package, the files its main entry loads:',
    '',
    ...sizeTable(measurements.packageFiles),
    '',
    'What a lazy `import(\'harfbuzzjs\')` adds to a Vite build (the chunk and the WASM file it fetches):',
    '',
    ...sizeTable(measurements.lazyChunk),
    '',
    "Today's production build (`vite build`), for comparison:",
    '',
    '| Kind | Files | Bytes | gzip | brotli |',
    '|---|---:|---:|---:|---:|',
    ...(['js', 'css', 'fonts', 'other'] as const).map(
      (kind) => `| ${kind} | ${app[kind].files} | ${kb(app[kind].bytes)} | ${kb(app[kind].gzip)} | ${kb(app[kind].brotli)} |`,
    ),
    '',
    `The lazy chunk is ${((lazy.gzip / appCode.gzip) * 100).toFixed(0)}% of today's JS and CSS gzipped (${kb(lazy.gzip)} against ${kb(appCode.gzip)}), ${((lazy.brotli / appCode.brotli) * 100).toFixed(0)}% brotli.`,
    '',
    `Load in Node, ${measurements.nodeImportMs.length} fresh processes: \`import('harfbuzzjs')\` (compiles and instantiates the WASM) median ${median(measurements.nodeImportMs).toFixed(1)} ms (${Math.min(...measurements.nodeImportMs).toFixed(1)} to ${Math.max(...measurements.nodeImportMs).toFixed(1)}); then a face, a font and the first shaped string of Barlow Regular median ${median(measurements.nodeFirstShapeMs).toFixed(1)} ms.`,
  ].join('\n');
}
