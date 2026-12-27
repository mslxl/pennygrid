// Reads a picked export without holding what the import does not use. A Qianji
// workbook embeds every bill's photo, often a hundred times the size of the
// table; the photos are skipped where they lie in the file, never read.

/** The largest file the picker hands over. */
export const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const PICTURES = /^xl\/(media|drawings)\//;

interface Entry {
  /** Where its data starts and the next entry's does. */
  offset: number;
  end: number;
  /** Its record in the directory. */
  record: Uint8Array;
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function slice(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/** The entries to keep, or null when the file is not a plain zip. */
async function keptEntries(file: Blob): Promise<Entry[] | null> {
  // The directory's end is the last thing in the file, before a comment.
  const tail = await slice(file, Math.max(0, file.size - 65_557), file.size);
  const view = viewOf(tail);
  let at = tail.length - 22;
  while (at >= 0 && view.getUint32(at, true) !== END_OF_DIRECTORY) at -= 1;
  if (at < 0) return null;
  const directoryAt = view.getUint32(at + 16, true);
  const directory = await slice(file, directoryAt, directoryAt + view.getUint32(at + 12, true));
  const records = viewOf(directory);
  const entries: (Entry & { name: string })[] = [];
  for (let from = 0; from + 46 <= directory.length; ) {
    if (records.getUint32(from, true) !== CENTRAL_HEADER) return null;
    const nameLength = records.getUint16(from + 28, true);
    const length = 46 + nameLength + records.getUint16(from + 30, true) + records.getUint16(from + 32, true);
    entries.push({
      name: new TextDecoder().decode(directory.subarray(from + 46, from + 46 + nameLength)),
      offset: records.getUint32(from + 42, true),
      end: directoryAt,
      record: directory.slice(from, from + length),
    });
    from += length;
  }
  entries.sort((left, right) => left.offset - right.offset);
  entries.forEach((entry, index) => {
    entry.end = entries[index + 1]?.offset ?? directoryAt;
  });
  return entries.filter((entry) => !PICTURES.test(entry.name));
}

/** The workbook without its pictures. */
async function withoutPictures(file: Blob): Promise<Uint8Array | null> {
  const entries = await keptEntries(file);
  if (!entries) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  const add = (part: Uint8Array) => {
    parts.push(part);
    size += part.length;
  };
  for (const entry of entries) {
    const data = await slice(file, entry.offset, entry.end);
    if (data.length < 4 || viewOf(data).getUint32(0, true) !== LOCAL_HEADER) return null;
    viewOf(entry.record).setUint32(42, size, true);
    add(data);
  }
  const directoryAt = size;
  for (const entry of entries) add(entry.record);
  const end = new Uint8Array(22);
  const view = viewOf(end);
  view.setUint32(0, END_OF_DIRECTORY, true);
  view.setUint16(8, entries.length, true);
  view.setUint16(10, entries.length, true);
  view.setUint32(12, size - directoryAt, true);
  view.setUint32(16, directoryAt, true);
  add(end);

  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export async function readImportFile(file: File, name: string): Promise<Uint8Array> {
  const slim = /\.xls[xm]$/i.test(name) ? await withoutPictures(file) : null;
  return slim ?? new Uint8Array(await file.arrayBuffer());
}
