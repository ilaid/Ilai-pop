// Where each chain publishes its files, and how to read them.
// Two kinds of sites are supported:
//   - "shufersal": prices.shufersal.co.il (public pages with download links)
//   - "cerberus":  url.publishedprices.co.il, a shared portal used by many chains
//                  (log in with the chain's public user name, empty password)
import { httpFetch, fetchBuffer, decodeFile, parseXml, collectByKey, field, CookieJar } from "./http.js";

export const CHAINS = [
  { key: "shufersal", name: "שופרסל", type: "shufersal" },
  { key: "ramilevi", name: "רמי לוי", type: "cerberus", user: "RamiLevi" },
  { key: "osherad", name: "אושר עד", type: "cerberus", user: "osherad" },
  { key: "yohananof", name: "יוחננוף", type: "cerberus", user: "Yohananof" },
  { key: "tivtaam", name: "טיב טעם", type: "cerberus", user: "TivTaam" },
  { key: "keshet", name: "קשת טעמים", type: "cerberus", user: "Keshet" },
  { key: "doralon", name: "דור אלון / אלונית", type: "cerberus", user: "doralon" },
  { key: "freshmarket", name: "פרשמרקט", type: "cerberus", user: "freshmarket" },
  { key: "salachd", name: "סאלח דבאח", type: "cerberus", user: "SalachD" },
  { key: "stopmarket", name: "סטופ מרקט", type: "cerberus", user: "Stop_Market" },
  { key: "politzer", name: "פוליצר", type: "cerberus", user: "politzer" },
  { key: "cofix", name: "סופר קופיקס", type: "cerberus", user: "SuperCofixApp" },
  // laibcatalog.co.il (not reachable from outside Israel, so less tested)
  { key: "mahsanei", name: "מחסני השוק", type: "laib", chainId: "7290661400001" },
  { key: "victory", name: "ויקטורי", type: "laib", chainId: "7290696200003" },
  { key: "hcohen", name: "ח. כהן", type: "laib", chainId: "7290455000004" },
];

export function chainByKey(key) {
  return CHAINS.find((c) => c.key === key);
}

// ---------------------------------------------------------------------------
// Parsing (same XML schema for every chain, with small variations)
// ---------------------------------------------------------------------------

function parseStores(xmlText, chain) {
  const doc = parseXml(xmlText);
  return collectByKey(doc, "StoreID").map((s) => {
    const city = String(field(s, "City") ?? "").trim();
    return {
      chain: chain.key,
      chainName: chain.name,
      storeId: String(field(s, "StoreID")).trim(),
      name: String(field(s, "StoreName") ?? "").trim(),
      address: String(field(s, "Address") ?? "").trim(),
      cityCode: /^\d+$/.test(city) ? Number(city) : null,
      cityText: /^\d+$/.test(city) ? "" : city,
    };
  });
}

function num(v) {
  const n = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Slim item: [code, name, brand, price, quantity, unit, unitPrice, weighted(0/1)] */
export function parseItems(xmlText) {
  const doc = parseXml(xmlText);
  const out = [];
  for (const it of collectByKey(doc, "ItemCode")) {
    const price = num(field(it, "ItemPrice"));
    if (!price) continue;
    const unit = String(field(it, "UnitOfMeasure") ?? field(it, "UnitQty") ?? "").trim();
    const weighted = String(field(it, "bIsWeighted") ?? "") === "1" || /^1?\s*קילו/.test(unit) ? 1 : 0;
    out.push([
      String(field(it, "ItemCode")).trim(),
      String(field(it, "ItemName") ?? field(it, "ItemNm") ?? "").trim(),
      String(field(it, "ManufacturerName") ?? "").trim(),
      price,
      num(field(it, "Quantity")),
      unit,
      num(field(it, "UnitOfMeasurePrice")),
      weighted,
    ]);
  }
  return out;
}

/**
 * Promotions that apply to a normal shopper, keyed by item code:
 *   { code: [[minQty, kind, value, club, desc], ...] }
 *   kind "unit": value = price per unit (or per kg) when buying at least minQty
 *   kind "pct":  value = percent off the regular price
 *   club 0 = everyone, 1 = the chain's customer club only
 * Skipped: coupons, gifts, minimum-basket deals, credit-card / voucher deals,
 * and huge "whole store" promotions.
 */
export function parsePromos(xmlText, now = new Date()) {
  const doc = parseXml(xmlText);
  const iso = now.toISOString().slice(0, 19);
  const out = {};
  for (const p of collectByKey(doc, "PromotionID")) {
    const start = String(field(p, "PromotionStartDateTime") ?? field(p, "PromotionStartDate") ?? "");
    const end = String(field(p, "PromotionEndDateTime") ?? field(p, "PromotionEndDate") ?? "");
    if ((start && start.slice(0, 19) > iso) || (end && end.slice(0, 19) < iso)) continue;
    if (String(field(p, "AdditionalIsCoupon") ?? "") === "1") continue;
    const clubText = String(field(p, "ClubID") ?? field(p, "ClubId") ?? "0").trim();
    let club;
    if (/^0(\D|$)/.test(clubText) || clubText === "") club = 0;
    else if (/(^|[^\d])1\s*([-=]|$)/.test(clubText) && !/(^|[^\d])[23]\s*[-=]/.test(clubText)) club = 1;
    else continue; // credit card / vouchers / other
    const desc = String(field(p, "PromotionDescription") ?? "").trim();

    for (const g of collectByKey(p, "GroupID").length ? collectByKey(p, "GroupID") : [p]) {
      if ((num(field(g, "MinPurchaseAmount")) || num(field(g, "MinPurchaseAmnt")) || 0) > 0) continue;
      const items = collectByKey(g, "ItemCode");
      if (items.length > 150) continue;
      for (const it of items) {
        const rt = String(field(it, "RewardType") ?? field(p, "RewardType") ?? "");
        const minQty = num(field(it, "MinQty") ?? field(p, "MinQty")) || 1;
        const rate = num(field(it, "DiscountRate") ?? field(p, "DiscountRate"));
        const dp = num(field(it, "DiscountedPrice") ?? field(p, "DiscountedPrice"));
        let promo = null;
        if ((rt === "1" || rt === "10") && dp > 0) promo = [minQty, "unit", dp / minQty];
        else if (rt === "3" && dp > 0) promo = [minQty < 1 ? 1 : minQty, "unit", dp];
        else if (rt === "2" && rate > 0 && rate < 100) promo = [minQty, "pct", rate];
        if (!promo) continue;
        const code = String(field(it, "ItemCode")).trim();
        (out[code] = out[code] || []).push([...promo, club, desc]);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shufersal
// ---------------------------------------------------------------------------

const SHUF = "https://prices.shufersal.co.il/FileObject/UpdateCategory";

async function shufersalLinks(catID, storeId) {
  const res = await httpFetch(`${SHUF}?catID=${catID}&storeId=${storeId}`);
  const html = await res.text();
  return [...html.matchAll(/href="(https:\/\/[^"]+)"/g)]
    .map((m) => m[1].replace(/&amp;/g, "&"))
    .filter((u) => /\.gz\?|\.xml\?/i.test(u));
}

function fileStamp(url) {
  const m = url.match(/-(\d{8})-?(\d{4,6})?/g);
  return m ? m[m.length - 1].replace(/\D/g, "") : "";
}

const shufersal = {
  async stores(chain) {
    const links = await shufersalLinks(5, 0);
    if (!links.length) throw new Error("לא נמצא קובץ סניפים של שופרסל");
    return parseStores(decodeFile(await fetchBuffer(links[0])), chain);
  },
  async priceFull(chain, storeId) {
    const links = (await shufersalLinks(2, Number(storeId))).filter((u) => /PriceFull/i.test(u));
    if (!links.length) throw new Error(`אין קובץ מחירים לסניף ${storeId}`);
    links.sort((a, b) => fileStamp(b).localeCompare(fileStamp(a)));
    return parseItems(decodeFile(await fetchBuffer(links[0])));
  },
  async promoFull(chain, storeId) {
    const links = (await shufersalLinks(4, Number(storeId))).filter((u) => /PromoFull/i.test(u));
    if (!links.length) return {};
    links.sort((a, b) => fileStamp(b).localeCompare(fileStamp(a)));
    return parsePromos(decodeFile(await fetchBuffer(links[0])));
  },
};

// ---------------------------------------------------------------------------
// Cerberus portal (url.publishedprices.co.il)
// ---------------------------------------------------------------------------

const CERB = "https://url.publishedprices.co.il";
const sessions = new Map(); // user -> { jar, csrf, at }

function csrfFrom(html) {
  const m = html.match(/name="csrftoken"\s+content="([^"]+)"/);
  return m ? m[1] : "";
}

async function cerberusSession(user) {
  const cached = sessions.get(user);
  if (cached && Date.now() - cached.at < 20 * 60 * 1000) return cached;

  const jar = new CookieJar();
  let res = await httpFetch(`${CERB}/login`);
  jar.store(res);
  const token = csrfFrom(await res.text());

  res = await httpFetch(`${CERB}/login/user`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: jar.header() },
    body: new URLSearchParams({ username: user, password: "", csrftoken: token, Submit: "Sign in" }),
  });
  jar.store(res);

  res = await httpFetch(`${CERB}/file`, { headers: { Cookie: jar.header() } });
  jar.store(res);
  const csrf = csrfFrom(await res.text());
  if (!csrf) throw new Error(`ההתחברות לפורטל המחירים נכשלה (${user})`);

  const s = { jar, csrf, at: Date.now() };
  sessions.set(user, s);
  return s;
}

async function cerberusList(user, search) {
  const s = await cerberusSession(user);
  const res = await httpFetch(`${CERB}/file/json/dir`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: s.jar.header() },
    body: new URLSearchParams({
      sEcho: "1",
      iDisplayStart: "0",
      iDisplayLength: "100000",
      sSearch: search,
      cd: "/",
      csrftoken: s.csrf,
    }),
  });
  const json = await res.json();
  return (json.aaData || []).map((f) => f.fname).filter(Boolean);
}

async function cerberusDownload(user, fname) {
  const s = await cerberusSession(user);
  return fetchBuffer(`${CERB}/file/d/${encodeURIComponent(fname)}`, { headers: { Cookie: s.jar.header() } });
}

/** Parse "PriceFull<chain>-<sub>-<store>-<YYYYMMDD>-<HHMM..>" (or PromoFull) -> { store, stamp } */
function parsePriceName(fname) {
  const m = fname.match(/^(?:PriceFull|PromoFull)\d+-(\d+)-(\d+)-(\d{8})-?(\d{4,6})?/i);
  if (m) return { store: parseInt(m[2], 10), stamp: m[3] + (m[4] || "") };
  return null;
}

const cerberus = {
  async stores(chain) {
    const files = (await cerberusList(chain.user, "Stores")).sort();
    if (!files.length) throw new Error(`לא נמצא קובץ סניפים (${chain.name})`);
    return parseStores(decodeFile(await cerberusDownload(chain.user, files[files.length - 1])), chain);
  },
  async priceFull(chain, storeId) {
    const want = parseInt(storeId, 10);
    const files = (await cerberusList(chain.user, "PriceFull"))
      .map((f) => ({ f, p: parsePriceName(f) }))
      .filter((x) => x.p && x.p.store === want)
      .sort((a, b) => b.p.stamp.localeCompare(a.p.stamp));
    if (!files.length) throw new Error(`אין קובץ מחירים לסניף ${storeId} (${chain.name})`);
    return parseItems(decodeFile(await cerberusDownload(chain.user, files[0].f)));
  },
  async promoFull(chain, storeId) {
    const want = parseInt(storeId, 10);
    const files = (await cerberusList(chain.user, "PromoFull"))
      .map((f) => ({ f, p: parsePriceName(f) }))
      .filter((x) => x.p && x.p.store === want)
      .sort((a, b) => b.p.stamp.localeCompare(a.p.stamp));
    if (!files.length) return {};
    return parsePromos(decodeFile(await cerberusDownload(chain.user, files[0].f)));
  },
};

// ---------------------------------------------------------------------------
// laibcatalog.co.il (Victory, Mahsanei Hashuk, H. Cohen, ...)
// ---------------------------------------------------------------------------

const LAIB = "https://laibcatalog.co.il";
let laibCache = null; // { at, links }

/** All file links on the laibcatalog page(s), as absolute URLs. */
export async function laibLinks(chainId) {
  if (!laibCache || Date.now() - laibCache.at > 20 * 60 * 1000) laibCache = { at: Date.now(), pages: new Map() };
  const key = chainId || "";
  if (laibCache.pages.has(key)) return laibCache.pages.get(key);
  const urls = [`${LAIB}/NBCompetitionRegulations.aspx${chainId ? `?code=${chainId}` : ""}`, `${LAIB}/`];
  const links = new Set();
  for (const url of urls) {
    try {
      const html = await (await httpFetch(url, {}, { timeoutMs: 20000, retries: 1 })).text();
      for (const m of html.matchAll(/(?:href|value)=["']([^"']+\.(?:xml|gz|zip)[^"']*)["']/gi)) {
        const raw = m[1].replace(/&amp;/g, "&").replace(/\\/g, "/");
        links.add(new URL(raw, `${LAIB}/`).href);
      }
    } catch (err) {
      if (url === urls[urls.length - 1] && !links.size) throw err;
    }
    if (links.size) break;
  }
  const list = [...links];
  laibCache.pages.set(key, list);
  return list;
}

/** "PriceFull7290661400001-001-005-20261203-0900.xml.gz" -> { chainId, store, stamp } */
function parseFileName(url) {
  const name = decodeURIComponent(url.split("/").pop().split("?")[0]);
  const m = name.match(/^[A-Za-z]+?(\d{13})-(.+?)\.(?:xml|gz|zip)/i);
  if (!m) return null;
  const parts = m[2].split(/[-_]/);
  const di = parts.findIndex((x) => /^\d{8,14}$/.test(x));
  if (di < 1) return null;
  return { name, chainId: m[1], store: parseInt(parts[di - 1], 10), stamp: parts.slice(di).join("") };
}

function newest(links, chain, kind, storeId) {
  return links
    .filter((u) => new RegExp(`/${kind}`, "i").test(u) || new RegExp(`^${kind}`, "i").test(decodeURIComponent(u.split("/").pop())))
    .map((u) => ({ u, p: parseFileName(u) }))
    .filter((x) => x.p && x.p.chainId === chain.chainId && (storeId == null || x.p.store === parseInt(storeId, 10)))
    .sort((a, b) => b.p.stamp.localeCompare(a.p.stamp))[0]?.u;
}

const laib = {
  async stores(chain) {
    const links = await laibLinks(chain.chainId);
    const url = newest(links, chain, "Stores");
    if (!url) throw new Error(`לא נמצא קובץ סניפים (${chain.name})`);
    return parseStores(decodeFile(await fetchBuffer(url)), chain);
  },
  async priceFull(chain, storeId) {
    const url = newest(await laibLinks(chain.chainId), chain, "PriceFull", storeId);
    if (!url) throw new Error(`אין קובץ מחירים לסניף ${storeId} (${chain.name})`);
    return parseItems(decodeFile(await fetchBuffer(url)));
  },
  async promoFull(chain, storeId) {
    const url = newest(await laibLinks(chain.chainId), chain, "PromoFull", storeId);
    if (!url) return {};
    return parsePromos(decodeFile(await fetchBuffer(url)));
  },
};

const BY_TYPE = { shufersal, cerberus, laib };

export function fetchStores(chain) {
  return BY_TYPE[chain.type].stores(chain);
}

export function fetchPriceFull(chain, storeId) {
  return BY_TYPE[chain.type].priceFull(chain, storeId);
}

export function fetchPromoFull(chain, storeId) {
  return BY_TYPE[chain.type].promoFull(chain, storeId);
}
