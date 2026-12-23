// The price bot: personal setup questionnaire, basket comparison, and the
// clarifying questions ("which milk? which brand?") with remembered answers.
//
// Everything personal is kept in data/state.json under "profile":
//   city, stores (the branches to compare), general ("cheapest" | "brands"),
//   prefs { "חלב": "תנובה 3% 1 ליטר", ... }, task (the weekly shopping list task)
import * as store from "./store.js";
import { explainError } from "./ai.js";
import { findStoresInCity, pruneCache, isWholesale } from "./prices/catalog.js";
import { readList, readAnswers, suggestChoices, prepareBasket, repick, notFound, finishBasket, formatComparison, formatDetail } from "./prices/basket.js";

const ANSWER_TIMEOUT_MS = 3 * 60 * 60 * 1000; // close open questions after 3 hours (never compares by itself)

const DEFAULT_LIST_INSTRUCTION =
  "זו קבוצה של רשימת הקניות של המשפחה. קח את כל מה שנכתב בהודעות שלפניך, " +
  "והכן רשימת קניות אחת מסודרת לפי קטגוריות (ירקות ופירות, מוצרי חלב וביצים, בשר ודגים, לחם ומאפים, " +
  "מזווה ושימורים, קפואים, שתייה, ניקיון, היגיינה, שונות). כל פריט בשורה נפרדת עם \"•\". " +
  "אחד כפילויות, שמור כמויות, משקלים, מותגים ואחוזי שומן אם נכתבו, הסר פריטים שמישהו כתב שכבר נקנו " +
  'או שלא צריך, ואל תוסיף פריטים שלא נכתבו. אם יש פריט לא ברור, שים אותו בסוף תחת "לבדוק".';

/**
 * @param {object} deps
 *   config, prefix ("!"), sendToMe(text), addGroup(name) -> Promise<group|null>
 */
export function createShopping({ config, prefix: P, sendToMe, sendPoll, addGroup }) {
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
        let { stores, errors } = await findStoresInCity(text);
        if (errors.length) console.error("שגיאות בחיפוש סניפים:", errors);
        if (!stores.length) return `לא מצאתי סניפים ב"${text}". נסה לכתוב את שם העיר אחרת (למשל "תל אביב" או "ראשון לציון").`;
        stores = stores.filter((s) => !isWholesale(s)); // wholesale stores are not for a regular basket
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
        `*באיזה יום ושעה לשלוח לך את הרשימה?*\nלמשל: *שישי 09:00* או *חמישי 18:30*. אם לא צריך אוטומטית כתוב *לא*.`,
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
        `*מאיפה מתחילה רשימה חדשה?*\n` +
        `• מילה (למשל *חדש*): מההודעה האחרונה שיש בה המילה הזאת. אם השבוע לא כתבו אותה, הבוט מתחיל אחרי הרשימה הקודמת.\n` +
        `• *קודמת*: כל מה שנכתב מאז הרשימה הקודמת, בלי מילה מיוחדת.\n` +
        `• *שבוע*: 7 הימים האחרונים.` +
        (w.days ? "" : ""),
      async answer(text, w) {
        const word = text.trim().split(/\s+/)[0];
        w.range = w.from = w.sinceLast = undefined;
        if (/^שבוע/.test(word)) w.range = "7 ימים";
        else if (/^(קודמ|הקודמ)/.test(word)) w.sinceLast = true;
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

  // an unfinished questionnaire expires after 30 minutes, so it never swallows later messages
  const WIZARD_IDLE_MS = 30 * 60 * 1000;
  function wizard() {
    const w = store.getState().wizard;
    if (!w) return null;
    if (!w.at || Date.now() - w.at > WIZARD_IDLE_MS) {
      store.updateState((s) => delete s.wizard);
      return null;
    }
    return w;
  }

  async function startWizard() {
    store.updateState((s) => (s.wizard = { step: "city", at: Date.now() }));
    await sendToMe(steps.city.ask({}));
  }

  async function cancelWizard() {
    if (!wizard() && store.getState().pendingCompare) {
      store.updateState((s) => delete s.pendingCompare);
      return sendToMe("ביטלתי את השוואת המחירים.");
    }
    if (!wizard()) return sendToMe("אין מה לבטל.");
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
    store.updateState((s) => (s.wizard = { ...w, at: Date.now() }));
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
            ...(w.range ? { range: w.range } : w.sinceLast ? {} : { from: w.from || "חדש" }),
            compare: true,
            instruction: DEFAULT_LIST_INSTRUCTION,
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
  let ctxCache = null; // loaded prices + matches of the comparison waiting for answers

  const activeStores = () => (profile().stores || []).filter((s) => !isWholesale(s));

  function guarded(fn) {
    return async (...args) => {
      if (running) return sendToMe("כבר עובד על השוואה, רגע...");
      running = true;
      try {
        await fn(...args);
      } catch (err) {
        console.error("שגיאה בהשוואה:", err, err.cause);
        await sendToMe(`משהו השתבש בהשוואה: ${explainError(err)}`);
      } finally {
        running = false;
      }
    };
  }

  /** All the questions needed to complete the basket, asked in one message. */
  function buildQuestions(items, ctx) {
    const questions = []; // { text, ids }
    for (const i of items) if (i.question) questions.push({ text: i.question, ids: [i.id] });

    const noWeight = items.filter((i) => i.byWeight && i.quantity == null);
    if (noWeight.length) {
      questions.push({
        text: `כמה לקנות מכל אחד? ${noWeight.map((i) => i.key).join(", ")}\n   (למשל: עגבניות 2 קילו, בננות 6 יחידות, או "כל השאר 1 קילו")`,
        ids: noWeight.map((i) => i.id),
        weight: true,
      });
    }
    const none = notFound(ctx, items);
    if (none.length) {
      questions.push({
        text: `לא מצאתי באף סניף: ${none.map((i) => i.display).join(", ")}\n   מה לקחת במקום? (אפשר לכתוב שם אחר, או "לוותר")`,
        ids: none.map((i) => i.id),
        replace: true,
      });
    }
    return questions;
  }

  /** Start a comparison of a shopping list (free text). */
  const compareList = guarded(async (listText) => {
    const p = profile();
    if (!activeStores().length) return sendToMe(`קודם צריך לבחור עיר וסניפים: ${P}הגדרות`);
    store.updateState((s) => (s.lastShoppingList = listText));
    const items = await readList(listText, p, config);
    if (!items.length) return sendToMe("לא מצאתי מוצרים ברשימה.");
    await sendToMe(`בודק ${items.length} מוצרים ב-${activeStores().length} סניפים... (כדקה)`);
    const ctx = await prepareBasket(items, activeStores(), config);

    const questions = buildQuestions(items, ctx);
    if (!questions.length) return finish(items, ctx);

    ctxCache = ctx;
    store.updateState((s) => (s.pendingCompare = { items, questions, at: Date.now() }));
    if (config.polls !== false && sendPoll) {
      try {
        return await askWithPolls(items, ctx, questions);
      } catch (err) {
        console.error("שליחת סקרים נכשלה, שולח שאלות בטקסט:", err);
      }
    }
    await sendToMe(
      `*כדי להשלים את הסל, כמה שאלות* (אזכור את התשובות לפעם הבאה):\n\n` +
        questions.map((q, n) => `${n + 1}. ${q.text}`).join("\n\n") +
        `\n\nענה כאן בהודעה אחת, בלי ${P}. למשל:\n1 תנובה 3%, 2 לא משנה, 3 עגבניות 2 קילו וכל השאר 1 קילו` +
        `\n\nלהשוות בלי לענות: ${P}השווה (לביטול: ${P}בטל)`
    );
  });

  // ---- multiple-choice questions as WhatsApp polls ----

  const WEIGHTS = ['½ ק"ג', '1 ק"ג', '1.5 ק"ג', '2 ק"ג', '3 ק"ג', "אכתוב בעצמי"];
  const ANY = "לא משנה (הכי זול)";
  let voteTimer = null;

  async function askWithPolls(items, ctx, questions) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const specItems = items.filter((i) => i.question);
    const choices = await suggestChoices(ctx, specItems, config);
    const weightIds = questions.find((q) => q.weight)?.ids || [];
    const replace = questions.find((q) => q.replace);

    await sendToMe(
      `*כדי להשלים את הסל* - סמן תשובה בכל סקר למטה 👇
` +
        `כשתסיים לענות על כולם אשווה לבד. אזכור את התשובות לפעם הבאה.
` +
        `אפשר גם לכתוב כאן תשובה במילים (בלי ${P}), למשל "עגבניות 6 יחידות".`
    );
    const polls = {};
    for (const it of specItems) {
      const options = [...(choices.get(it.id) || []), ANY];
      const id = await sendPoll(it.question.slice(0, 200), options);
      if (id) polls[id] = { id: it.id, kind: "spec", options };
    }
    for (const iid of weightIds) {
      const it = byId.get(iid);
      const id = await sendPoll(`${it.display} - כמה לקנות?`, WEIGHTS);
      if (id) polls[id] = { id: iid, kind: "weight", options: WEIGHTS };
    }
    if (replace) {
      await sendToMe(
        `לא מצאתי באף סניף: ${replace.ids.map((i) => byId.get(i).display).join(", ")}
` +
          `אם תרצה משהו במקום, כתוב כאן (בלי ${P}), למשל: "במקום סירציה רוטב צ'ילי". אחרת אוותר עליהם.`
      );
    }
    store.updateState((s) => {
      if (s.pendingCompare) Object.assign(s.pendingCompare, { polls, pollAnswers: {} });
    });
    await sendToMe(`להשוות עכשיו בלי לחכות לכל התשובות: ${P}השווה`);
  }

  /** A vote on one of our polls. When every poll has an answer, compare. */
  function onVote(vote) {
    const pend = store.getState().pendingCompare;
    const key = vote.parentMsgKey?._serialized || vote.parentMessage?.id?._serialized;
    const poll = pend?.polls?.[key];
    if (!poll) return;
    const sel = vote.selectedOptions?.[0];
    const answer = sel ? sel.name || poll.options[sel.localId] : null;
    store.updateState((s) => {
      const pa = (s.pendingCompare.pollAnswers = s.pendingCompare.pollAnswers || {});
      if (answer) pa[key] = answer;
      else delete pa[key];
    });
    const done = Object.keys(pend.polls).every((k) => store.getState().pendingCompare.pollAnswers?.[k]);
    clearTimeout(voteTimer);
    // a short pause, in case the answer is being changed
    if (done) voteTimer = setTimeout(() => sendToMe("קיבלתי את כל התשובות 👍").then(() => resumePending("")), 15000);
  }

  /** A typed answer. While polls are still open, keep it and wait for the rest. */
  async function textAnswer(text) {
    const pend = store.getState().pendingCompare;
    const open = pend?.polls && Object.keys(pend.polls).some((k) => !pend.pollAnswers?.[k]);
    if (!open) return resumePending(text);
    store.updateState((s) => (s.pendingCompare.texts = [...(s.pendingCompare.texts || []), text]));
    await sendToMe(`רשמתי 👍 אשווה כשתענה על כל הסקרים (או ${P}השווה כדי להשוות עכשיו).`);
  }

  /** Poll answers -> the same shape readAnswers() returns. */
  function pollUpdates(pend) {
    const out = [];
    for (const [key, answer] of Object.entries(pend.pollAnswers || {})) {
      const poll = pend.polls?.[key];
      if (!poll) continue;
      if (poll.kind === "spec") {
        out.push({ id: poll.id, spec: answer === ANY ? "הכי זול" : answer, quantity: null, unit: null, replacement: null, drop: false });
      } else if (poll.kind === "weight") {
        const kg = answer.startsWith("½") ? 0.5 : parseFloat(answer);
        if (Number.isFinite(kg)) out.push({ id: poll.id, spec: null, quantity: kg, unit: "קג", replacement: null, drop: false });
      }
    }
    return out;
  }

  async function finish(items, ctx) {
    store.updateState((s) => delete s.pendingCompare);
    ctxCache = null;
    const result = finishBasket(ctx, items, profile().clubs || []);
    store.updateState((s) => (s.lastDetail = formatDetail(result)));
    await sendToMe(formatComparison(result, P));
  }

  /** Continue a waiting comparison with the user's answers (or none). */
  const resumePending = guarded(async (answerText) => {
    const pend = store.getState().pendingCompare;
    if (!pend) return sendToMe(`אין שאלות פתוחות. להשוואה: ${P}השווה`);
    const items = pend.items.map((i) => ({ ...i }));
    const byId = new Map(items.map((i) => [i.id, i]));
    const changed = new Set();
    const saved = [];

    const fromPolls = pollUpdates(pend);
    answerText = [...(pend.texts || []), answerText].filter(Boolean).join("\n");
    if (answerText || fromPolls.length) {
      const asked = [];
      pend.questions.forEach((q, n) => {
        for (const id of q.ids) {
          const what = q.weight ? "כמה לקנות (משקל או יחידות)" : q.replace ? "לא נמצא, מה לקחת במקום" : q.text;
          asked.push({ id, display: `${byId.get(id).display} (שאלה ${n + 1})`, asked: what });
        }
      });
      const updates = [...fromPolls, ...(answerText ? await readAnswers(asked, answerText, config) : [])];
      const prefs = {}, qty = {};
      for (const u of updates) {
        const it = byId.get(u.id);
        if (!it) continue;
        if (u.drop) {
          it.drop = true;
          continue;
        }
        if (u.spec) {
          it.spec = [it.spec, u.spec].filter(Boolean).join(", ");
          it.question = null;
          prefs[it.key] = u.spec;
          changed.add(it.id);
        }
        if (u.quantity != null) {
          it.quantity = u.quantity;
          it.unit = u.unit || (it.byWeight ? "קג" : "יחידה");
          if (it.byWeight) qty[it.key] = { quantity: it.quantity, unit: it.unit };
        }
        if (u.replacement) {
          it.search = [u.replacement, ...u.replacement.split(/\s+/).filter((w) => w.length > 2).slice(0, 1)];
          it.key = u.replacement;
          it.display = `${u.replacement} (במקום ${it.display})`;
          changed.add(it.id);
        }
      }
      saveProfile((p) => {
        p.prefs = { ...(p.prefs || {}), ...prefs };
        p.qty = { ...(p.qty || {}), ...qty };
      });
      for (const [k, v] of Object.entries(prefs)) saved.push(`${k}: ${v}`);
      for (const [k, v] of Object.entries(qty)) saved.push(`${k}: ${v.quantity} ${v.unit === "קג" ? 'ק"ג' : v.unit}`);
    }

    // unanswered brand questions: take the cheapest
    for (const it of items) {
      if (it.question) {
        it.spec = [it.spec, "הכי זול"].filter(Boolean).join(", ");
        it.question = null;
        changed.add(it.id);
      }
    }
    const keep = items.filter((i) => !i.drop);
    if (saved.length) await sendToMe("שמרתי לפעם הבאה:\n" + saved.map((x) => `• ${x}`).join("\n"));
    await sendToMe("מחשב...");

    let ctx = ctxCache;
    const storeKeys = activeStores().map((s) => `${s.chain}-${s.storeId}`).join(",");
    if (!ctx || ctx.storeKeys !== storeKeys) ctx = await prepareBasket(keep, activeStores(), config);
    else await repick(ctx, keep.filter((i) => changed.has(i.id)), config);
    await finish(keep, ctx);
  });

  // old price files take disk space; keep only the last few days
  pruneCache(3);
  setInterval(() => pruneCache(3), 24 * 60 * 60 * 1000);

  // questions nobody finished answering are closed after a while; the bot never compares on its own
  setInterval(() => {
    const pend = store.getState().pendingCompare;
    if (pend && !running && Date.now() - pend.at > ANSWER_TIMEOUT_MS) {
      store.updateState((s) => delete s.pendingCompare);
      sendToMe(`סגרתי את השאלות על הרשימה כי לא נענו. כדי להשוות מחירים: ${P}השווה`);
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

      case "פירוט":
      case "detail":
        await sendToMe(store.getState().lastDetail || `עוד לא הייתה השוואה. ${P}השווה`);
        return true;

      case "ענה":
      case "answer":
        if (!arg) return sendToMe(`כתוב את התשובות, למשל: 1 תנובה 3%, 2 לא משנה`), true;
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
    /** Plain text in my own chat goes to the questionnaire, or answers open questions. */
    wantsPlainText: () => Boolean(wizard() || store.getState().pendingCompare),
    plainText: (text) => (wizard() ? wizardAnswer(text) : textAnswer(text)),
    onVote,
    needsOnboarding: () => !profile().onboardingDone && !wizard(),
    profileTask: () => profile().task || null,
    HELP:
      `*בוט מחירים:*\n` +
      `${P}השווה - איפה רשימת הקניות האחרונה הכי זולה\n` +
      `${P}השווה <רשימה> - להשוות רשימה שתכתוב\n` +
      `${P}פירוט - המוצרים והמחירים בסניף הזול\n` +
      `${P}העדפות / ${P}שכח <מוצר> - מה אני זוכר (איזה חלב וכו')\n` +
      `${P}סניפים - אילו סניפים אני משווה\n` +
      `${P}מועדון - באילו רשתות אתה חבר מועדון\n` +
      `${P}הגדרות - שאלון ההתאמה האישית (עיר, סניפים, קבוצה)`,
  };
}
