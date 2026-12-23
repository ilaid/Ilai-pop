// Makes commands forgiving: typos, other spellings, and text typed with the
// keyboard on English ("xfo" -> "סכם") still reach the right command.

// canonical command -> other ways people write it
const ALIASES = {
  עזרה: ["עזור", "עזרא", "פקודות", "help", "?"],
  הוסף: ["תוסיף", "להוסיף", "הוספה", "add"],
  הסר: ["תסיר", "להסיר", "הסרה", "תמחק", "מחק", "remove"],
  קבוצות: ["קבוצה", "groups"],
  בחר: ["תבחר", "לבחור", "select"],
  סכם: ["סיכום", "תסכם", "לסכם", "סכום", "summary", "sum"],
  משימות: ["tasks"],
  משימה: ["תריץ", "הרץ", "task"],
  שאל: ["שאלה", "תשאל", "ask"],
  השווה: ["השוואה", "תשווה", "להשוות", "השוו", "compare"],
  פירוט: ["פרט", "תפרט", "פירוט", "detail"],
  ענה: ["תשובה", "תשובות", "answer"],
  הגדרות: ["הגדרה", "שאלון", "setup"],
  בטל: ["ביטול", "תבטל", "cancel"],
  סניפים: ["סניף", "stores"],
  מועדון: ["מועדונים", "club"],
  העדפות: ["העדפה", "prefs"],
  שכח: ["תשכח", "לשכוח", "forget"],
  תזכור: ["זכור", "לזכור", "תזכרי", "מעכשיו", "remember"],
  הוראות: ["הוראה", "ההוראות", "rules"],
};

const LOOKUP = new Map();
for (const [canon, list] of Object.entries(ALIASES)) {
  for (const w of [canon, ...list]) LOOKUP.set(norm(w), canon);
}

/** Final letters -> regular, repeated letters -> one ("סככם" -> "סכם"), lower case. */
function norm(w) {
  return w
    .toLowerCase()
    .replace(/[ךםןףץ]/g, (c) => ({ ך: "כ", ם: "מ", ן: "נ", ף: "פ", ץ: "צ" })[c])
    .replace(/(.)\1+/gu, "$1")
    .replace(/[^\p{L}?]/gu, "");
}

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

/** The command a word most likely means, or null. */
export function matchCommand(word) {
  const n = norm(word);
  if (!n) return null;
  if (LOOKUP.has(n)) return LOOKUP.get(n);
  if (n.length < 3) return null;
  const allowed = n.length >= 6 ? 2 : 1;
  let best = null;
  let bestD = Infinity;
  let tie = false;
  for (const [alias, canon] of LOOKUP) {
    if (alias.length < 3 || /^[a-z]/.test(alias) !== /^[a-z]/.test(n)) continue;
    const dd = distance(n, alias);
    if (dd < bestD) [best, bestD, tie] = [canon, dd, false];
    else if (dd === bestD && canon !== best) tie = true;
  }
  return bestD <= allowed && !tie ? best : null;
}

// Hebrew letters on a standard Israeli keyboard, by the English key they sit on
const LAYOUT = {
  q: "/", w: "'", e: "ק", r: "ר", t: "א", y: "ט", u: "ו", i: "ן", o: "ם", p: "פ",
  a: "ש", s: "ד", d: "ג", f: "כ", g: "ע", h: "י", j: "ח", k: "ל", l: "ך", ";": "ף",
  z: "ז", x: "ס", c: "ב", v: "ה", b: "נ", n: "מ", m: "צ", ",": "ת", ".": "ץ",
};

/** Text typed with the keyboard on English -> the Hebrew that was meant. */
export function fromEnglishLayout(text) {
  return [...text].map((c) => LAYOUT[c.toLowerCase()] ?? c).join("");
}

/**
 * Turn the text after "!" into { cmd, arg } with a canonical command name when
 * the first word looks like one (typo, other spelling, English keyboard).
 * Otherwise cmd is the first word as written (handled as a free-form request).
 */
export function resolveCommand(text) {
  let t = text.trim();
  // whole message typed on the English layout ("xfo vhuo" -> "סכם היום")
  if (/[a-z]/i.test(t) && !/[֐-׿]/.test(t)) {
    const first = t.split(/\s+/)[0].toLowerCase();
    if (!LOOKUP.has(norm(first))) {
      const heb = fromEnglishLayout(t);
      if (matchCommand(heb.split(/\s+/)[0])) t = heb;
    }
  }
  const [first = "", ...rest] = t.split(/\s+/);
  const canon = matchCommand(first);
  return { cmd: canon || first.toLowerCase(), arg: rest.join(" ").trim(), text: t, known: Boolean(canon) };
}

/** Group names compared loosely: spaces, emoji, final letters and repeated letters don't matter. */
function normName(s) {
  return norm(String(s || "").replace(/\s+/g, ""));
}

/**
 * Find items by a loosely written name ("קניות בום" finds "קניות בבום",
 * "קניות" finds "קניותתתתת"). Returns the matches, best first:
 * exact name, then same name loosely, then contains, then every word ~matches.
 */
export function matchByName(items, query, nameOf = (x) => x.name) {
  const q = String(query || "").trim();
  if (!q) return [];
  const exact = items.filter((x) => nameOf(x) === q);
  if (exact.length) return exact;
  const nq = normName(q);
  if (!nq) return [];
  const same = items.filter((x) => normName(nameOf(x)) === nq);
  if (same.length) return same;
  const contains = items.filter((x) => normName(nameOf(x)).includes(nq));
  if (contains.length) return contains;
  const words = q.split(/\s+/).map(norm).filter((w) => w.length >= 2);
  return items.filter((x) => {
    const nameWords = String(nameOf(x) || "").split(/\s+/).map(norm).filter(Boolean);
    const whole = normName(nameOf(x));
    return (
      words.length &&
      words.every((w) => whole.includes(w) || nameWords.some((n) => distance(w, n) <= (w.length >= 5 ? 2 : 1)))
    );
  });
}
