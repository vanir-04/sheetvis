// Minimal zip reading and writing, for project files. Writes uncompressed
// entries (audio barely compresses); reads stored and deflated ones, so a
// project that was unzipped and re-zipped by hand still opens. Works in the
// browser and in Node.

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    c = crcTable[(c ^ bytes[index]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const localSignature = 0x04034b50;
const centralSignature = 0x02014b50;
const endSignature = 0x06054b50;
const utf8Flag = 0x0800;
const dosDate = 0x21; // 1 January 1980: the format needs some date.

// entries: [{ name, data: Uint8Array }]. Returns the file as a list of byte
// chunks, so a large song isn't copied into one more buffer.
export function createZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = new TextEncoder().encode(name);
    // Fields the local and central headers share, from "version needed" on.
    const shared = new DataView(new ArrayBuffer(26));
    shared.setUint16(0, 20, true);
    shared.setUint16(2, utf8Flag, true);
    shared.setUint16(8, dosDate, true);
    shared.setUint32(10, crc32(data), true);
    shared.setUint32(14, data.length, true);
    shared.setUint32(18, data.length, true);
    shared.setUint16(22, nameBytes.length, true);
    const sharedBytes = new Uint8Array(shared.buffer);

    const local = new Uint8Array(30);
    new DataView(local.buffer).setUint32(0, localSignature, true);
    local.set(sharedBytes, 4);
    parts.push(local, nameBytes, data);

    const header = new Uint8Array(46);
    const view = new DataView(header.buffer);
    view.setUint32(0, centralSignature, true);
    view.setUint16(4, 20, true);
    header.set(sharedBytes, 6);
    view.setUint32(42, offset, true);
    central.push(header, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, endSignature, true);
  view.setUint16(8, entries.length, true);
  view.setUint16(10, entries.length, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, offset, true);
  return [...parts, ...central, end];
}

// Returns a Map of entry name to Uint8Array.
export async function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(view);
  const entries = new Map();
  let position = view.getUint32(end + 16, true);

  for (let count = view.getUint16(end + 10, true); count > 0; count -= 1) {
    if (view.getUint32(position, true) !== centralSignature) {
      throw new Error("the file is damaged");
    }
    const method = view.getUint16(position + 10, true);
    const crc = view.getUint32(position + 16, true);
    const size = view.getUint32(position + 20, true);
    const nameLength = view.getUint16(position + 28, true);
    const localOffset = view.getUint32(position + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(position + 46, position + 46 + nameLength));
    position += 46 + nameLength + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);

    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const stored = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) {
      throw new Error("the file uses an unsupported kind of compression");
    }
    const data = method === 0 ? stored : await inflate(stored);
    if (crc32(data) !== crc) {
      throw new Error("the file is damaged");
    }
    entries.set(name, data);
  }
  return entries;
}

function findEnd(view) {
  // The end record is last, followed only by an optional comment (max 64 KB).
  const lowest = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let position = view.byteLength - 22; position >= lowest; position -= 1) {
    if (view.getUint32(position, true) === endSignature) {
      return position;
    }
  }
  throw new Error("the file is incomplete or not a project");
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
