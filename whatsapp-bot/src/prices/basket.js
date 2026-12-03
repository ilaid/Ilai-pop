// The "price bot": turns a shopping list into real products and finds the
// cheapest store for the whole basket.
//
//   1. readList()      Claude splits the list into items (quantity, weight, brand,
//                      fat %, ...) and writes a question for items that are too vague.
//   2. compareBasket() searches every store's price list for candidates, asks Claude
//                      which products fit each item, and totals the basket per store.
import { z } from "zod";
import { askStructured } from "../ai.js";
import { loadStores, normalizeHe } from "./catalog.js";

// ---------------------------------------------------------------------------
// 1. Reading the list
// ---------------------------------------------------------------------------

const ItemsSchema = z.object({
  items: z.array(
    z.object({
      key: z.string().describe("שם כללי קצר של המוצר, בלי כמות ובלי מותג. למשל: חלב, עגבניות, קוטג'"),
      display: z.string().describe("איך הפריט נכתב ברשימה, כולל כמות"),
      search: z
        .array(z.string())
        .describe("2-4 מילות חיפוש קצרות כפי שהן מופיעות בשמות מוצרים בסופר. למשל: ['קוטג', 'גבינת קוטג']"),
      quantity: z.number().nullable().describe("כמות מספרית אם נכתבה, אחרת null"),
      unit: z.enum(["יחידה", "קג", "גרם", "ליטר"]).nullable().describe("יחידת הכמות אם נכתבה"),
      byWeight: z.boolean().describe("true לירקות, פירות, בשר ודגים שנמכרים לפי משקל"),
      spec: z.string().describe("דרישות מדויקות שידועות (מותג, אחוז שומן, גודל אריזה). ריק אם אין"),
      question: z
        .string()
        .nullable()
        .describe("שאלה קצרה למשתמש אם חסר פרט חשוב (מותג/אחוז שומן/גודל) ואין העדפה שמורה. אחרת null"),
    })
  ),
});

const READ_SYSTEM = `אתה עוזר קניות בסופרמרקט בישראל. תקבל רשימת קניות ותפרק אותה לפריטים.
כללים:
- כל מוצר הוא פריט נפרד. אל תמציא פריטים שלא ברשימה. התעלם מכותרות קטגוריה.
- ירקות, פירות, בשר ודגים טריים: byWeight=true. אם נכתב משקל (למשל "2 קילו עגבניות") שים quantity ו-unit. אם לא נכתב משקל, quantity=null ואל תשאל עליו.
- מוצרים שבהם יש הבדל משמעותי בין גרסאות (מוצרי חלב: חלב, קוטג', גבינות, יוגורט, שמנת; לחם; קפה; ביצים בגודל שונה; מוצרי ניקיון וכו'):
  אם ברשימה לא כתוב מותג/אחוז שומן/סוג, ואין לזה העדפה שמורה, כתוב question קצרה וספציפית. למשל: "חלב - איזה אחוז שומן ואיזו חברה? (למשל: תנובה 3%, או 'לא משנה')".
- אם יש העדפה שמורה למוצר, העתק אותה ל-spec ואל תשאל.
- אם ההעדפה הכללית היא "הכי זול", שאל רק כשבאמת אי אפשר לדעת מה רוצים (למשל אחוז שומן), לא על מותג.
- מילות החיפוש: בעברית, קצרות, בכתיב שמופיע על מדפים (קוטג ולא קוטג׳, עגבניה וגם עגבניות).`;

/**
 * @param {string} listText  the shopping list (free text)
 * @param {object} profile   { prefs: {key: text}, general: "cheapest"|"brands" }
 */
export async function readList(listText, profile, config) {
  const prefs = Object.entries(profile.prefs || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const general = profile.general === "brands" ? "מעדיף מותגים מוכרים" : "הכי זול";
  const { items } = await askStructured({
    system: READ_SYSTEM,
    user:
      `העדפה כללית: ${general}\n` +
      `העדפות שמורות למוצרים:\n${prefs || "(אין)"}\n\n` +
      `<list>\n${listText}\n</list>`,
    schema: ItemsSchema,
    config,
  });
  return items;
}

const AnswersSchema = z.object({
  answers: z.array(
    z.object({
      key: z.string().describe("ה-key של הפריט שעליו התשובה"),
      preference: z.string().describe("ההעדפה במילים קצרות, למשל: תנובה 3% 1 ליטר. אם לא משנה: הכי זול"),
    })
  ),
});

/** Turn the user's free-text answers into per-item preferences. */
export async function readAnswers(questions, answerText, config) {
  const { answers } = await askStructured({
    system:
      "המשתמש ענה על שאלות לגבי רשימת קניות. התאם כל תשובה לפריט שלה (לפי המספר או לפי התוכן) והחזר העדפה קצרה. אל תמציא תשובות לשאלות שלא נענו.",
    user:
      "השאלות:\n" +
      questions.map((q, i) => `${i + 1}. [${q.key}] ${q.question}`).join("\n") +
      `\n\nהתשובה של המשתמש:\n${answerText}`,
    schema: AnswersSchema,
    config,
  });
  return answers;
}

// ---------------------------------------------------------------------------
// 2. Searching and pricing
// ---------------------------------------------------------------------------

// slim item fields (see sources.parseItems)
const CODE = 0, NAME = 1, BRAND = 2, PRICE = 3, QTY = 4, UNIT = 5, WEIGHTED = 7;

/** Merge all stores' items into one pool keyed by barcode. */
function buildPool(loaded) {
  const pool = new Map();
  loaded.forEach(({ items }, storeIdx) => {
    for (const it of items) {
      let p = pool.get(it[CODE]);
      if (!p) {
        p = {
          code: it[CODE],
          name: it[NAME],
          brand: it[BRAND],
          qty: it[QTY],
          unit: it[UNIT],
          weighted: it[WEIGHTED],
          norm: normalizeHe(it[NAME]),
          prices: new Map(),
        };
        pool.set(it[CODE], p);
      }
      if (it[NAME].length > p.name.length) {
        p.name = it[NAME];
        p.norm = normalizeHe(it[NAME]);
      }
      p.prices.set(storeIdx, it[PRICE]);
    }
  });
  return pool;
}

/** Products whose name matches the item's search words, best first. */
function candidatesFor(item, pool, limit = item.byWeight ? 40 : 30) {
  const terms = [...new Set([...(item.search || []), item.key])].map(normalizeHe).filter(Boolean);
  const scored = [];
  for (const p of pool.values()) {
    let best = 0;
    for (const t of terms) {
      const words = t.split(" ").filter((w) => w.length > 1);
      if (!words.length) continue;
      const hit = words.filter((w) => p.norm.includes(w)).length;
      if (hit < words.length) continue; // every word of the term must appear
      let score = 1;
      if (p.norm.startsWith(words[0])) score += 1; // "חלב ..." rather than "... חלב"
      if (item.byWeight && p.weighted) score += 1;
      // a short name ("עגבניה", "מלפפון") is the plain product, not a processed one
      if (p.norm.split(" ").length <= words.length + 1) score += 1.5;
      best = Math.max(best, score);
    }
    if (best > 0) scored.push({ p, score: best + Math.min(p.prices.size, 10) / 10 });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.p);
}

const PicksSchema = z.object({
  picks: z.array(
    z.object({
      key: z.string(),
      acceptable: z
        .array(z.string())
        .describe("ברקודים (code) של מוצרים שמתאימים לפריט, הכי מתאים קודם. ריק אם אין מתאים"),
    })
  ),
});

const PICK_SYSTEM = `אתה מתאים פריטים מרשימת קניות למוצרים אמיתיים בסופר.
לכל פריט תקבל מועמדים (code | שם | גודל | טווח מחירים | בכמה סניפים). בחר את כל המועמדים שמתאימים לפריט ולדרישות שלו (spec).
- אם יש spec (מותג, אחוז שומן, גודל): רק מוצרים שעומדים בו.
- אם spec הוא "הכי זול" או ריק: כל מוצר סביר מאותו סוג, בגודל אריזה רגיל.
- אל תערבב גדלים שונים מאוד (חלב 1 ליטר מול 3 ליטר) אלא אם הכמות ברשימה מתאימה.
- פריט לפי משקל (byWeight): רק המוצר עצמו שנמכר לפי קילו (עגבניה, לא עגבניות מרוסקות או שרי, אלא אם נכתב שרי).
- אל תבחר מוצרים מסוג אחר רק כי יש בשם מילה דומה.`;

function fmtCandidate(p) {
  const prices = [...p.prices.values()];
  const min = Math.min(...prices), max = Math.max(...prices);
  const size = p.weighted ? "לק\"ג" : `${p.qty ?? ""} ${p.unit}`.trim();
  return `${p.code} | ${p.name}${p.brand ? ` (${p.brand})` : ""} | ${size} | ${min === max ? min : `${min}-${max}`}₪ | ${p.prices.size} סניפים`;
}

async function pickProducts(items, pool, config) {
  const blocks = [];
  const cands = new Map();
  for (const item of items) {
    const list = candidatesFor(item, pool);
    cands.set(item.key, list);
    blocks.push(
      `### ${item.key} — "${item.display}"` +
        (item.spec ? ` | spec: ${item.spec}` : "") +
        (item.byWeight ? " | byWeight" : "") +
        "\n" +
        (list.length ? list.map(fmtCandidate).join("\n") : "(אין מועמדים)")
    );
  }
  const picks = new Map();
  // a few items per request keeps each request small
  for (let i = 0; i < blocks.length; i += 12) {
    const { picks: part } = await askStructured({
      system: PICK_SYSTEM,
      user: blocks.slice(i, i + 12).join("\n\n"),
      schema: PicksSchema,
      config,
    });
    for (const p of part) {
      const valid = new Set((cands.get(p.key) || []).map((c) => c.code));
      picks.set(p.key, p.acceptable.filter((c) => valid.has(c)));
    }
  }
  return picks;
}

function kgOf(item) {
  if (item.quantity == null) return null;
  if (item.unit === "גרם") return item.quantity / 1000;
  if (item.unit === "קג") return item.quantity;
  return null;
}

/**
 * Price of buying `n` (units, or kg for weighted products) of one product in
 * one store, with the best promotion that applies.
 * promos: [[minQty, kind, value, club, desc], ...]; club promos count only if inClub.
 */
function priceWithPromos(regular, n, promos, inClub) {
  let best = { total: regular * n, promo: null };
  let tip = null;
  for (const [minQty, kind, value, club, desc] of promos || []) {
    if (club === 1 && !inClub) continue;
    const unit = kind === "unit" ? value : regular * (1 - value / 100);
    if (!(unit < regular) || unit < regular * 0.1) continue; // no saving, or a data error
    if (n + 1e-9 < minQty) {
      // e.g. "2 for 12" when only 1 is on the list
      if (!tip || unit < tip.unit) tip = { unit, desc, minQty };
      continue;
    }
    const sets = kind === "unit" && minQty > 1 ? Math.floor(n / minQty) * minQty : n;
    const total = sets * unit + (n - sets) * regular;
    if (total < best.total - 1e-9) best = { total, promo: desc };
  }
  return { ...best, tip: best.promo ? null : tip };
}

/** The cheapest acceptable product of an item in one store. */
function lineFor(item, codes, pool, storeIdx, promos, inClub) {
  let best = null;
  for (const code of codes) {
    const p = pool.get(code);
    const regular = p?.prices.get(storeIdx);
    if (regular == null) continue;
    let n, perKg = false;
    if (p.weighted) {
      const kg = kgOf(item);
      n = kg ?? 1;
      perKg = kg == null;
    } else {
      n = item.unit === "יחידה" || item.unit == null ? item.quantity || 1 : 1;
    }
    const { total, promo, tip } = priceWithPromos(regular, n, promos?.[code], inClub);
    if (!best || total < best.total) best = { product: p, price: total / n, regular, n, total, perKg, promo, tip };
  }
  return best;
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

function rankStores(loaded, items, picks, pool, inClub) {
  const ranking = loaded.map(({ store, promos }, storeIdx) => {
    const club = inClub(store);
    const lines = items.map((item) => ({
      item,
      line: lineFor(item, picks.get(item.key) || [], pool, storeIdx, promos, club),
    }));
    return { store, club, lines, total: lines.reduce((s, l) => s + (l.line?.total || 0), 0) };
  });
  // Fair comparison: a missing item counts at its median price elsewhere.
  for (const r of ranking) {
    r.missing = r.lines.filter((l) => !l.line && (picks.get(l.item.key) || []).length);
    r.estimate =
      r.total +
      r.missing.reduce((s, m) => {
        const others = ranking.map((o) => o.lines.find((l) => l.item.key === m.item.key)?.line?.total).filter(Boolean);
        return s + median(others);
      }, 0);
  }
  return ranking.sort((a, b) => a.estimate - b.estimate);
}

/**
 * Compare the basket across stores.
 * @param {string[]} clubs  chain keys whose customer club the user is a member of
 * @returns {Promise<{ ranking, joinTips, items, picks, errors, storeCount }>}
 */
export async function compareBasket(items, stores, config, clubs = []) {
  const { loaded, errors } = await loadStores(stores);
  if (!loaded.length) throw new Error("לא הצלחתי להוריד מחירים מאף סניף.\n" + errors.join("\n"));

  const pool = buildPool(loaded);
  const picks = await pickProducts(items, pool, config);

  const member = new Set(clubs);
  const ranking = rankStores(loaded, items, picks, pool, (s) => member.has(s.chain));

  // Would joining another chain's club make it cheaper than the winner?
  const withAllClubs = rankStores(loaded, items, picks, pool, () => true);
  const joinTips = withAllClubs
    .filter((r) => !member.has(r.store.chain) && r.estimate < ranking[0].estimate - Math.max(5, ranking[0].estimate * 0.03))
    .slice(0, 2)
    .map((r) => ({ store: r.store, estimate: r.estimate, saving: ranking[0].estimate - r.estimate }));

  return { ranking, joinTips, items, picks, errors, storeCount: loaded.length };
}

// ---------------------------------------------------------------------------
// 3. The WhatsApp message
// ---------------------------------------------------------------------------

const shekel = (n) => `${n.toFixed(2)} ₪`;

export function formatComparison({ ranking, joinTips = [], items, picks, errors, storeCount }, P = "!") {
  const medals = ["🥇", "🥈", "🥉"];
  const out = [];
  out.push(`🛒 *השוואת סל* — ${items.length} מוצרים, ${storeCount} סניפים\n`);

  ranking.slice(0, 3).forEach((r, i) => {
    const miss = r.missing.length ? ` (חסרים ${r.missing.length}, עם כולם בערך ${shekel(r.estimate)})` : "";
    const club = r.club ? " 💳" : "";
    out.push(`${medals[i]} ${r.store.chainName} ${r.store.name}${club} — *${shekel(r.total)}*${miss}`);
  });
  if (ranking.length > 3) {
    const last = ranking[ranking.length - 1];
    out.push(`הכי יקר: ${last.store.chainName} ${last.store.name} — ${shekel(last.total)}`);
  }

  const best = ranking[0];
  out.push(`\n*הסל ב${best.store.chainName} ${best.store.name}:*`);
  let saved = 0;
  const tips = [];
  for (const { item, line } of best.lines) {
    if (!line) continue;
    const qty =
      line.product.weighted && !line.perKg
        ? ` × ${kgOf(item)} ק"ג`
        : !line.product.weighted && line.n > 1
          ? ` × ${line.n}`
          : "";
    const price = line.perKg ? `${shekel(line.price)} לק"ג (לא צוין משקל)` : shekel(line.total);
    const promo = line.promo ? ` 🏷️ ${line.promo}` : "";
    out.push(`• ${line.product.name}${qty} — ${price}${promo}`);
    if (line.promo) saved += line.regular * line.n - line.total;
    if (line.tip) tips.push(`${line.product.name}: ${line.tip.desc}`);
  }
  if (saved > 0.5) out.push(`(חסכת ${shekel(saved)} במבצעים)`);
  if (tips.length) out.push(`\n💡 מבצעים אם קונים יותר:\n` + tips.map((t) => `• ${t}`).join("\n"));

  const notFound = items.filter((i) => !(picks.get(i.key) || []).length).map((i) => i.display);
  if (best.missing.length) out.push(`\n⚠️ אין בסניף הזה: ${best.missing.map((m) => m.item.display).join(", ")}`);
  if (notFound.length) out.push(`⚠️ לא מצאתי בכלל: ${notFound.join(", ")}`);

  for (const t of joinTips) {
    out.push(
      `\n💳 אם תצטרף למועדון של ${t.store.chainName}, הסל ב${t.store.name} ייצא בערך ${shekel(t.estimate)} ` +
        `(זול ב-${shekel(t.saving)}). אם אתה כבר חבר, כתוב: ${P}מועדון ${t.store.chainName}`
    );
  }

  if (errors.length) out.push(`\n(לא הצלחתי לבדוק: ${errors.map((e) => e.split(":")[0]).join(", ")})`);
  if (best.lines.some((l) => l.line?.perKg)) out.push(`\n(ירקות ופירות בלי משקל נספרו בסכום לפי 1 ק"ג)`);
  out.push(
    `\nℹ️ כולל מבצעים שהרשתות מפרסמות${ranking.some((r) => r.club) ? " ומבצעי מועדון (💳)" : ""}. ` +
      `לא כולל קופונים, מבצעים מעל סכום קנייה, הנחות אשראי ומבצעים באפליקציה.`
  );
  return out.join("\n");
}

// for offline tests
export const _internals = { buildPool, candidatesFor, lineFor, fmtCandidate, priceWithPromos };
