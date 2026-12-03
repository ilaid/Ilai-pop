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
const laibCache = new Map(); // "chain|branch|kind" -> { at, links }

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"') : null;
}

/** The fields of an ASP.NET form: hidden inputs, text inputs, selects (with their options). */
export function readAspForm(html) {
  const fields = new Map();
  const selects = [];
  const buttons = [];
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const name = attr(m[0], "name");
    if (!name) continue;
    const type = (attr(m[0], "type") || "text").toLowerCase();
    if (type === "submit" || type === "image" || type === "button") buttons.push({ name, type, value: attr(m[0], "value") || "" });
    else if (type === "checkbox" || type === "radio") {
      if (/\bchecked\b/i.test(m[0])) fields.set(name, attr(m[0], "value") || "on");
    } else fields.set(name, attr(m[0], "value") || "");
  }
  for (const m of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const name = attr(m[1], "name");
    if (!name) continue;
    const options = [...m[2].matchAll(/<option\b([^>]*)>([^<]*)/gi)].map((o) => ({
      value: attr(o[1], "value") ?? o[2].trim(),
      text: o[2].trim(),
      selected: /\bselected\b/i.test(o[1]),
    }));
    selects.push({ name, options });
    fields.set(name, (options.find((o) => o.selected) || options[0] || { value: "" }).value);
  }
  return { fields, selects, buttons };
}

function fileLinks(html) {
  const links = new Set();
  for (const m of html.matchAll(/["']([^"'<>]+?\.(?:xml|gz|zip)(?:\?[^"'<>]*)?)["']/gi)) {
    const raw = m[1].replace(/&amp;/g, "&").replace(/\\/g, "/");
    try {
      links.add(new URL(raw, `${LAIB}/`).href);
    } catch {
      // not a url
    }
  }
  return [...links];
}

const KIND_TEXT = { Stores: /סניפ|store/i, PriceFull: /מחיר.*מלא|pricefull|price\s*full/i, PromoFull: /מבצע.*מלא|promofull|promo\s*full/i };

/**
 * File links for a chain on laibcatalog.co.il. The site is an ASP.NET form:
 * choose the chain (and branch / file type when possible) and submit.
 * @param {string} chainId
 * @param {{ branch?: string, kind?: "Stores"|"PriceFull"|"PromoFull" }} opts
 */
export const laibDebug = []; // what happened on the last requests (printed by check.js)

export async function laibLinks(chainId, { branch, kind } = {}) {
  const cacheKey = `${chainId}|${branch || ""}|${kind || ""}`;
  const hit = laibCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 20 * 60 * 1000) return hit.links;

  const net = { timeoutMs: 30000, retries: 1 };

  // 1) the files folder itself, in case the server lists it
  if (chainId) {
    try {
      const dir = await httpFetch(`${LAIB}/CompetitionRegulationsFiles/latest/${chainId}/`, {}, net);
      const text = await dir.text();
      const links = dir.ok ? fileLinks(text).filter((u) => u.includes(chainId)) : [];
      laibDebug.push(`dir ${chainId}: HTTP ${dir.status}, ${links.length} files`);
      if (links.length) {
        laibCache.set(cacheKey, { at: Date.now(), links });
        return links;
      }
    } catch (err) {
      laibDebug.push(`dir ${chainId}: ${err.message}`);
    }
  }

  // 2) the search form
  const jar = new CookieJar();
  const first = await httpFetch(`${LAIB}/`, {}, net);
  jar.store(first);
  const html = await first.text();
  if (!chainId) return fileLinks(html);

  const form = readAspForm(html);
  const body = new Map(form.fields);
  for (const sel of form.selects) {
    const n = sel.name.toLowerCase();
    if (/\$chain$/.test(n)) body.set(sel.name, chainId);
    else if (/subchain$/.test(n)) body.set(sel.name, "-1");
    else if (/branch$/.test(n)) {
      const want = branch && sel.options.find((o) => o.value.startsWith(chainId) && parseInt(o.value.slice(-3), 10) === parseInt(branch, 10));
      body.set(sel.name, want ? want.value : "-1");
    } else if (/filetype$/.test(n) && kind) {
      const want = { Stores: "storesfull", PriceFull: "pricefull", PromoFull: "promofull" }[kind];
      const opt = sel.options.find((o) => o.value.toLowerCase() === want) || sel.options.find((o) => KIND_TEXT[kind].test(o.text));
      if (opt) body.set(sel.name, opt.value);
    } else if (kind && sel.options.some((o) => KIND_TEXT[kind].test(o.text) || KIND_TEXT[kind].test(o.value))) {
      body.set(sel.name, sel.options.find((o) => KIND_TEXT[kind].test(o.text) || KIND_TEXT[kind].test(o.value)).value);
    }
  }
  // the search button of the main form (not the product search in the header)
  const btn =
    form.buttons.find((b) => /MainContent/i.test(b.name) && /search|btn|חפש/i.test(b.name + b.value)) ||
    form.buttons.find((b) => /MainContent/i.test(b.name));
  if (btn) {
    if (btn.type === "image") {
      body.set(`${btn.name}.x`, "10");
      body.set(`${btn.name}.y`, "10");
    } else body.set(btn.name, btn.value);
  }
  body.set("__EVENTTARGET", btn ? "" : [...body.keys()].find((k) => /\$chain$/i.test(k)) || "");
  body.set("__EVENTARGUMENT", "");

  const res = await httpFetch(
    `${LAIB}/`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: jar.header(), Referer: `${LAIB}/` },
      body: new URLSearchParams([...body]),
    },
    net
  );
  const page = await res.text();
  const links = fileLinks(page);
  const title = (page.match(/<title>([^<]*)/i) || [])[1]?.trim() || "";
  const err = (page.match(/(?:error|שגיאה|exception)[^<]{0,120}/i) || [])[0] || "";
  laibDebug.push(
    `form ${chainId} ${kind || ""}: HTTP ${res.status}, ${page.length} bytes, ${links.length} files, title="${title}"` +
      `${err ? `, "${err}"` : ""}, sent: ${[...body.keys()].filter((k) => !k.startsWith("__")).map((k) => `${k.split("$").pop()}=${String(body.get(k)).slice(0, 20)}`).join(" ")}`
  );
  if (!links.length) {
    // show where the chain's files appear in the page, to learn the format
    const clean = page.replace(/<option[^>]*>[^<]*/gi, "").replace(/<input[^>]*__VIEWSTATE[^>]*>/gi, "");
    const hits = [...clean.matchAll(new RegExp(`(Full|Price|Promo|Stores)[^<>"']{0,5}${chainId}`, "gi"))].slice(0, 2);
    for (const h of hits) laibDebug.push("   ...." + clean.slice(Math.max(0, h.index - 250), h.index + 150).replace(/\s+/g, " "));
    if (!hits.length) laibDebug.push("   (no file names of this chain in the page)");
  }
  if (!links.length && chainId) {
    // 3) the site may need JavaScript: use a real (headless) browser
    try {
      const viaBrowser = await laibLinksBrowser(chainId, { branch, kind });
      laibCache.set(cacheKey, { at: Date.now(), links: viaBrowser });
      return viaBrowser;
    } catch (err) {
      laibDebug.push(`browser ${chainId}: ${err.message}`);
    }
  }
  laibCache.set(cacheKey, { at: Date.now(), links });
  return links;
}

const LAIB_FILE = /(?:PriceFull|PromoFull|StoresFull|Stores|Price|Promo)\d{13}-[\w-]+?\.(?:xml\.gz|gz|xml|zip)/gi;
const KIND_VALUE = { Stores: "storesfull", PriceFull: "pricefull", PromoFull: "promofull" };

async function laibLinksBrowser(chainId, { branch, kind } = {}) {
  const { default: puppeteer } = await import("puppeteer");
  const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const fs = await import("node:fs");
  const executablePath = process.env.CHROME_PATH || (fs.existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const browser = await puppeteer.launch({ headless: true, executablePath, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.goto(`${LAIB}/`, { waitUntil: "networkidle2", timeout: 60000 });

    const choose = async (suffix, pickValue) => {
      const sel = `select[name$="${suffix}"]`;
      if (!(await page.$(sel))) return false;
      const values = await page.$$eval(`${sel} option`, (os) => os.map((o) => o.value));
      const value = values.find(pickValue);
      if (!value) return false;
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle2", timeout: 15000 }).catch(() => {}),
        page.select(sel, value),
      ]);
      return true;
    };
    await choose("$chain", (v) => v === chainId);
    if (branch) await choose("$branch", (v) => v.startsWith(chainId) && parseInt(v.slice(-3), 10) === parseInt(branch, 10));
    if (kind) await choose("$fileType", (v) => v.toLowerCase() === KIND_VALUE[kind]);
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle2", timeout: 30000 }).catch(() => {}),
      page.click('input[name$="$btnSearch"]'),
    ]);
    await new Promise((r) => setTimeout(r, 2000));

    const { attrs, text } = await page.evaluate(() => {
      const attrs = [];
      document.querySelectorAll("a, [onclick], [href]").forEach((el) => {
        attrs.push(el.getAttribute("href") || "", el.getAttribute("onclick") || "");
      });
      return { attrs, text: document.body.innerText };
    });
    const links = new Set();
    for (const a of attrs) {
      if (/\.(xml|gz|zip)/i.test(a) && !/^javascript:/i.test(a)) {
        try {
          links.add(new URL(a.replace(/\\/g, "/"), `${LAIB}/`).href);
        } catch {
          // not a url
        }
      }
    }
    // file names shown as text (downloaded through a button): build the usual path
    for (const m of [...attrs.join(" ").matchAll(LAIB_FILE), ...text.matchAll(LAIB_FILE)]) {
      if (m[0].includes(chainId)) links.add(`${LAIB}/CompetitionRegulationsFiles/latest/${chainId}/${m[0]}`);
    }
    const list = [...links].filter((u) => u.includes(chainId));
    laibDebug.push(`browser ${chainId} ${kind || ""}: ${list.length} files${list.length ? "" : `; page text: ${text.replace(/\s+/g, " ").slice(0, 300)}`}`);
    return list;
  } finally {
    await browser.close();
  }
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
    const url = newest(await laibLinks(chain.chainId, { kind: "Stores" }), chain, "Stores");
    if (!url) throw new Error(`לא נמצא קובץ סניפים (${chain.name})`);
    return parseStores(decodeFile(await fetchBuffer(url)), chain);
  },
  async priceFull(chain, storeId) {
    const url = newest(await laibLinks(chain.chainId, { branch: storeId, kind: "PriceFull" }), chain, "PriceFull", storeId);
    if (!url) throw new Error(`אין קובץ מחירים לסניף ${storeId} (${chain.name})`);
    return parseItems(decodeFile(await fetchBuffer(url)));
  },
  async promoFull(chain, storeId) {
    const url = newest(await laibLinks(chain.chainId, { branch: storeId, kind: "PromoFull" }), chain, "PromoFull", storeId);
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
