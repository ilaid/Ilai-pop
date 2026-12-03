// The "price bot": turns a shopping list into real products and finds the
// cheapest store for the whole basket.
//
//   1. readList()       Claude splits the list into items (quantity, weight, brand,
//                       fat %, ...) and writes a question for items that are too vague.
//   2. prepareBasket()  loads every store's prices and asks Claude which real
//                       products fit each item. Items found nowhere are reported,
//                       so the user can be asked for a replacement.
//   3. readAnswers()    turns the user's answers (brand, weight, replacement) into
//                       changes to the items; repick() re-matches the changed ones.
//   4. finishBasket()   totals the basket per store, with promotions and clubs.
import { z } from "zod";
import { askStructured } from "../ai.js";
import { loadStores, normalizeHe } from "./catalog.js";

// ---------------------------------------------------------------------------
// 1. Reading the list
// ---------------------------------------------------------------------------

const UNITS = ["יחידה", "קג", "גרם", "ליטר"];

const ItemsSchema = z.object({
  items: z.array(
    z.object({
      key: z.string().describe("שם כללי קצר של המוצר, בלי כמות ובלי מותג. למשל: חלב, עגבניות, קוטג'"),
      display: z.string().describe("איך הפריט נכתב ברשימה, כולל כמות"),
      search: z
        .array(z.string())
        .describe("2-4 מילות חיפוש קצרות כפי שהן מופיעות בשמות מוצרים בסופר, ביחיד וברבים. למשל: ['חציל', 'חצילים']"),
      quantity: z.number().nullable().describe("כמות מספרית אם נכתבה (או כמות שמורה), אחרת null"),
      unit: z.enum(UNITS).nullable().describe("יחידת הכמות"),
      byWeight: z.boolean().describe("true לירקות, פירות, בשר ודגים שנמכרים לפי משקל"),
      spec: z.string().describe("דרישות מדויקות שידועות (מותג, אחוז שומן, גודל אריזה). ריק אם אין"),
      question: z
        .string()
        .nullable()
        .describe("שאלה קצרה למשתמש אם חסר פרט חשוב (מותג/אחוז שומן/סוג) ואין העדפה שמורה. אחרת null"),
    })
  ),
});

const READ_SYSTEM = `אתה עוזר קניות בסופרמרקט בישראל. תקבל רשימת קניות ותפרק אותה לפריטים.
כללים:
- כל מוצר הוא פריט נפרד. אל תמציא פריטים שלא ברשימה. התעלם מכותרות קטגוריה ומהערות שאינן מוצרים.
- "ירקות ופירות במשקל": byWeight=true. אם נכתב משקל או כמות (למשל "2 קילו עגבניות", "6 בננות") שים quantity ו-unit.
  אם לא נכתבה כמות אבל יש כמות שמורה למוצר, השתמש בה. אחרת quantity=null (תהיה שאלה נפרדת על המשקל, אל תכתוב question על משקל).
- מוצרים ארוזים בלי כמות: quantity=null (נחשב כ-1).
- מוצרים שבהם יש הבדל משמעותי בין גרסאות (מוצרי חלב: חלב, קוטג', גבינות, יוגורט, שמנת; לחם; קפה; ביצים; בשר; מוצרי ניקיון וכו'):
  אם ברשימה לא כתוב מותג/אחוז שומן/סוג, ואין לזה העדפה שמורה, כתוב question קצרה וספציפית. למשל: "חלב - איזה אחוז שומן ואיזו חברה? (למשל: תנובה 3%, או 'לא משנה')".
- אם יש העדפה שמורה למוצר, העתק אותה ל-spec ואל תשאל.
- אם ההעדפה הכללית היא "הכי זול", שאל רק כשבאמת אי אפשר לדעת מה רוצים (למשל אחוז שומן), לא על מותג.
- מילות החיפוש: בעברית, קצרות, בכתיב שמופיע על מדפים (קוטג ולא קוטג׳), גם ביחיד וגם ברבים.`;

function listOf(obj, fmt) {
  return Object.entries(obj || {}).map(([k, v]) => `${k}: ${fmt(v)}`).join("\n") || "(אין)";
}

/**
 * @param {string} listText  the shopping list (free text)
 * @param {object} profile   { prefs: {key: text}, qty: {key: {quantity, unit}}, general }
 * @returns items with an `id` (their index)
 */
export async function readList(listText, profile, config) {
  const general = profile.general === "brands" ? "מעדיף מותגים מוכרים" : "הכי זול";
  const { items } = await askStructured({
    system: READ_SYSTEM,
    user:
      `העדפה כללית: ${general}\n` +
      `העדפות שמורות למוצרים:\n${listOf(profile.prefs, (v) => v)}\n\n` +
      `כמויות שמורות (כשלא נכתבה כמות):\n${listOf(profile.qty, (v) => `${v.quantity} ${v.unit}`)}\n\n` +
      `<list>\n${listText}\n</list>`,
    schema: ItemsSchema,
    config,
  });
  return items.map((it, id) => ({ ...it, id }));
}

const UpdatesSchema = z.object({
  updates: z.array(
    z.object({
      id: z.number().describe("מספר הפריט [id]"),
      spec: z.string().nullable().describe("העדפה (מותג/אחוז שומן/סוג) במילים קצרות. 'לא משנה' -> 'הכי זול'. null אם לא נענה"),
      quantity: z.number().nullable().describe("כמות/משקל אם נענה, אחרת null"),
      unit: z.enum(UNITS).nullable(),
      replacement: z
        .string()
        .nullable()
        .describe("אם המשתמש ביקש מוצר אחר במקום: שם המוצר החלופי כפי שמחפשים בסופר. אחרת null"),
      drop: z.boolean().describe("true אם המשתמש אמר לוותר על הפריט"),
    })
  ),
});

/**
 * Turn the user's free-text answers into changes to the items.
 * @param {Array<{id, display, asked}>} asked  what was asked about each item
 */
export async function readAnswers(asked, answerText, config) {
  const { updates } = await askStructured({
    system:
      "המשתמש ענה על שאלות לגבי רשימת קניות. לכל פריט שהמשתמש התייחס אליו, החזר עדכון. " +
      "התשובה יכולה להתייחס לפריט לפי מספר השאלה, לפי שם הפריט, או כתשובה כללית לכמה פריטים (למשל 'כל הירקות 1 קילו'). " +
      "אל תמציא תשובות לפריטים שלא התייחס אליהם. משקל של ירקות ופירות: ביחידה קג, אלא אם נאמר יחידות.",
    user:
      "הפריטים והשאלות:\n" +
      asked.map((a) => `[${a.id}] ${a.display} — ${a.asked}`).join("\n") +
      `\n\nהתשובה של המשתמש:\n${answerText}`,
    schema: UpdatesSchema,
    config,
  });
  const valid = new Set(asked.map((a) => a.id));
  return updates.filter((u) => valid.has(u.id));
}

// ---------------------------------------------------------------------------
// 2. Searching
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

/** "חצילים" should also find "חציל", "עגבניות" -> "עגבני(ה)". */
function wordIn(norm, w) {
  if (norm.includes(w)) return true;
  if (w.length > 4 && /(ים|ות)$/.test(w)) return norm.includes(w.slice(0, -2));
  return false;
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
      if (!words.every((w) => wordIn(p.norm, w))) continue; // every word of the term must appear
      let score = 1;
      if (p.norm.startsWith(words[0].slice(0, 3))) score += 1; // "חלב ..." rather than "... חלב"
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
      id: z.number().describe("מספר הפריט [id]"),
      acceptable: z
        .array(z.string())
        .describe("ברקודים (code) של מוצרים שמתאימים לפריט, הכי מתאים קודם. ריק אם אין מתאים"),
    })
  ),
});

const PICK_SYSTEM = `אתה מתאים פריטים מרשימת קניות של משפחה למוצרים אמיתיים בסופר.
לכל פריט תקבל מועמדים (code | שם | גודל | טווח מחירים | בכמה סניפים). בחר את כל המועמדים שמתאימים לפריט ולדרישות שלו (spec).
- אם יש spec (מותג, אחוז שומן, גודל): רק מוצרים שעומדים בו.
- אם spec הוא "הכי זול" או ריק: כל מוצר סביר מאותו סוג, בגודל אריזה רגיל לבית.
- לא אריזות מוסדיות/סיטונאיות/קייטרינג (למשל "מוסדי", "10-A", דליים, ארגזים, 5 ק"ג של מוצר ארוז), אלא אם נכתב במפורש.
- אל תערבב גדלים שונים מאוד (חלב 1 ליטר מול 3 ליטר) אלא אם הכמות ברשימה מתאימה.
- פריט לפי משקל (byWeight): המוצר הטרי עצמו (עגבניה, לא עגבניות מרוסקות או מיובשות; שרי רק אם נכתב שרי). גם גרסה ארוזה של אותו ירק טרי מתאימה.
- אל תבחר מוצרים מסוג אחר רק כי יש בשם מילה דומה.
- החזר פריט לכל [id] שקיבלת, גם אם הרשימה ריקה.`;

function fmtCandidate(p) {
  const prices = [...p.prices.values()];
  const min = Math.min(...prices), max = Math.max(...prices);
  const size = p.weighted ? "לק\"ג" : `${p.qty ?? ""} ${p.unit}`.trim();
  return `${p.code} | ${p.name}${p.brand ? ` (${p.brand})` : ""} | ${size} | ${min === max ? min : `${min}-${max}`}₪ | ${p.prices.size} סניפים`;
}

/** Ask Claude which candidates fit each item; updates picks (Map id -> codes). */
async function pickProducts(items, pool, picks, config) {
  const blocks = [];
  const cands = new Map();
  for (const item of items) {
    const list = candidatesFor(item, pool);
    cands.set(item.id, list);
    if (!list.length) {
      picks.set(item.id, []);
      continue;
    }
    blocks.push(
      `### [${item.id}] ${item.key} — "${item.display}"` +
        (item.spec ? ` | spec: ${item.spec}` : "") +
        (item.byWeight ? " | byWeight" : "") +
        "\n" +
        list.map(fmtCandidate).join("\n")
    );
  }
  // a few items per request keeps each request small; run 3 requests at a time
  const chunks = [];
  for (let i = 0; i < blocks.length; i += 10) chunks.push(blocks.slice(i, i + 10).join("\n\n"));
  for (let i = 0; i < chunks.length; i += 3) {
    const results = await Promise.all(
      chunks.slice(i, i + 3).map((user) => askStructured({ system: PICK_SYSTEM, user, schema: PicksSchema, config }))
    );
    for (const { picks: part } of results) {
      for (const p of part) {
        const valid = new Set((cands.get(p.id) || []).map((c) => c.code));
        picks.set(p.id, p.acceptable.filter((c) => valid.has(c)));
      }
    }
  }
  for (const item of items) if (!picks.has(item.id)) picks.set(item.id, []);
}

/** Load all stores' prices and match the items. Returns a context for the next steps. */
export async function prepareBasket(items, stores, config) {
  const { loaded, errors } = await loadStores(stores);
  if (!loaded.length) throw new Error("לא הצלחתי להוריד מחירים מאף סניף.\n" + errors.join("\n"));
  const pool = buildPool(loaded);
  const picks = new Map();
  await pickProducts(items, pool, picks, config);
  return { loaded, errors, pool, picks, storeKeys: stores.map((s) => `${s.chain}-${s.storeId}`).join(",") };
}

/** Re-match only these items (after the user changed their spec or asked for a replacement). */
export async function repick(ctx, items, config) {
  if (items.length) await pickProducts(items, ctx.pool, ctx.picks, config);
}

const ChoicesSchema = z.object({
  questions: z.array(
    z.object({
      id: z.number().describe("מספר הפריט [id]"),
      choices: z.array(z.string()).describe("2-6 אפשרויות קצרות (עד 40 תווים), מהנפוצות קודם. למשל: 'תנובה 3%', 'טרה 1%'"),
    })
  ),
});

/**
 * Multiple-choice answers for the brand/fat questions, built from the products
 * that were actually found (for WhatsApp polls).
 * @returns Map id -> string[]
 */
export async function suggestChoices(ctx, items, config) {
  const blocks = items.map((item) => {
    const names = (ctx.picks.get(item.id) || []).slice(0, 25).map((c) => ctx.pool.get(c)?.name).filter(Boolean);
    return `### [${item.id}] ${item.display} — שאלה: ${item.question}\n${names.join("\n") || "(אין מוצרים)"}`;
  });
  const out = new Map();
  if (!blocks.length) return out;
  const { questions } = await askStructured({
    system:
      "לכל פריט תקבל שאלה ורשימת מוצרים שנמצאו בסופר. כתוב 2-6 אפשרויות תשובה קצרות שעונות על השאלה " +
      "ומבוססות על המוצרים ברשימה (מותג + אחוז שומן/סוג, בלי גודל אריזה אלא אם השאלה עליו). " +
      "בלי 'לא משנה' (הוא נוסף לבד). בלי כפילויות.",
    user: blocks.join("\n\n"),
    schema: ChoicesSchema,
    config,
  });
  for (const q of questions) out.set(q.id, [...new Set(q.choices.map((c) => c.trim().slice(0, 60)).filter(Boolean))].slice(0, 6));
  return out;
}

/** Items no store has. */
export function notFound(ctx, items) {
  return items.filter((i) => !(ctx.picks.get(i.id) || []).length);
}

// ---------------------------------------------------------------------------
// 3. Pricing
// ---------------------------------------------------------------------------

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

/** Rough weight of one unit, for produce counted in units ("6 בננות"). */
const UNIT_KG = 0.2;

/** The cheapest acceptable product of an item in one store. */
function lineFor(item, codes, pool, storeIdx, promos, inClub) {
  let best = null;
  for (const code of codes) {
    const p = pool.get(code);
    const regular = p?.prices.get(storeIdx);
    if (regular == null) continue;
    let n, perKg = false;
    if (p.weighted) {
      const kg = kgOf(item) ?? (item.unit === "יחידה" && item.quantity ? item.quantity * UNIT_KG : null);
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

function rankStores({ loaded, picks, pool }, items, inClub) {
  const ranking = loaded.map(({ store, promos }, storeIdx) => {
    const club = inClub(store);
    const lines = items.map((item) => ({
      item,
      line: lineFor(item, picks.get(item.id) || [], pool, storeIdx, promos, club),
    }));
    return { store, club, lines, total: lines.reduce((s, l) => s + (l.line?.total || 0), 0) };
  });
  // A missing item counts at its median price elsewhere, so stores can be compared.
  for (const r of ranking) {
    r.missing = r.lines.filter((l) => !l.line && (picks.get(l.item.id) || []).length);
    r.found = r.lines.filter((l) => l.line).length;
    r.estimate =
      r.total +
      r.missing.reduce((s, m) => {
        const others = ranking.map((o) => o.lines.find((l) => l.item.id === m.item.id)?.line?.total).filter(Boolean);
        return s + median(others);
      }, 0);
  }
  // A store missing many items can't win: it would mean a second trip anyway.
  const bestFound = Math.max(...ranking.map((r) => r.found));
  const allowed = Math.max(2, Math.round(items.length * 0.1));
  for (const r of ranking) r.complete = r.found >= bestFound - allowed;
  return ranking.sort((a, b) => b.complete - a.complete || a.estimate - b.estimate);
}

/**
 * Total the basket in every store.
 * @param {string[]} clubs  chain keys whose customer club the user is a member of
 */
export function finishBasket(ctx, items, clubs = []) {
  const member = new Set(clubs);
  const ranking = rankStores(ctx, items, (s) => member.has(s.chain));
  const winner = ranking[0];

  // Would joining another chain's club make it cheaper than the winner?
  const joinTips = rankStores(ctx, items, () => true)
    .filter((r) => r.complete && !member.has(r.store.chain) && r.estimate < winner.estimate - Math.max(5, winner.estimate * 0.03))
    .slice(0, 2)
    .map((r) => ({ store: r.store, estimate: r.estimate, saving: winner.estimate - r.estimate }));

  return { ranking, joinTips, items, picks: ctx.picks, errors: ctx.errors, storeCount: ctx.loaded.length };
}

/** One-shot comparison without questions (kept for simple use). */
export async function compareBasket(items, stores, config, clubs = []) {
  const ctx = await prepareBasket(items, stores, config);
  return finishBasket(ctx, items, clubs);
}

// ---------------------------------------------------------------------------
// 4. The WhatsApp messages
// ---------------------------------------------------------------------------

const shekel = (n) => `${n.toFixed(2)} ₪`;
const storeName = (s) => `${s.chainName} ${s.name}`;

/** Short result: who wins and by how much. */
export function formatComparison({ ranking, joinTips = [], items, picks, errors, storeCount }, P = "!") {
  const medals = ["🥇", "🥈", "🥉"];
  const out = [`🛒 *איפה הסל הכי זול* (${items.length} מוצרים, ${storeCount} סניפים)\n`];

  const top = ranking.filter((r) => r.complete).slice(0, 3);
  top.forEach((r, i) => {
    const miss = r.missing.length ? ` (חסרים ${r.missing.length})` : "";
    out.push(`${medals[i]} ${storeName(r.store)}${r.club ? " 💳" : ""} — *${shekel(r.estimate)}*${miss}`);
  });
  const completes = ranking.filter((r) => r.complete);
  const priciest = completes[completes.length - 1];
  if (completes.length > 3) {
    out.push(`\nהכי יקר: ${storeName(priciest.store)} — ${shekel(priciest.estimate)}`);
    out.push(`חיסכון בבחירה הנכונה: *${shekel(priciest.estimate - top[0].estimate)}*`);
  }

  const best = top[0];
  if (best.missing.length) out.push(`\n⚠️ חסר ב${best.store.chainName}: ${best.missing.map((m) => m.item.key).join(", ")}`);
  const none = items.filter((i) => !(picks.get(i.id) || []).length);
  if (none.length) out.push(`⚠️ לא נמצא באף סניף: ${none.map((i) => i.key).join(", ")}`);

  for (const t of joinTips) {
    out.push(
      `\n💳 עם כרטיס מועדון של ${t.store.chainName} הסל ב${t.store.name} ייצא ${shekel(t.estimate)} ` +
        `(זול ב-${shekel(t.saving)}). כבר חבר? ${P}מועדון ${t.store.chainName}`
    );
  }
  if (errors.length) out.push(`\n(לא הצלחתי לבדוק: ${errors.map((e) => e.split(":")[0]).join(", ")})`);
  out.push(`\nלפירוט המוצרים והמחירים: ${P}פירוט`);
  out.push(`ℹ️ כולל מבצעים שמפורסמים. לא כולל קופונים, הנחות אשראי ומבצעים באפליקציה.`);
  return out.join("\n");
}

/** Full list for the winning store (sent only on request). */
export function formatDetail({ ranking }) {
  const best = ranking.find((r) => r.complete) || ranking[0];
  const out = [`*הסל ב${storeName(best.store)}:*`];
  let saved = 0;
  const tips = [];
  for (const { item, line } of best.lines) {
    if (!line) continue;
    const qty = line.product.weighted && !line.perKg ? ` × ${+line.n.toFixed(2)} ק"ג` : !line.product.weighted && line.n > 1 ? ` × ${line.n}` : "";
    const price = line.perKg ? `${shekel(line.price)} לק"ג` : shekel(line.total);
    out.push(`• ${line.product.name}${qty} — ${price}${line.promo ? " 🏷️" : ""}`);
    if (line.promo) saved += line.regular * line.n - line.total;
    if (line.tip) tips.push(`${line.product.name}: ${line.tip.desc}`);
  }
  if (saved > 0.5) out.push(`\n🏷️ = מבצע (חיסכון של ${shekel(saved)})`);
  if (tips.length) out.push(`\n💡 משתלם לקנות יותר:\n` + tips.map((t) => `• ${t}`).join("\n"));
  return out.join("\n");
}

// for offline tests
export const _internals = { buildPool, candidatesFor, lineFor, fmtCandidate, priceWithPromos };
