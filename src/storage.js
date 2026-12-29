// Storage drivers. All expose the same small interface:
//   putJSON / getJSON / putBuffer / putFile / download / list / remove / sendMedia
//   localPath(key) -> a readable local file path, or null for remote stores
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "./config.js";

class LocalStorage {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true });
  }
  p(key) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root)) throw new Error("bad key");
    return full;
  }
  async putBuffer(key, buf) {
    const file = this.p(key);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, file);
  }
  putJSON(key, obj) {
    return this.putBuffer(key, JSON.stringify(obj, null, 2));
  }
  async getJSON(key) {
    try {
      return JSON.parse(await fsp.readFile(this.p(key), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async putFile(key, localPath) {
    const file = this.p(key);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.copyFile(localPath, file);
  }
  async download(key, dest) {
    await fsp.copyFile(this.p(key), dest);
    return dest;
  }
  async localPath(key) {
    const file = this.p(key);
    return fs.existsSync(file) ? file : null;
  }
  async list(prefix) {
    const out = [];
    const walk = async (dir) => {
      let entries = [];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (!e.name.endsWith(".tmp")) out.push(path.relative(this.root, full).split(path.sep).join("/"));
      }
    };
    await walk(this.p(prefix));
    return out;
  }
  async remove(prefix) {
    await fsp.rm(this.p(prefix), { recursive: true, force: true });
  }
  async listSized(prefix) {
    const keys = await this.list(prefix);
    return Promise.all(keys.map(async (key) => ({ key, size: (await fsp.stat(this.p(key))).size })));
  }
  async readStream(key, start, end) {
    return fs.createReadStream(this.p(key), { start, end });
  }
  async sendMedia(key, req, res, contentType) {
    const file = this.p(key);
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.sendFile(file, { headers: { "Content-Type": contentType } });
  }
}

// Vercel Blob (private store). Credentials come from the store connected to the
// Vercel project (BLOB_READ_WRITE_TOKEN, or OIDC + BLOB_STORE_ID).
// Blob operations are metered (the free plan suspends the store once the monthly
// quota is used up), so small JSON documents are kept in memory for a short while
// and writes go through the cache. Warm function instances then answer most reads
// (users, settings, meeting lists) without touching Blob.
const JSON_TTL_MS = Number(process.env.BLOB_JSON_TTL_MS || 60000);

class VercelBlobStorage {
  cache = new Map();
  async init() {
    this.blob = await import("@vercel/blob");
    return this;
  }
  async putBuffer(key, body, contentType = "application/octet-stream") {
    await this.blob.put(key, body, {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType,
    });
  }
  async putJSON(key, obj) {
    const text = JSON.stringify(obj, null, 2);
    const hit = this.cache.get(key);
    // Skip writes that would not change anything (e.g. the desktop re-sending the same calendar).
    if (hit && hit.text === text && Date.now() - hit.at < JSON_TTL_MS) return;
    await this.putBuffer(key, text, "application/json");
    this.cache.set(key, { at: Date.now(), text });
  }
  async getJSON(key) {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < JSON_TTL_MS) return hit.text == null ? null : JSON.parse(hit.text);
    const r = await this.blob.get(key, { access: "private", useCache: false });
    const text = !r || r.statusCode !== 200 ? null : await new Response(r.stream).text();
    this.cache.set(key, { at: Date.now(), text });
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value);
    return text == null ? null : JSON.parse(text);
  }
  async putFile(key, localPath, contentType) {
    await this.blob.put(key, fs.createReadStream(localPath), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType,
      multipart: true,
    });
  }
  async download(key, dest) {
    const r = await this.blob.get(key, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) throw new Error(`blob not found: ${key}`);
    await pipeline(Readable.fromWeb(r.stream), fs.createWriteStream(dest));
    return dest;
  }
  async localPath() {
    return null;
  }
  async list(prefix) {
    const keys = [];
    let cursor;
    do {
      const r = await this.blob.list({ prefix, cursor, limit: 1000 });
      keys.push(...r.blobs.map((b) => b.pathname));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return keys;
  }
  async remove(prefix) {
    for (const k of this.cache.keys()) if (k.startsWith(prefix)) this.cache.delete(k);
    const keys = await this.list(prefix);
    for (let i = 0; i < keys.length; i += 500) await this.blob.del(keys.slice(i, i + 500));
  }
  async listSized(prefix) {
    const out = [];
    let cursor;
    do {
      const r = await this.blob.list({ prefix, cursor, limit: 1000 });
      out.push(...r.blobs.map((b) => ({ key: b.pathname, size: b.size })));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  }
  async readStream(key, start, end) {
    const r = await this.blob.get(key, { access: "private", headers: { Range: `bytes=${start}-${end}` } });
    if (!r?.stream) throw new Error(`blob not found: ${key}`);
    return Readable.fromWeb(r.stream);
  }
  async sendMedia(key, req, res, contentType) {
    const r = await this.blob.get(key, {
      access: "private",
      headers: req.headers.range ? { Range: req.headers.range } : undefined,
    });
    if (!r || !r.stream) return res.sendStatus(404);
    const range = r.headers.get("content-range");
    res.status(range ? 206 : 200);
    res.setHeader("Content-Type", contentType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=3600");
    const len = r.headers.get("content-length");
    if (len) res.setHeader("Content-Length", len);
    if (range) res.setHeader("Content-Range", range);
    await pipeline(Readable.fromWeb(r.stream), res);
  }
}

class S3Storage {
  async init() {
    const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } =
      await import("@aws-sdk/client-s3");
    const { Upload } = await import("@aws-sdk/lib-storage");
    const s = config.storage;
    if (!s.bucket) throw new Error("S3_BUCKET is required when STORAGE_DRIVER=s3");
    this.c = { PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, Upload };
    this.bucket = s.bucket;
    this.prefix = s.prefix;
    this.client = new S3Client({ region: s.region, endpoint: s.endpoint, forcePathStyle: s.forcePathStyle });
    return this;
  }
  k(key) {
    return this.prefix + key;
  }
  async putBuffer(key, body, contentType = "application/octet-stream") {
    await this.client.send(
      new this.c.PutObjectCommand({ Bucket: this.bucket, Key: this.k(key), Body: body, ContentType: contentType }),
    );
  }
  putJSON(key, obj) {
    return this.putBuffer(key, JSON.stringify(obj, null, 2), "application/json");
  }
  async getJSON(key) {
    try {
      const r = await this.client.send(new this.c.GetObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
      return JSON.parse(await r.Body.transformToString());
    } catch (e) {
      if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }
  async putFile(key, localPath, contentType) {
    const up = new this.c.Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: this.k(key), Body: fs.createReadStream(localPath), ContentType: contentType },
    });
    await up.done();
  }
  async download(key, dest) {
    const r = await this.client.send(new this.c.GetObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
    await pipeline(r.Body, fs.createWriteStream(dest));
    return dest;
  }
  async localPath() {
    return null;
  }
  async list(prefix) {
    const keys = [];
    let token;
    do {
      const r = await this.client.send(
        new this.c.ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.k(prefix), ContinuationToken: token }),
      );
      for (const o of r.Contents || []) keys.push(o.Key.slice(this.prefix.length));
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }
  async remove(prefix) {
    const keys = await this.list(prefix);
    for (let i = 0; i < keys.length; i += 1000) {
      await this.client.send(
        new this.c.DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((k) => ({ Key: this.k(k) })) },
        }),
      );
    }
  }
  async listSized(prefix) {
    const out = [];
    let token;
    do {
      const r = await this.client.send(
        new this.c.ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.k(prefix), ContinuationToken: token }),
      );
      for (const o of r.Contents || []) out.push({ key: o.Key.slice(this.prefix.length), size: o.Size });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
  async readStream(key, start, end) {
    const r = await this.client.send(new this.c.GetObjectCommand({ Bucket: this.bucket, Key: this.k(key), Range: `bytes=${start}-${end}` }));
    return r.Body;
  }
  async sendMedia(key, req, res, contentType) {
    try {
      const r = await this.client.send(
        new this.c.GetObjectCommand({ Bucket: this.bucket, Key: this.k(key), Range: req.headers.range }),
      );
      res.status(r.ContentRange ? 206 : 200);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Accept-Ranges", "bytes");
      if (r.ContentLength != null) res.setHeader("Content-Length", r.ContentLength);
      if (r.ContentRange) res.setHeader("Content-Range", r.ContentRange);
      await pipeline(r.Body, res);
    } catch (e) {
      if (e.name === "NoSuchKey") return res.sendStatus(404);
      throw e;
    }
  }
}

const drivers = {
  local: () => new LocalStorage(path.join(config.dataDir, "store")),
  "vercel-blob": () => new VercelBlobStorage().init(),
  s3: () => new S3Storage().init(),
};
if (!drivers[config.storage.driver]) throw new Error(`Unknown STORAGE_DRIVER "${config.storage.driver}"`);
export const storage = await drivers[config.storage.driver]();
