// The price bot: personal setup questionnaire, basket comparison, and the
// clarifying questions ("which milk? which brand?") with remembered answers.
//
// Everything personal is kept in data/state.json under "profile":
//   city, stores (the branches to compare), general ("cheapest" | "brands"),
//   prefs { "חלב": "תנובה 3% 1 ליטר", ... }, task (the weekly shopping list task)
import * as store from "./store.js";
import { explainError } from "./ai.js";
import { findStoresInCity, pruneCache } from "./prices/catalog.js";
import { readList, readAnswers, compareBasket, formatComparison } from "./prices/basket.js";

const ANSWER_TIMEOUT_MS = 3 * 60 * 60 * 1000; // compare anyway after 3 hours without answers

const DEFAULT_LIST_INSTRUCTION =
  'זו קבוצה של רשימת הקניות של המשפחה. קח את כל מה שנכתב מההודעה עם המילה "{from}" ועד הסוף, ' +
  "והכן רשימת קניות אחת מסודרת לפי קטגוריות (ירקות ופירות, מוצרי חלב וביצים, בשר ודגים, לחם ומאפים, " +
  "מזווה ושימורים, קפואים, שתייה, ניקיון, היגיינה, שונות). כל פריט בשורה נפרדת עם \"•\". " +
  "אחד כפילויות, שמור כמויות, משקלים, מותגים ואחוזי שומן אם נכתבו, הסר פריטים שמישהו כתב שכבר נקנו " +
  'או שלא צריך, ואל תוסיף פריטים שלא נכתבו. אם יש פריט לא ברור, שים אותו בסוף תחת "לבדוק".';

/**
 * @param {object} deps
 *   config, prefix ("!"), sendToMe(text), addGroup(name) -> Promise<group|null>
 */
export function createShopping({ config, prefix: P, sendToMe, addGroup }) {
  const profile = () => store.getState().profile || {};
  const saveProfile = (fn) =>
    store.updateState((s) => {
      s.profile = s.profile || {};
      fn(s.profile);
    });

  // -------------------------------------------------------------------------
  // Setup questionnaire
  // -------------------------------------------------------------------------

  const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

  const steps = {
    city: {
      ask: () =>
        `*הגדרת בוט המחירים* 🛒\nאענה על כמה שאלות קצרות כדי להתאים את הבוט אליך.\n` +
        `פשוט כתוב את התשובה כאן (בלי ${P}). לביטול: ${P}בטל\n\n` +
        `*באיזו עיר אתה עושה קניות?*`,
      async answer(text, w) {
        await sendToMe(`מחפש סניפים ב${text}... (יכול לקחת דקה בפעם הראשונה)`);
        const { stores, errors } = await findStoresInCity(text);
        if (errors.length) console.error("שגיאות בחיפוש סניפים:", errors);
        if (!stores.length) return `לא מצאתי סניפים ב"${text}". נסה לכתוב את שם העיר אחרת (למשל "תל אביב" או "ראשון לציון").`;
        stores.sort((a, b) => a.chainName.localeCompare(b.chainName, "he"));
        w.city = text;
        w.found = stores;
        return null;
      },
    },
    stores: {
      ask: (w) =>
        `*מצאתי ${w.found.length} סניפים ב${w.city}:*\n` +
        w.found.map((s, i) => `${i + 1}. ${s.chainName} - ${s.name}${s.address ? `, ${s.address}` : ""}`).join("\n") +
        `\n\nאילו להשוות? כתוב *הכל*, או מספרים (למשל: 1, 4, 7), או שמות רשתות (למשל: רמי לוי, שופרסל).` +
        `\n(הרשתות קרפור/יינות ביתן, ויקטורי, מחסני השוק וחצי חינם עוד לא נתמכות)`,
      async answer(text, w) {
        let chosen;
        if (/^(הכל|הכול|כולם|all)$/i.test(text.trim())) chosen = w.found;
        else {
          const nums = (text.match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= w.found.length);
          chosen = nums.length
            ? [...new Set(nums)].map((n) => w.found[n - 1])
            : w.found.filter((s) => text.split(/[,\n]/).some((t) => t.trim() && s.chainName.includes(t.trim())));
        }
        if (!chosen.length) return "לא הבנתי. כתוב *הכל* או מספרים מהרשימה.";
        w.stores = chosen.map(({ chain, chainName, storeId, name, address }) => ({ chain, chainName, storeId, name, address }));
        return null;
      },
    },
    clubs: {
      ask: (w) => {
        w.chains = [...new Map(w.stores.map((s) => [s.chain, s.chainName])).entries()];
        return (
          `*באילו מהרשתות האלה אתה חבר מועדון?* (כדי לחשב גם מבצעי מועדון)\n` +
          w.chains.map(([, name], i) => `${i + 1}. ${name}`).join("\n") +
          `\n\nכתוב מספרים (למשל: 1, 3), *הכל*, או *אף אחת*.`
        );
      },
      async answer(text, w) {
        w.chains = w.chains || [...new Map(w.stores.map((s) => [s.chain, s.chainName])).entries()];
        w.clubs = parseClubs(text, w.chains);
        if (w.clubs === null) return "לא הבנתי. כתוב מספרים מהרשימה, *הכל* או *אף אחת*.";
        return null;
      },
    },
    general: {
      ask: () =>
        `*מה חשוב לך יותר?*\n1. הכי זול (לא אכפת לי מהמותג)\n2. מותגים מוכרים\n\n` +
        `(על מוצרים כמו חלב וגבינות אשאל אותך פעם אחת מה אתה קונה, ואזכור)`,
      async answer(text, w) {
        if (/^\s*1|זול/.test(text)) w.general = "cheapest";
        else if (/^\s*2|מותג/.test(text)) w.general = "brands";
        else return "כתוב 1 או 2.";
        return null;
      },
    },
    group: {
      ask: () =>
        `*איך קוראים לקבוצת הוואטסאפ של רשימת הקניות?*\n(מספיק חלק מהשם. אם אין קבוצה כזאת כתוב *אין*)`,
      async answer(text, w) {
        if (/^(אין|לא|דלג)$/.test(text.trim())) {
          w.group = null;
          w.skipTo = "done";
          return null;
        }
        const g = await addGroup(text.trim());
        if (!g) return `לא מצאתי קבוצה בשם "${text}". נסה שוב, או כתוב *אין*.`;
        w.group = g.name;
        return null;
      },
    },
    schedule: {
      ask: () =>
        `*באיזה יום ושעה לשלוח לך את הרשימה וההשוואה?*\nלמשל: *שישי 09:00* או *חמישי 18:30*. אם לא צריך אוטומטית כתוב *לא*.`,
      async answer(text, w) {
        if (/^(לא|אין|דלג)$/.test(text.trim())) {
          w.days = null;
          return null;
        }
        const day = DAYS.find((d) => text.includes(d));
        const t = text.match(/(\d{1,2})[:.](\d{2})/) || text.match(/(\d{1,2})/);
        if (!day || !t) return "לא הבנתי. כתוב יום ושעה, למשל: שישי 09:00";
        const h = Math.min(23, Number(t[1]));
        w.days = [day];
        w.time = `${String(h).padStart(2, "0")}:${t[2] || "00"}`;
        return null;
      },
    },
    from: {
      ask: (w) =>
        `*מאיזו הודעה מתחילה רשימה חדשה?*\nהבוט ייקח את כל ההודעות מההודעה האחרונה שיש בה המילה הזאת ועד הסוף.` +
        `\nלמשל: *חדש*. אם רוצים פשוט את כל השבוע האחרון כתוב *שבוע*.` +
        (w.days ? "" : ""),
      async answer(text, w) {
        const word = text.trim().split(/\s+/)[0];
        if (/^שבוע/.test(word)) w.range = "7 ימים";
        else w.from = word;
        return null;
      },
    },
  };
  const ORDER = ["city", "stores", "clubs", "general", "group", "schedule", "from"];

  /** "1, 3" / "הכל" / "אף אחת" / chain names -> chain keys, or null if not understood. */
  function parseClubs(text, chains) {
    const t = text.trim();
    if (/^(אף|אין|לא|כלום)/.test(t)) return [];
    if (/^(הכל|הכול|כולן|כולם)$/.test(t)) return chains.map(([k]) => k);
    const nums = (t.match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= chains.length);
    if (nums.length) return [...new Set(nums.map((n) => chains[n - 1][0]))];
    const byName = chains.filter(([, name]) => t.split(/[,\n]/).some((x) => x.trim() && name.includes(x.trim()))).map(([k]) => k);
    return byName.length ? byName : null;
  }

  function wizard() {
    return store.getState().wizard || null;
  }

  async function startWizard() {
    store.updateState((s) => (s.wizard = { step: "city" }));
    await sendToMe(steps.city.ask({}));
  }

  async function cancelWizard() {
    if (!wizard()) return sendToMe("אין הגדרה פעילה.");
    store.updateState((s) => delete s.wizard);
    return sendToMe(`ההגדרה בוטלה. אפשר להתחיל שוב עם ${P}הגדרות`);
  }

  /** A message without the prefix, in my own chat, while the questionnaire is open. */
  async function wizardAnswer(text) {
    const w = { ...wizard() };
    const step = steps[w.step];
    let problem;
    try {
      problem = await step.answer(text, w);
    } catch (err) {
      console.error("שגיאה בהגדרה:", err);
      problem = `משהו השתבש: ${explainError(err)}\nנסה שוב.`;
    }
    if (problem) return sendToMe(problem);

    let next = w.skipTo || ORDER[ORDER.indexOf(w.step) + 1] || "done";
    delete w.skipTo;
    if (next === "done") return finishWizard(w);
    w.step = next;
    store.updateState((s) => (s.wizard = w));
    return sendToMe(steps[next].ask(w));
  }

  async function finishWizard(w) {
    saveProfile((p) => {
      p.city = w.city;
      p.stores = w.stores;
      p.general = w.general;
      p.clubs = w.clubs || [];
      p.prefs = p.prefs || {};
      p.onboardingDone = true;
      p.task = w.group
        ? {
            name: "רשימת קניות",
            enabled: Boolean(w.days),
            group: w.group,
            days: w.days || ["שישי"],
            time: w.time || "09:00",
            ...(w.range ? { range: w.range } : { from: w.from || "חדש" }),
            compare: true,
            instruction: DEFAULT_LIST_INSTRUCTION.replace("{from}", w.from || "חדש"),
          }
        : null;
    });
    store.updateState((s) => delete s.wizard);
    const t = profile().task;
    await sendToMe(
      `*ההגדרה הסתיימה* ✅\n` +
        `עיר: ${w.city}\nסניפים להשוואה: ${w.stores.length}\n` +
        (t
          ? t.enabled
            ? `כל ${t.days.join(", ")} ב-${t.time} אשלח לך את רשימת הקניות מ"${t.group}" ואיפה הכי זול.\n`
            : `רשימה אוטומטית: כבויה. אפשר להריץ ידנית: ${P}משימה רשימת קניות\n`
          : "") +
        `\nפקודות:\n` +
        `${P}השווה - להשוות את רשימת הקניות האחרונה\n` +
        `${P}השווה <רשימה> - להשוות רשימה שתכתוב (למשל: ${P}השווה 2 קילו עגבניות, חלב, קוטג)\n` +
        `${P}העדפות - מה אני זוכר (איזה חלב וכו')\n` +
        `${P}סניפים - אילו סניפים אני משווה\n` +
        `${P}הגדרות - לענות על השאלון מחדש`
    );
  }

  // -------------------------------------------------------------------------
  // Comparing
  // -------------------------------------------------------------------------

  let running = false;

  /** Start a comparison of a shopping list (free text). */
  async function compareList(listText) {
    const p = profile();
    if (!p.stores?.length) return sendToMe(`קודם צריך לבחור עיר וסניפים: ${P}הגדרות`);
    if (running) return sendToMe("כבר עובד על השוואה, רגע...");
    running = true;
    try {
      store.updateState((s) => (s.lastShoppingList = listText));
      const items = await readList(listText, p, config);
      if (!items.length) return sendToMe("לא מצאתי מוצרים ברשימה.");
      const questions = items.filter((i) => i.question).map((i) => ({ key: i.key, question: i.question }));
      if (questions.length) {
        store.updateState((s) => (s.pendingCompare = { items, questions, at: Date.now() }));
        return sendToMe(
          `*לפני ההשוואה, כמה שאלות* (אזכור את התשובות לפעמים הבאות):\n\n` +
            questions.map((q, i) => `${i + 1}. ${q.question}`).join("\n") +
            `\n\nענה בהודעה אחת, למשל:\n${P}ענה 1 תנובה 3%, 2 לא משנה` +
            `\n\nאו ${P}השווה כדי להשוות בלי לענות (אקח את הכי זול). בעוד 3 שעות אשווה לבד.`
        );
      }
      await runComparison(items);
    } catch (err) {
      console.error("שגיאה בהשוואה:", err, err.cause);
      await sendToMe(`משהו השתבש בהשוואה: ${explainError(err)}`);
    } finally {
      running = false;
    }
  }

  async function runComparison(items) {
    store.updateState((s) => delete s.pendingCompare);
    const p = profile();
    await sendToMe(`משווה ${items.length} מוצרים ב-${p.stores.length} סניפים...`);
    const result = await compareBasket(items, p.stores, config, p.clubs || []);
    await sendToMe(formatComparison(result, P));
  }

  /** Continue a waiting comparison; unanswered questions become "cheapest". */
  async function resumePending(answerText) {
    const pend = store.getState().pendingCompare;
    if (!pend) return sendToMe(`אין שאלות פתוחות. להשוואה: ${P}השווה`);
    if (running) return sendToMe("כבר עובד על השוואה, רגע...");
    running = true;
    try {
      const prefs = {};
      if (answerText) {
        for (const a of await readAnswers(pend.questions, answerText, config)) prefs[a.key] = a.preference;
        saveProfile((p) => (p.prefs = { ...(p.prefs || {}), ...prefs }));
      }
      const items = pend.items.map((i) =>
        i.question ? { ...i, spec: [i.spec, prefs[i.key] || "הכי זול"].filter(Boolean).join(", "), question: null } : i
      );
      if (Object.keys(prefs).length) {
        await sendToMe("שמרתי:\n" + Object.entries(prefs).map(([k, v]) => `• ${k}: ${v}`).join("\n"));
      }
      await runComparison(items);
    } catch (err) {
      console.error("שגיאה בהשוואה:", err, err.cause);
      await sendToMe(`משהו השתבש בהשוואה: ${explainError(err)}`);
    } finally {
      running = false;
    }
  }

  // old price files take disk space; keep only the last few days
  pruneCache(3);
  setInterval(() => pruneCache(3), 24 * 60 * 60 * 1000);

  // compare anyway if nobody answered for a while
  setInterval(() => {
    const pend = store.getState().pendingCompare;
    if (pend && !running && Date.now() - pend.at > ANSWER_TIMEOUT_MS) {
      sendToMe("לא קיבלתי תשובות, אז אני משווה לפי הכי זול.").then(() => resumePending(""));
    }
  }, 5 * 60 * 1000);

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /** Returns true if the command belonged to the price bot. */
  async function handle(cmd, arg) {
    switch (cmd) {
      case "השווה":
      case "compare":
        if (arg) return compareList(arg), true;
        if (store.getState().pendingCompare) return resumePending(""), true;
        if (store.getState().lastShoppingList) return compareList(store.getState().lastShoppingList), true;
        await sendToMe(`אין עדיין רשימה. כתוב: ${P}השווה <רשימה>, או הרץ: ${P}משימה רשימת קניות`);
        return true;

      case "ענה":
      case "answer":
        if (!arg) return sendToMe(`כתוב את התשובות אחרי ${P}ענה, למשל: ${P}ענה 1 תנובה 3%, 2 לא משנה`), true;
        return resumePending(arg), true;

      case "הגדרות":
      case "setup":
        return startWizard(), true;

      case "בטל":
      case "cancel":
        return cancelWizard(), true;

      case "סניפים":
      case "stores": {
        const p = profile();
        await sendToMe(
          p.stores?.length
            ? `*סניפים להשוואה (${p.city}):*\n` + p.stores.map((s) => `• ${s.chainName} - ${s.name}`).join("\n") +
                `\n\nלשינוי: ${P}הגדרות`
            : `עוד לא נבחרו סניפים: ${P}הגדרות`
        );
        return true;
      }

      case "מועדון":
      case "club": {
        const p = profile();
        if (!p.stores?.length) return sendToMe(`קודם צריך לבחור סניפים: ${P}הגדרות`), true;
        const chains = [...new Map(p.stores.map((s) => [s.chain, s.chainName])).entries()];
        if (arg) {
          const clubs = parseClubs(arg, chains);
          if (clubs === null) {
            await sendToMe(`לא מצאתי רשת כזאת. הרשתות שלך: ${chains.map(([, n]) => n).join(", ")}`);
            return true;
          }
          // "!מועדון רמי לוי" adds; "!מועדון אף אחת" clears; "הכל" sets all
          saveProfile((pp) => (pp.clubs = clubs.length && !/^(הכל|הכול)/.test(arg) ? [...new Set([...(pp.clubs || []), ...clubs])] : clubs));
        }
        const now = new Set(profile().clubs || []);
        await sendToMe(
          `*חבר מועדון ב:* ${chains.filter(([k]) => now.has(k)).map(([, n]) => n).join(", ") || "אף רשת"}\n\n` +
            `להוסיף: ${P}מועדון רמי לוי\nלמחוק הכל: ${P}מועדון אף אחת`
        );
        return true;
      }

      case "העדפות":
      case "prefs": {
        const prefs = Object.entries(profile().prefs || {});
        await sendToMe(
          prefs.length
            ? "*מה אני זוכר:*\n" + prefs.map(([k, v]) => `• ${k}: ${v}`).join("\n") +
                `\n\nלמחוק: ${P}שכח <מוצר> (או ${P}שכח הכל)`
            : "עוד אין העדפות שמורות. הן נשמרות כשאתה עונה על שאלות לפני השוואה."
        );
        return true;
      }

      case "שכח":
      case "forget": {
        if (!arg) return sendToMe(`מה לשכוח? ${P}שכח חלב`), true;
        let removed = [];
        saveProfile((p) => {
          const prefs = p.prefs || {};
          removed = /^(הכל|הכול)$/.test(arg) ? Object.keys(prefs) : Object.keys(prefs).filter((k) => k.includes(arg) || arg.includes(k));
          for (const k of removed) delete prefs[k];
          p.prefs = prefs;
        });
        await sendToMe(removed.length ? `שכחתי: ${removed.join(", ")}` : `אין העדפה שמורה ל"${arg}".`);
        return true;
      }
    }
    return false;
  }

  return {
    handle,
    compareList,
    startWizard,
    wizardAnswer,
    isWizardActive: () => Boolean(wizard()),
    needsOnboarding: () => !profile().onboardingDone && !wizard(),
    profileTask: () => profile().task || null,
    HELP:
      `*בוט מחירים:*\n` +
      `${P}השווה - איפה רשימת הקניות האחרונה הכי זולה\n` +
      `${P}השווה <רשימה> - להשוות רשימה שתכתוב\n` +
      `${P}ענה <תשובות> - לענות על שאלות לפני השוואה\n` +
      `${P}העדפות / ${P}שכח <מוצר> - מה אני זוכר (איזה חלב וכו')\n` +
      `${P}סניפים - אילו סניפים אני משווה\n` +
      `${P}מועדון - באילו רשתות אתה חבר מועדון\n` +
      `${P}הגדרות - שאלון ההתאמה האישית (עיר, סניפים, קבוצה)`,
  };
}
