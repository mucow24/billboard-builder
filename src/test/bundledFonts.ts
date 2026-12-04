import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The bytes of `file`, a font in `src/assets/fonts`, as an `ArrayBuffer` of its own. */
export function loadBundledFontBytes(file: string): ArrayBuffer {
  const buffer = readFileSync(resolve('src/assets/fonts', file));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}
