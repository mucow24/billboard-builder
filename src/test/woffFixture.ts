import { deflateSync } from 'node:zlib';

/**
 * `sfnt` (a TrueType or OpenType file) wrapped as WOFF 1.0, each table
 * compressed with zlib where that makes it smaller: what a font uploaded as
 * .woff looks like, made from a bundled font.
 */
export function sfntToWoff(sfnt: ArrayBuffer): ArrayBuffer {
  const input = new DataView(sfnt);
  const numTables = input.getUint16(4);
  const tables = Array.from({ length: numTables }, (_, index) => {
    const entry = 12 + index * 16;
    const offset = input.getUint32(entry + 8);
    const length = input.getUint32(entry + 12);
    const data = new Uint8Array(sfnt, offset, length);
    const compressed = deflateSync(data);
    return {
      tag: input.getUint32(entry),
      checksum: input.getUint32(entry + 4),
      origLength: length,
      stored: compressed.byteLength < length ? new Uint8Array(compressed) : data,
    };
  });

  const padded = (length: number) => (length + 3) & ~3;
  const headerSize = 44 + numTables * 20;
  const total = tables.reduce((size, table) => size + padded(table.stored.byteLength), headerSize);
  const woff = new ArrayBuffer(total);
  const out = new DataView(woff);
  const bytes = new Uint8Array(woff);
  out.setUint32(0, 0x774f4646);
  out.setUint32(4, input.getUint32(0));
  out.setUint32(8, total);
  out.setUint16(12, numTables);
  out.setUint32(16, sfnt.byteLength);
  let offset = headerSize;
  tables.forEach((table, index) => {
    const entry = 44 + index * 20;
    out.setUint32(entry, table.tag);
    out.setUint32(entry + 4, offset);
    out.setUint32(entry + 8, table.stored.byteLength);
    out.setUint32(entry + 12, table.origLength);
    out.setUint32(entry + 16, table.checksum);
    bytes.set(table.stored, offset);
    offset += padded(table.stored.byteLength);
  });
  return woff;
}
