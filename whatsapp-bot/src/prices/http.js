// Small HTTP + file-format helpers for the chains' price-transparency files.
import zlib from "node:zlib";
import { XMLParser } from "fast-xml-parser";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0 Safari/537.36";

/** fetch with a timeout and a couple of retries. */
export async function httpFetch(url, opts = {}, { timeoutMs = 60000, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { "User-Agent": UA, ...(opts.headers || {}) },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status >= 500 && attempt < retries) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function fetchBuffer(url, opts, fetchOpts) {
  const res = await httpFetch(url, opts, fetchOpts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.split("?")[0]}`);
  return Buffer.from(await res.arrayBuffer());
}

/** gunzip if needed, then decode UTF-8 / UTF-16 (with or without BOM) to a string. */
export function decodeFile(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) buf = unzipFirst(buf);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return swap16(buf.subarray(2)).toString("utf16le");
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  if (buf[1] === 0x00 && buf[0] !== 0x00) return buf.toString("utf16le");
  return buf.toString("utf8");
}

/** The first file inside a .zip (enough for the chains' one-file archives). */
function unzipFirst(buf) {
  const method = buf.readUInt16LE(8);
  const size = buf.readUInt32LE(18);
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  const data = size ? buf.subarray(start, start + size) : buf.subarray(start);
  return method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
}

function swap16(b) {
  const out = Buffer.from(b);
  for (let i = 0; i + 1 < out.length; i += 2) [out[i], out[i + 1]] = [out[i + 1], out[i]];
  return out;
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false, // keep barcodes like "0071" as strings
  trimValues: true,
});

export function parseXml(text) {
  return parser.parse(text);
}

/**
 * Walk a parsed XML tree and return every object that has the given key
 * (case-insensitive), e.g. all <Store> objects (they have StoreID) or all
 * <Item> objects (they have ItemCode). Chains nest these differently.
 */
export function collectByKey(node, key) {
  const want = key.toLowerCase();
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    if (Object.keys(n).some((k) => k.toLowerCase() === want)) {
      out.push(n);
      return;
    }
    Object.values(n).forEach(walk);
  };
  walk(node);
  return out;
}

/** Read a field case-insensitively. */
export function field(obj, name) {
  const want = name.toLowerCase();
  for (const k of Object.keys(obj)) if (k.toLowerCase() === want) return obj[k];
  return undefined;
}

/** Minimal cookie jar for sites that need a login session. */
export class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  store(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}
