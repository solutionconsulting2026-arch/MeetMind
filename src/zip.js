// Minimal .zip reader (stored and deflate entries), enough for uploaded code bundles.
import zlib from "node:zlib";

export function unzip(buf, { maxFiles = 500, maxBytes = 20 * 1024 * 1024 } = {}) {
  // Find the end-of-central-directory record (it sits in the last 64 KB + 22 bytes).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw Object.assign(new Error("Not a valid .zip file"), { status: 400 });
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count > maxFiles) throw Object.assign(new Error(`The zip has ${count} entries (max ${maxFiles})`), { status: 400 });
  const out = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw Object.assign(new Error("Corrupt .zip (central directory)"), { status: 400 });
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue; // folder entry
    if (/(^|\/)(__MACOSX|\.DS_Store$)/.test(name)) continue;
    total += size;
    if (total > maxBytes) throw Object.assign(new Error("The zip is too large once unpacked"), { status: 400 });
    if (buf.readUInt32LE(local) !== 0x04034b50) throw Object.assign(new Error("Corrupt .zip (local header)"), { status: 400 });
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw Object.assign(new Error(`Unsupported compression in ${name}`), { status: 400 });
    out.push({ path: name, data });
  }
  return out;
}
