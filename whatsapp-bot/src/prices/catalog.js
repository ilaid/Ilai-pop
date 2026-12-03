// Finds stores by city and loads their price lists, with a local cache in
// data/prices so each file is downloaded at most once a day.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { CHAINS, chainByKey, fetchStores, fetchPriceFull, fetchPromoFull } from "./sources.js";

const require = createRequire(import.meta.url);
// CBS locality codes -> names. Data from data.gov.il ("citiesandsettelments"),
// snapshot taken from the MIT-licensed @skills-il/supermarket-prices-mcp package.
const LOCALITIES = require("./localities.json"); // [[code, nameHe, nameEn], ...]

const CACHE_DIR = path.resolve("data", "prices");
fs.mkdirSync(CACHE_DIR, { recursive: true });

function today() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, "");
}

async function cached(name, maxAgeDays, produce) {
  const file = path.join(CACHE_DIR, name);
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < maxAgeDays * 86400e3) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // not cached yet
  }
  const data = await produce();
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

/** Delete cached price files older than a few days. */
export function pruneCache(days = 3) {
  const cutoff = Date.now() - days * 86400e3;
  for (const f of fs.readdirSync(CACHE_DIR)) {
    const full = path.join(CACHE_DIR, f);
    if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
  }
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

export function normalizeHe(s) {
  return String(s || "")
    .replace(/["'״׳`\-–־.,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export async function storesOfChain(chain) {
  return cached(`stores-${chain.key}.json`, 3, () => fetchStores(chain));
}

/**
 * Stores in (or near the name of) a city, across all chains.
 * Returns { stores, errors } so one chain being down does not break the rest.
 */
export async function findStoresInCity(cityQuery) {
  const q = normalizeHe(cityQuery);
  const codes = new Set(
    LOCALITIES.filter(([, he, en]) => {
      const h = normalizeHe(he);
      return h === q || h.startsWith(q + " ") || normalizeHe(en) === q;
    }).map(([code]) => code)
  );

  const results = await Promise.allSettled(CHAINS.map((c) => storesOfChain(c)));
  const stores = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      errors.push(`${CHAINS[i].name}: ${r.reason?.message || r.reason}`);
      return;
    }
    for (const s of r.value) {
      const inCity =
        (s.cityCode && codes.has(s.cityCode)) ||
        (s.cityText && normalizeHe(s.cityText).includes(q)) ||
        (!s.cityCode && !s.cityText && (normalizeHe(s.name).includes(q) || normalizeHe(s.address).includes(q))) ||
        (s.cityCode === 0 && (normalizeHe(s.name).includes(q) || normalizeHe(s.address).includes(q)));
      if (inCity) stores.push(s);
    }
  });
  return { stores, errors };
}

/** Wholesale / cash-and-carry branches: not for a regular family basket. */
export function isWholesale(store) {
  return /סיטונא|המפיץ|cash\s*&?\s*carry|מוסדי/i.test(`${store.name} ${store.address || ""}`);
}

export function cityName(code) {
  return LOCALITIES.find(([c]) => c === code)?.[1] || "";
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

/** Items of one store: [code, name, brand, price, quantity, unit, unitPrice, weighted] */
export async function storeItems(store) {
  const chain = chainByKey(store.chain);
  if (!chain) throw new Error(`רשת לא מוכרת: ${store.chain}`);
  return cached(`items-${store.chain}-${store.storeId}-${today()}.json`, 1, () =>
    fetchPriceFull(chain, store.storeId)
  );
}

/** Promotions of one store: { code: [[minQty, kind, value, club, desc], ...] }. Never throws. */
export async function storePromos(store) {
  const chain = chainByKey(store.chain);
  try {
    return await cached(`promos-${store.chain}-${store.storeId}-${today()}.json`, 1, () => fetchPromoFull(chain, store.storeId));
  } catch (err) {
    console.error(`לא הצלחתי להוריד מבצעים (${store.chainName} ${store.name}):`, err.message);
    return {};
  }
}

/** Load several stores; returns [{ store, items, promos }] and errors for the ones that failed. */
export async function loadStores(stores) {
  const out = [];
  const errors = [];
  // a few at a time, to be gentle with the chains' servers
  for (let i = 0; i < stores.length; i += 3) {
    const batch = stores.slice(i, i + 3);
    const res = await Promise.allSettled(
      batch.map(async (s) => ({ items: await storeItems(s), promos: await storePromos(s) }))
    );
    res.forEach((r, j) => {
      if (r.status === "fulfilled") out.push({ store: batch[j], ...r.value });
      else errors.push(`${batch[j].chainName} ${batch[j].name}: ${r.reason?.message || r.reason}`);
    });
  }
  return { loaded: out, errors };
}
