/**
 * WOFF (1.0) files as the TrueType or OpenType files they wrap: HarfBuzz reads
 * only the latter, and fonts can be uploaded as WOFF. A WOFF file is the same
 * tables, each compressed with zlib or stored as it is, behind a header of its
 * own (https://www.w3.org/TR/WOFF/). WOFF2 is another format, which neither
 * opentype.js nor this reads.
 */

const WOFF_SIGNATURE = 0x774f4646; // 'wOFF'
const WOFF_HEADER_SIZE = 44;
const WOFF_ENTRY_SIZE = 20;
const SFNT_HEADER_SIZE = 12;
const SFNT_ENTRY_SIZE = 16;

/** Whether `bytes` is a WOFF (1.0) file. */
export function isWoff(bytes: ArrayBuffer): boolean {
  return bytes.byteLength >= WOFF_HEADER_SIZE && new DataView(bytes).getUint32(0) === WOFF_SIGNATURE;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(data.slice()).body!.pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const padded = (length: number) => (length + 3) & ~3;

/** The TrueType or OpenType file a WOFF file wraps. Rejects on a file that is not one, or is damaged. */
export async function woffToSfnt(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isWoff(bytes)) throw new Error('Not a WOFF file.');
  const woff = new DataView(bytes);
  const flavor = woff.getUint32(4);
  const numTables = woff.getUint16(12);

  const tables = await Promise.all(
    Array.from({ length: numTables }, async (_, index) => {
      const entry = WOFF_HEADER_SIZE + index * WOFF_ENTRY_SIZE;
      const tag = woff.getUint32(entry);
      const offset = woff.getUint32(entry + 4);
      const compLength = woff.getUint32(entry + 8);
      const origLength = woff.getUint32(entry + 12);
      const checksum = woff.getUint32(entry + 16);
      if (offset + compLength > bytes.byteLength) throw new Error('A WOFF table runs past the end of the file.');
      const stored = new Uint8Array(bytes, offset, compLength);
      const data = compLength < origLength ? await inflate(stored) : stored;
      if (data.byteLength !== origLength) throw new Error('A WOFF table does not inflate to its length.');
      return { tag, checksum, data };
    }),
  );

  const directorySize = SFNT_HEADER_SIZE + numTables * SFNT_ENTRY_SIZE;
  const total = tables.reduce((size, table) => size + padded(table.data.byteLength), directorySize);
  const sfnt = new ArrayBuffer(total);
  const out = new DataView(sfnt);
  const bytesOut = new Uint8Array(sfnt);

  // The offset table: its search fields are derived from the table count.
  const power = numTables > 0 ? 2 ** Math.floor(Math.log2(numTables)) : 0;
  out.setUint32(0, flavor);
  out.setUint16(4, numTables);
  out.setUint16(6, power * 16);
  out.setUint16(8, power > 0 ? Math.log2(power) : 0);
  out.setUint16(10, numTables * 16 - power * 16);

  let offset = directorySize;
  tables.forEach(({ tag, checksum, data }, index) => {
    const entry = SFNT_HEADER_SIZE + index * SFNT_ENTRY_SIZE;
    out.setUint32(entry, tag);
    out.setUint32(entry + 4, checksum);
    out.setUint32(entry + 8, offset);
    out.setUint32(entry + 12, data.byteLength);
    bytesOut.set(data, offset);
    offset += padded(data.byteLength);
  });
  return sfnt;
}
