// WhatsApp summary bot.
// Connects to your WhatsApp as a linked device (like WhatsApp Web), keeps the
// messages of the groups you choose, and answers your commands with Claude.
// Only YOUR messages can give it commands; nobody else in the group can.
import "dotenv/config";
import fs from "node:fs";
import qrcode from "qrcode-terminal";
import wweb from "whatsapp-web.js";
import * as store from "./store.js";
import { askAboutMessages, explainError, readTimeRange, findListStart } from "./ai.js";
import { createShopping } from "./shopping.js";
import { resolveCommand, fromEnglishLayout, matchByName } from "./understand.js";
import { cleanupStaleChrome, updateJarvisNote } from "./health.js";

const { Client, LocalAuth, Poll } = wweb;

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const P = config.commandPrefix || "!";
const BOT_MARK = "🤖"; // every message the bot sends starts with this, so it never reacts to itself

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("חסר ANTHROPIC_API_KEY. העתק את .env.example ל-.env ושים בו את המפתח.");
  process.exit(1);
}

// Use the regular Google Chrome if it is installed (more reliable on Mac than
// the browser puppeteer downloads). CHROME_PATH in .env overrides this.
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const chromePath = process.env.CHROME_PATH || (fs.existsSync(MAC_CHROME) ? MAC_CHROME : undefined);

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: ".wwebjs_auth" }),
  puppeteer: {
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : {}),
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  },
});

let myId = null; // e.g. "972501234567@c.us"
const myIds = new Set(); // all ids that mean "me": phone id and the newer LID
const busy = new Set(); // group ids currently being summarized

// The price bot (shopping.js): setup questionnaire + basket price comparison.
const shopping = createShopping({
  config,
  prefix: P,
  sendToMe,
  async sendPoll(question, options) {
    const m = await client.sendMessage(myId, new Poll(`${BOT_MARK} ${question}`, options));
    return m?.id?._serialized;
  },
  async addGroup(name) {
    await cmdAdd(name, { isGroup: false, chatId: myId });
    return matchByName(store.watchedGroups(), name)[0] || null;
  },
});

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

client.on("qr", (qr) => {
  waitingForQr = true;
  updateJarvisNote(config, "מחכה לסריקת QR (וואטסאפ ← מכשירים מקושרים)");
  console.log("\nסרוק את הקוד עם וואטסאפ: הגדרות ← מכשירים מקושרים ← קישור מכשיר\n");
  qrcode.generate(qr, { small: true });
});

client.on("authenticated", () => console.log("מחובר לוואטסאפ."));
client.on("auth_failure", (m) => {
  console.error("החיבור נכשל:", m);
  restartBot(`החיבור נכשל: ${m}`);
});
client.on("disconnected", (reason) => {
  console.error("נותק מוואטסאפ:", reason);
  restartBot(reason === "LOGOUT" ? "המכשיר נותק מהטלפון (צריך לסרוק QR מחדש)" : `נותק מוואטסאפ (${reason})`);
});
client.on("change_state", (state) => console.log("מצב החיבור:", state));

// --- Self-healing ---------------------------------------------------------
// The bot restarts itself (pm2 brings it back) when WhatsApp drops: on a
// "disconnected" event, when the connection stays broken for a few minutes
// (e.g. after the Mac wakes up), when it never finishes connecting, or when
// the browser behind it crashes.

const READY_TIMEOUT_MS = 4 * 60 * 1000; // no "ready" within this time -> restart
const CHECK_EVERY_MS = 60 * 1000;
const MAX_BAD_CHECKS = 3; // ~3 minutes of a broken connection -> restart
let isReady = false;
let waitingForQr = false;
let restarting = false;
let badChecks = 0;

async function restartBot(reason) {
  if (restarting) return;
  restarting = true;
  console.error(`מפעיל את הבוט מחדש: ${reason}`);
  updateJarvisNote(config, `מתחבר מחדש אחרי ניתוק: ${reason}`);
  try {
    store.updateState((s) => {
      s.lastRestart = { reason, at: Date.now() };
    });
  } catch {
    // ignore
  }
  try {
    await Promise.race([client.destroy(), new Promise((r) => setTimeout(r, 10000))]);
  } catch {
    // the browser may already be gone
  }
  cleanupStaleChrome();
  process.exit(1); // pm2 starts wa-bot again
}

setTimeout(() => {
  if (!isReady && !waitingForQr) restartBot("החיבור לא הושלם תוך 4 דקות");
}, READY_TIMEOUT_MS).unref();

let lastTick = Date.now();
setInterval(async () => {
  const slept = Date.now() - lastTick > 5 * CHECK_EVERY_MS; // the Mac was asleep
  lastTick = Date.now();
  if (!isReady || restarting) return;
  if (slept) console.log("המחשב התעורר משינה, בודק את החיבור...");
  let state;
  try {
    state = await Promise.race([
      client.getState(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("אין תגובה מהדפדפן")), 20000)),
    ]);
  } catch (err) {
    state = `שגיאה: ${err.message}`;
  }
  if (state === "CONNECTED") {
    if (badChecks) console.log("החיבור חזר.");
    badChecks = 0;
    updateJarvisNote(config, "מחובר ✅");
    return;
  }
  badChecks++;
  console.error(`החיבור לא תקין (${state}), בדיקה ${badChecks}/${MAX_BAD_CHECKS}`);
  updateJarvisNote(config, `החיבור לא תקין (${state})`);
  if (badChecks >= MAX_BAD_CHECKS) restartBot(`החיבור לא תקין כמה דקות (${state})`);
}, CHECK_EVERY_MS);

const FATAL_BROWSER = /Session closed|Target closed|Protocol error|detached Frame|Execution context was destroyed|Navigating frame was detached|browser has disconnected/i;
process.on("unhandledRejection", (err) => {
  console.error("שגיאה לא מטופלת:", err);
  if (FATAL_BROWSER.test(String(err?.message || err))) restartBot("הדפדפן של וואטסאפ קרס");
});

client.on("ready", async () => {
  isReady = true;
  waitingForQr = false;
  badChecks = 0;
  updateJarvisNote(config, "מחובר ✅");
  myId = client.info.wid._serialized;
  myIds.add(myId);
  try {
    const [me] = await client.getContactLidAndPhone([myId]);
    if (me?.lid) myIds.add(me.lid);
    if (me?.pn) myIds.add(me.pn);
  } catch (err) {
    console.error("לא הצלחתי לקבל LID:", err.message);
  }
  console.log("המזהים שלי:", [...myIds].join(", "));
  store.pruneOlderThan(config.keepDays ?? 30);
  const groups = store.watchedGroups();
  console.log(`הבוט פועל. קבוצות במעקב: ${groups.length ? groups.map((g) => g.name).join(", ") : "אין עדיין"}`);
  const lastRestart = store.getState().lastRestart;
  if (lastRestart) store.updateState((s) => delete s.lastRestart);
  await sendToMe(
    `הבוט פועל ✅\n` +
      (lastRestart ? `(חזרתי לבד אחרי ניתוק: ${lastRestart.reason})\n` : "") +
      (groups.length
        ? `קבוצות במעקב: ${groups.map((g) => g.name).join(", ")}`
        : `עוד אין קבוצות במעקב. כתוב כאן ${P}הוסף <שם הקבוצה>`) +
      `\nלרשימת פקודות: ${P}עזרה`
  );
  // the price questionnaire starts only with "!הגדרות" (it used to start by itself and swallow plain messages)
});

// ---------------------------------------------------------------------------
// Incoming / outgoing messages
// ---------------------------------------------------------------------------

client.on("vote_update", (vote) => {
  try {
    shopping.onVote(vote);
  } catch (err) {
    console.error("שגיאה בהצבעה:", err);
  }
});

client.on("message_create", async (msg) => {
  try {
    const body = (msg.body || "").trim();
    if (body.startsWith(BOT_MARK)) return; // our own replies

    const chatId = serialize(msg.id.remote);
    const isGroup = chatId.endsWith("@g.us");

    // 1) commands: only from me, only in my "message yourself" chat or in a group
    if (msg.fromMe && body.startsWith(P)) {
      const isSelfChat = !isGroup && (msg.from === msg.to || myIds.has(chatId) || (await isChatWithMyself(msg)));
      console.log(`פקודה: "${body}" | צ'אט: ${chatId} | עם עצמי: ${isSelfChat} | קבוצה: ${isGroup}`);
      if (isSelfChat || isGroup) {
        await handleCommand(body.slice(P.length).trim(), { isGroup, chatId, msg });
        return; // commands are not stored as group content
      }
    }

    // 1b) plain text in my own chat: an answer to the bot's last question
    if (msg.fromMe && !isGroup && body && (myIds.has(chatId) || (await isChatWithMyself(msg)))) {
      const f = activeFollowUp();
      if (f?.kind === "group") return answerGroupQuestion(f, body, { isGroup: false, chatId });
      if (shopping.wantsPlainText()) return shopping.plainText(body);
      if (f?.kind === "list") return correctLastList(f, body, { isGroup: false, chatId });
    }

    // 2) store messages of watched groups
    if (isGroup && store.isWatched(chatId)) {
      const saved = await storeMessage(chatId, msg);
      if (saved) await maybeAutoSummaryByCount(chatId);
    }
  } catch (err) {
    console.error("שגיאה בטיפול בהודעה:", err);
  }
});

async function isChatWithMyself(msg) {
  try {
    const chat = await msg.getChat();
    if (myIds.has(chat.id._serialized)) return true;
    const contact = await chat.getContact();
    if (contact?.isMe) {
      myIds.add(chat.id._serialized); // remember for next time
      return true;
    }
  } catch (err) {
    console.error("בדיקת צ'אט עצמי נכשלה:", err.message);
  }
  return false;
}

function serialize(id) {
  return typeof id === "object" && id !== null ? id._serialized : String(id);
}

async function storeMessage(groupId, msg) {
  const text = describeMessage(msg);
  if (!text) return false;
  return store.addMessage(groupId, {
    id: msg.id._serialized,
    ts: msg.timestamp * 1000,
    author: await authorName(msg),
    text,
  });
}

function describeMessage(msg) {
  const body = (msg.body || "").trim();
  switch (msg.type) {
    case "chat":
      return body;
    case "image":
      return body ? `[תמונה] ${body}` : "[תמונה]";
    case "video":
      return body ? `[סרטון] ${body}` : "[סרטון]";
    case "audio":
    case "ptt":
      return "[הודעה קולית]";
    case "sticker":
      return "[סטיקר]";
    case "document":
      return `[קובץ] ${body}`.trim();
    case "location":
      return "[מיקום]";
    case "vcard":
    case "multi_vcard":
      return "[איש קשר]";
    case "poll_creation":
      return `[סקר] ${msg.pollName || body}`;
    default:
      return body || null; // skip reactions, system notifications, deleted messages, ...
  }
}

const nameCache = new Map();
async function authorName(msg) {
  if (msg.fromMe) return "אני";
  const id = msg.author || msg.from;
  if (nameCache.has(id)) return nameCache.get(id);
  let name = msg._data?.notifyName || id.split("@")[0];
  try {
    const c = await msg.getContact();
    name = c.name || c.pushname || c.number || name;
  } catch {
    // keep fallback
  }
  nameCache.set(id, name);
  return name;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const HELP = `*פקודות* (כתוב אותן בצ'אט "הודעה לעצמי" שלך, או בתוך הקבוצה):

${P}הוסף <שם קבוצה> - להתחיל לעקוב אחרי קבוצה (בתוך קבוצה: ${P}הוסף בלבד)
${P}הסר <מספר או שם> - להפסיק לעקוב
${P}קבוצות - רשימת הקבוצות במעקב
${P}בחר <מספר או שם> - לבחור על איזו קבוצה הפקודות הבאות

${P}סכם - סיכום מאז הסיכום הקודם (או 24 השעות האחרונות)
${P}סכם היום / ${P}סכם 3 שעות / ${P}סכם 2 ימים / ${P}סכם 100 הודעות / ${P}סכם הכל
${P}סכם 5 שעות רק מה שקשור לטיול - אפשר להוסיף הוראה משלך אחרי הטווח
${P}סכם מאז חדש תעשה רשימה לפי קטגוריות - מההודעה האחרונה שיש בה "חדש" ועד הסוף
${P}סכם מאז 02.12 / ${P}סכם מאז אתמול / ${P}סכם מאז שישי - מתאריך או מיום מסוים

${P}משימות - המשימות הקבועות (למשל רשימת קניות כל שישי)
${P}משימה <שם> - להריץ משימה קבועה עכשיו (אפשר להוסיף: מאז 02.12)

${P}תזכור <הוראה> - הוראה קבועה לכל הפעמים הבאות, למשל: ${P}תזכור רווח אחד בין קטגוריות
${P}הוראות - ההוראות הקבועות (למחוק: ${P}הוראות מחק 1)

${P}שאל <שאלה> - שאלה על מה שנכתב, למשל: ${P}שאל מה החליטו לגבי שישי?
${P}<כל הוראה אחרת> - למשל: ${P}תכין רשימה של כל מי שאמר שהוא מגיע

${shopping.HELP}`;

let currentText = ""; // the command being handled, to re-run it after "which group?"

async function handleCommand(text, { isGroup, chatId, msg }) {
  currentText = text;
  // forgiving: typos, other spellings and the English keyboard reach the right command
  const resolved = resolveCommand(text);
  const { cmd, arg } = resolved;
  text = resolved.text;

  if (await shopping.handle(cmd, arg)) return;

  switch (cmd) {
    case "עזרה":
    case "help":
      return reply(HELP, chatId, isGroup);

    case "הוסף":
    case "add":
      return cmdAdd(arg, { isGroup, chatId, msg });

    case "הסר":
    case "remove":
      return cmdRemove(arg, { isGroup, chatId });

    case "קבוצות":
    case "groups":
      return reply(groupList(), chatId, isGroup);

    case "בחר":
    case "select": {
      const g = findWatched(arg);
      if (!g) return reply(`לא מצאתי קבוצה כזאת במעקב.\n\n${groupList()}`, chatId, isGroup);
      store.updateState((s) => {
        s.selectedGroupId = g.id;
        s.selectedAt = Date.now();
      });
      return reply(`נבחרה הקבוצה: *${g.name}* (ל-30 הדקות הקרובות)`, chatId, isGroup);
    }

    case "סכם":
    case "סיכום":
    case "summary":
    case "sum":
      return cmdSummary(arg, { isGroup, chatId });

    case "משימות":
    case "tasks": {
      const tasks = scheduledTasks();
      if (!tasks.length) return reply("אין משימות קבועות. מגדירים אותן ב-config.json תחת scheduled.", chatId, isGroup);
      return reply(
        "*משימות קבועות:*\n" +
          tasks.map((t) => `• ${t.name}: קבוצה "${t.group}", ${(t.days || ["כל יום"]).join(", ")} ב-${t.time}`).join("\n") +
          `\n\nלהריץ עכשיו: ${P}משימה <שם>`,
        chatId,
        isGroup
      );
    }

    case "משימה":
    case "task": {
      const tasks = [...scheduledTasks(), ...(config.scheduled || []).filter((t) => t.enabled === false)];
      // "!משימה רשימת קניות מאז 02.12": the text after the task name can set where to start
      const t =
        tasks.find((x) => x.name === arg) ||
        tasks.filter((x) => arg.startsWith(x.name)).sort((a, b) => b.name.length - a.name.length)[0] ||
        tasks.find((x) => arg && x.name.includes(arg));
      if (!t) return reply(`לא מצאתי משימה כזאת. לרשימה: ${P}משימות`, chatId, isGroup);
      const rest = arg.startsWith(t.name) ? arg.slice(t.name.length).trim() : "";
      const override = rest ? parseRange(rest) || (await understandRange(rest)) : null;
      if (rest && !override) {
        return reply(`לא הבנתי מאיפה להתחיל. למשל: ${P}משימה ${t.name} מאז 02.12  (או: מאז אתמול / מאז שישי / 7 ימים)`, chatId, isGroup);
      }
      return runTask(t, { range: override });
    }

    case "תזכור":
    case "remember":
      return addRule(arg, chatId, isGroup);

    case "הוראות":
    case "rules":
      return cmdRules(arg, chatId, isGroup);

    case "שאל":
    case "ask":
      if (!arg) return reply(`מה לשאול? למשל: ${P}שאל מי מגיע מחר?`, chatId, isGroup);
      return cmdAsk(arg, { isGroup, chatId });

    default:
      // Anything else is treated as a free-form instruction about the group.
      if (!text) return reply(HELP, chatId, isGroup);
      return freeRequest(text, { isGroup, chatId });
  }
}

async function cmdAdd(arg, { isGroup, chatId, msg }) {
  let chat;
  if (isGroup && !arg) {
    chat = await msg.getChat();
  } else {
    if (!arg) return reply(`כתוב את שם הקבוצה: ${P}הוסף <שם>`, chatId, isGroup);
    const chats = await client.getChats();
    // loose match: "קניות בום" finds "קניות בבום", spaces / emoji / repeated letters don't matter
    const matches = matchByName(chats.filter((c) => c.isGroup && c.name), arg);
    if (matches.length === 0) {
      return reply(`לא מצאתי קבוצה בשם "${arg}". נסה חלק אחר מהשם, כמו שהוא מופיע בוואטסאפ.`, chatId, isGroup);
    }
    if (matches.length > 1) {
      return reply(
        `מצאתי כמה קבוצות, איזו מהן? כתוב את השם כמו כאן:\n${matches.map((c) => `• ${c.name}`).join("\n")}`,
        chatId,
        isGroup
      );
    }
    chat = matches[0];
  }

  const id = chat.id._serialized;
  if (store.isWatched(id)) return reply(`כבר עוקב אחרי *${chat.name}*.`, chatId, isGroup);

  store.updateState((s) => {
    s.groups[id] = { name: chat.name, addedAt: Date.now(), lastSummaryAt: null };
    if (!s.selectedGroupId) s.selectedGroupId = id;
  });

  // Pull recent history so a summary works right away.
  let loaded = 0;
  try {
    const history = await chat.fetchMessages({ limit: 500 });
    for (const m of history) {
      if ((m.body || "").startsWith(BOT_MARK) || (m.fromMe && (m.body || "").startsWith(P))) continue;
      if (await storeMessage(id, m)) loaded++;
    }
  } catch (err) {
    console.error("לא הצלחתי לטעון היסטוריה:", err.message);
  }

  return reply(
    `מעכשיו עוקב אחרי *${chat.name}* ✅\nנטענו ${loaded} הודעות אחרונות.\nכתוב ${P}סכם כדי לקבל סיכום.`,
    chatId,
    isGroup
  );
}

async function cmdRemove(arg, { isGroup, chatId }) {
  const g = isGroup && !arg ? store.watchedGroups().find((x) => x.id === chatId) : findWatched(arg);
  if (!g) return reply(`לא מצאתי קבוצה כזאת במעקב.\n\n${groupList()}`, chatId, isGroup);
  store.updateState((s) => {
    delete s.groups[g.id];
    if (s.selectedGroupId === g.id) s.selectedGroupId = Object.keys(s.groups)[0] || null;
  });
  return reply(`הפסקתי לעקוב אחרי *${g.name}*.`, chatId, isGroup);
}

function groupList() {
  const groups = store.watchedGroups();
  if (!groups.length) return `אין קבוצות במעקב. הוסף עם ${P}הוסף <שם קבוצה>`;
  const sel = store.getState().selectedGroupId;
  return (
    "*קבוצות במעקב:*\n" +
    groups.map((g, i) => `${i + 1}. ${g.name}${g.id === sel ? "  ← נבחרה" : ""}`).join("\n")
  );
}

function findWatched(arg) {
  const groups = store.watchedGroups();
  if (!arg) return null;
  if (/^\d+$/.test(arg)) return groups[Number(arg) - 1] || null;
  return matchByName(groups, arg)[0] || null;
}

/** Which group a command refers to: the group it was written in, else the selected one. */
let forcedGroup = null; // set while re-running a request after "which group?" was answered

function targetGroup(isGroup, chatId) {
  if (isGroup) return store.watchedGroups().find((g) => g.id === chatId) || null;
  if (forcedGroup) return forcedGroup;
  const groups = store.watchedGroups();
  if (groups.length === 1) return groups[0];
  // "!בחר" holds for 30 minutes; otherwise the bot asks which group
  const st = store.getState();
  if (st.selectedAt && Date.now() - st.selectedAt < 30 * 60 * 1000) {
    return groups.find((g) => g.id === st.selectedGroupId) || null;
  }
  return null;
}

// --- Follow-ups: a plain reply (without "!") to the bot's last question ---------

const FOLLOW_UP_MS = 15 * 60 * 1000;

function activeFollowUp() {
  const f = store.getState().followUp;
  if (!f) return null;
  // a correction to a list must come within 5 minutes; an answer to "which group?" within 15
  if (Date.now() - f.at > (f.kind === "list" ? 5 * 60 * 1000 : FOLLOW_UP_MS)) {
    store.updateState((s) => delete s.followUp);
    return null;
  }
  return f;
}

function setFollowUp(f) {
  store.updateState((s) => (s.followUp = { ...f, at: Date.now() }));
}

/** Ask which group, and remember the request so a one-word answer runs it. */
function askWhichGroup(text, chatId, isGroup, candidates = store.watchedGroups()) {
  if (!candidates.length) return reply(`אין קבוצות במעקב. הוסף עם ${P}הוסף <שם קבוצה>`, chatId, isGroup);
  setFollowUp({ kind: "group", text, options: candidates.map((g) => g.id) });
  return reply(
    `באיזו קבוצה?\n${candidates.map((g, i) => `${i + 1}. ${g.name}`).join("\n")}\n(אפשר לענות במספר או בשם, בלי !)`,
    chatId,
    isGroup
  );
}

async function answerGroupQuestion(f, body, ctx) {
  const options = store.watchedGroups().filter((g) => f.options.includes(g.id));
  const n = body.trim().match(/^\d+$/) ? options[Number(body.trim()) - 1] : null;
  const g = n || matchByName(options, body)[0];
  if (!g) return reply(`לא הבנתי איזו קבוצה. ענה במספר: ${options.map((o, i) => `${i + 1}=${o.name}`).join(", ")}`, ctx.chatId, false);
  store.updateState((s) => delete s.followUp);
  forcedGroup = g;
  try {
    await handleCommand(f.text, { ...ctx, isGroup: false });
  } finally {
    forcedGroup = null;
  }
}

/** A plain message right after a list: a correction ("כן מ18.12 של גאגאו"). */
async function correctLastList(f, body, ctx) {
  const g = store.watchedGroups().find((x) => x.id === f.groupId);
  store.updateState((s) => delete s.followUp);
  forcedGroup = g || null;
  try {
    await handleCommand(`${f.text}\nתיקון של המשתמש לבקשה הזאת: ${body}`, { ...ctx, isGroup: false });
  } finally {
    forcedGroup = null;
  }
}

/**
 * Parse the start of a summary argument into a time/message range.
 * Returns { sinceTs?, lastN?, label, rest } or null when no range was given.
 */
function parseRange(arg) {
  const s = arg.trim();
  let m;
  const dated = parseDateStart(s);
  if (dated) return dated;
  if ((m = s.match(/^(מאז|from)\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*(.*)$/i))) {
    const word = m[2] || m[3] || m[4];
    return { fromWord: word, label: `מההודעה האחרונה עם "${word}"`, rest: m[5] };
  }
  if ((m = s.match(/^(הכל|הכול|all)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: 0, label: "כל ההודעות השמורות", rest: m[2] };
  }
  if ((m = s.match(/^(היום|today)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: startOfTodayTs(), label: "היום", rest: m[2] };
  }
  if ((m = s.match(/^(שעה|hour)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: Date.now() - 3600e3, label: "השעה האחרונה", rest: m[2] };
  }
  if ((m = s.match(/^(יום|day)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: Date.now() - 86400e3, label: "24 השעות האחרונות", rest: m[2] };
  }
  if ((m = s.match(/^(\d+)\s*(שעות|שעה|ש'?|h)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: Date.now() - Number(m[1]) * 3600e3, label: `${m[1]} השעות האחרונות`, rest: m[3] };
  }
  if ((m = s.match(/^(\d+)\s*(ימים|יום|י'?|d)(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: Date.now() - Number(m[1]) * 86400e3, label: `${m[1]} הימים האחרונים`, rest: m[3] };
  }
  if ((m = s.match(/^(\d+)\s*(הודעות|הודעה|m)?(?=\s|$)\s*(.*)$/i))) {
    return { lastN: Number(m[1]), label: `${m[1]} ההודעות האחרונות`, rest: m[3] };
  }
  // a date somewhere inside a free-text request: "תעשה רשימה מ-02.12"
  const inside = s.match(/(^|\s)((?:מאז|מתאריך|מ|from)\s*-?\s*(?:ה-?)?\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?)(?=\s|$|[,.!?])/i);
  if (inside) {
    const r = parseDateStart(inside[2]);
    if (r) return { ...r, rest: (s.slice(0, inside.index) + " " + s.slice(inside.index + inside[0].length)).trim() };
  }
  return null;
}

/**
 * Anything that is not a known command: Claude works out what is wanted
 * (summary/question, price comparison, run a task, help, settings) and the time range.
 */
async function freeRequest(text, { isGroup, chatId }) {
  const understood = await understandRequest(text);
  const { range, task } = understood;
  let { intent } = understood;
  // a price comparison only when prices are really asked for; "תעשה רשימה" is a list
  if (intent === "compare" && !/השוו|השווא|מחיר|זול|יקר|סניף|לחסוך|חיסכון|כמה עולה|עלות/.test(text)) {
    intent = /רשימ|קניות/.test(text) ? "list" : "summary";
  }
  // "בקבוצה של בום": the group named in the request (a person's name is not a group: ignored)
  let named = null;
  if (understood.group) {
    const found = matchByName(store.watchedGroups(), understood.group);
    if (found.length === 1) named = found[0];
    else if (found.length > 1 && !forcedGroup) return askWhichGroup(text, chatId, isGroup, found);
  }
  if (forcedGroup) named = forcedGroup;
  if (intent === "remember") return addRule(text, chatId, isGroup);
  if (intent === "help") return reply(HELP, chatId, isGroup);
  if (intent === "settings") return shopping.handle("הגדרות", "");
  if (intent === "compare") {
    const list = /[,\n]/.test(task || "") && (task || "").length > 15 ? task : ""; // a list written in the request
    return shopping.handle("השווה", list);
  }
  if (intent === "task" || intent === "list") {
    // a shopping list: works even when the weekly automatic list is off
    const g = named || targetGroup(isGroup, chatId);
    if (!g) return askWhichGroup(text, chatId, isGroup);
    return runTask(listTask(), { range, userText: text, group: g });
  }
  const group = named || targetGroup(isGroup, chatId);
  if (!group) return askWhichGroup(currentText, chatId, isGroup);
  if (range) {
    return runSummary(
      group,
      range,
      { instruction: exactly(text), title: "", findStart: intent === "list", listMode: intent === "list", userText: text },
      chatId,
      isGroup
    );
  }
  return cmdAsk(text, { isGroup, chatId, group });
}

async function understandRange(text) {
  return (await understandRequest(text)).range;
}

/**
 * Free-text start point ("מיום שבת האחרון", "מ-5.12 עד יום שני", "מההודעה עם חדש"):
 * a quick pattern first, then Claude for anything else. Returns a range or null.
 */
async function understandRequest(text) {
  const quick = parseRange(text);
  const none = (range = null) => ({ range, intent: "summary", task: range?.rest || text, group: null });
  const days = [];
  const today = startOfTodayTs();
  for (let i = 0; i < 21; i++) {
    const ts = today - i * 86400e3 + 12 * 3600e3;
    const p = localParts(new Date(ts));
    days.push(
      `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")} יום ${DAY_NAMES[p.weekday]}` +
        (i === 0 ? " (היום)" : i === 1 ? " (אתמול)" : "")
    );
  }
  let r;
  try {
    const hint = /[a-z]/i.test(text) && !/[\u0590-\u05FF]/.test(text) ? fromEnglishLayout(text) : "";
    r = await readTimeRange(text, { calendar: days.join("\n"), now: fmtLocal(Date.now()), hint }, config);
  } catch (err) {
    console.error("לא הצלחתי להבין את הבקשה:", err.message);
    return none(quick && quick.lastN === undefined ? quick : null);
  }
  console.log("הבנתי מהבקשה:", JSON.stringify(r));
  const out = (range) => ({ range, intent: r.intent, task: r.task, group: r.group || null });
  if (quick && quick.lastN === undefined) return out(quick);
  if (!r.hasRange) return out(null);
  if (r.fromWord && !r.start) return out({ fromWord: r.fromWord, label: `מההודעה האחרונה עם "${r.fromWord}"`, rest: r.task });
  const toTs = (v) => {
    const m = v && v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
    return m ? zonedTs(+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0) : undefined;
  };
  const sinceTs = toTs(r.start);
  if (sinceTs === undefined) return out(null);
  let untilTs = toTs(r.end);
  if (untilTs !== undefined && !/\d:\d/.test(r.end)) untilTs += 86400e3 - 1; // "עד 8.12" = until the end of that day
  const label = `מ-${fmtLocal(sinceTs).split(",")[0]}` + (untilTs !== undefined ? ` עד ${fmtLocal(untilTs).split(",")[0]}` : "");
  return out({ sinceTs, ...(untilTs !== undefined ? { untilTs } : {}), label, rest: r.task });
}

const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

/** "מאז 02.12", "מ-2/12/26 18:00", "מאז אתמול", "מאז שישי" -> { sinceTs, label, rest } */
function parseDateStart(s) {
  let m;
  const pre = "(?:(?:מאז|מתאריך|מ|from)\\s*-?\\s*(?:ה-?)?)";
  if ((m = s.match(new RegExp(`^${pre}?(\\d{1,2})[./](\\d{1,2})(?:[./](\\d{2,4}))?(?:\\s+(?:ב-?|בשעה\\s+)?(\\d{1,2}):(\\d{2}))?(?=\\s|$)\\s*(.*)$`, "i")))) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day < 1 || day > 31 || month < 1 || month > 12) return null;
    const now = localParts(new Date());
    let year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : now.year;
    const h = m[4] ? Number(m[4]) : 0;
    const min = m[5] ? Number(m[5]) : 0;
    let ts = zonedTs(year, month, day, h, min);
    if (!m[3] && ts > Date.now()) ts = zonedTs(--year, month, day, h, min); // "02.12" in January = last year
    const label = `מ-${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}` + (m[4] ? ` ${m[4]}:${m[5]}` : "");
    return { sinceTs: ts, label, rest: m[6] };
  }
  if ((m = s.match(/^(?:מאז\s+|מ-?)אתמול(?=\s|$)\s*(.*)$/i))) {
    return { sinceTs: startOfTodayTs() - 86400e3, label: "מאתמול", rest: m[1] };
  }
  if ((m = s.match(new RegExp(`^מאז\\s+(?:יום\\s+)?(${DAY_NAMES.join("|")})(?=\\s|$)\\s*(.*)$`)))) {
    const today = localParts(new Date()).weekday;
    const back = (today - DAY_NAMES.indexOf(m[1]) + 7) % 7 || 7; // the last one before today
    return { sinceTs: startOfTodayTs() - back * 86400e3, label: `מאז יום ${m[1]}`, rest: m[2] };
  }
  return null;
}

/** Year/month/day/weekday of a moment in the configured time zone. */
function localParts(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: config.timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value])
  );
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
  };
}

/** Timestamp of a local (config.timeZone) date and time. */
function zonedTs(year, month, day, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: config.timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(new Date(guess))
      .map((x) => [x.type, x.value])
  );
  const asLocal = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return guess - (asLocal - guess);
}

/** "05.12 21:14" */
function fmtLocal(ts) {
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: config.timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ts));
}

function startOfTodayTs() {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const secsSinceMidnight = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return now.getTime() - secsSinceMidnight * 1000;
}

function selectMessages(groupId, range) {
  let msgs = store.readMessages(groupId);
  if (range.sinceTs !== undefined) msgs = msgs.filter((m) => m.ts > range.sinceTs);
  if (range.untilTs !== undefined) msgs = msgs.filter((m) => m.ts <= range.untilTs);
  if (range.lastN !== undefined) msgs = msgs.slice(-range.lastN);
  if (range.fromWord) {
    // whole-word match, so "חדש" does not match "חדשה" or "חדשות"
    // (allowed: a prefix letter like "ב"/"ה" or "#": "#חדש", "החדש" is NOT matched on purpose)
    const esc = range.fromWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // the last letter may be repeated: "חדשששש" counts as "חדש"
    const last = range.fromWord.slice(-1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(^|[^\\p{L}\\p{N}])${esc}${last}*($|[^\\p{L}\\p{N}])`, "iu");
    let idx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (wordRe.test(msgs[i].text)) {
        idx = i;
        break;
      }
    }
    if (idx === -1 || (range.notBefore !== undefined && msgs[idx].ts <= range.notBefore)) {
      // the word is missing, or it is from before the previous list: start after the previous list
      if (range.notBefore !== undefined) {
        range.label = `מאז הרשימה הקודמת (לא מצאתי "${range.fromWord}" חדש)`;
        msgs = msgs.filter((m) => m.ts > range.notBefore);
      } else {
        range.notFound = true;
        return [];
      }
    } else {
      msgs = msgs.slice(idx); // from that message (inclusive) to the end
    }
  }
  const max = config.maxMessagesPerRequest ?? 1500;
  return msgs.slice(-max);
}

async function cmdSummary(arg, { isGroup, chatId }) {
  const group = targetGroup(isGroup, chatId);
  if (!group) return askWhichGroup(currentText, chatId, isGroup);

  let range = parseRange(arg) || (arg.trim() ? await understandRange(arg) : null);
  let extra = arg;
  if (range) {
    extra = range.rest;
  } else {
    const since = group.lastSummaryAt ?? Date.now() - 86400e3;
    range = {
      sinceTs: since,
      label: group.lastSummaryAt ? "מאז הסיכום הקודם" : "24 השעות האחרונות",
    };
  }

  await runSummary(group, range, { extra }, chatId, isGroup);
}

/**
 * @param {object} opts  { extra?: string, instruction?: string, title?: string }
 *   instruction replaces the default "summarize" instruction (used by scheduled tasks).
 */
async function runSummary(group, range, opts, chatId, isGroup) {
  const { extra = "", instruction: custom, title = "סיכום" } = opts || {};
  if (busy.has(group.id)) return reply("כבר עובד על סיכום לקבוצה הזאת, רגע...", chatId, isGroup);
  const msgs = selectMessages(group.id, range);
  if (range.notFound) {
    return reply(`לא מצאתי ב*${group.name}* הודעה עם המילה "${range.fromWord}".`, chatId, isGroup);
  }
  if (!msgs.length) return reply(`אין הודעות חדשות ב*${group.name}* (${range.label}).`, chatId, isGroup);

  busy.add(group.id);
  try {
    let startNote = "";
    if (opts?.findStart) {
      // a shopping list: start at the last "new list" marker inside the range
      try {
        const { startIndex, reason } = await findListStart(msgs, config, opts.userText || "");
        if (startIndex > 0) msgs.splice(0, startIndex);
        else if (startIndex < 0 && opts.fallbackSince) {
          const rest = msgs.filter((m) => m.ts > opts.fallbackSince);
          if (rest.length) msgs.splice(0, msgs.length, ...rest);
        }
        startNote = startIndex >= 0 ? `\nהתחלתי מ: ${fmtLocal(msgs[0].ts)} (${reason})` : "";
        console.log(`תחילת הרשימה: ${startIndex} (${reason}) -> ${fmtLocal(msgs[0].ts)}`);
      } catch (err) {
        console.error("לא הצלחתי למצוא את תחילת הרשימה:", err.message);
      }
    }
    const instruction =
      (custom || `סכם את ההודעות (${range.label}).`) +
      (extra ? ` דגש מיוחד: ${extra}` : "") +
      (opts?.listMode ? LIST_FORMAT : "") +
      rulesText();
    let answer = await askAboutMessages({ groupName: group.name, messages: msgs, instruction, config });
    if (opts?.listMode) {
      answer = cleanList(answer, wantsSpacing(opts.userText || ""));
      store.updateState((s) => {
        if (s.groups[group.id]) s.groups[group.id].lastSummaryAt = Date.now();
        s.lastShoppingList = answer; // "!השווה" compares this list
      });
      setFollowUp({ kind: "list", text: opts.userText || currentText, groupId: group.id });
      await reply(answer, chatId, isGroup);
      return answer;
    }
    store.updateState((s) => {
      if (s.groups[group.id]) s.groups[group.id].lastSummaryAt = Date.now();
    });
    const started = `החל מ-${fmtLocal(msgs[0].ts)}`;
    await reply(
      `*${title ? `${title} ` : ""}${group.name}* (${range.label}, ${started}, ${msgs.length} הודעות)${startNote}\n\n${answer}` +
        (opts?.footer || ""),
      chatId,
      isGroup
    );
    return answer;
  } catch (err) {
    console.error("שגיאה בסיכום:", err, err.cause);
    await reply(`משהו השתבש בסיכום: ${explainError(err)}`, chatId, isGroup);
  } finally {
    busy.delete(group.id);
  }
}

// How a shopping list is written: only the list, compact.
const LIST_FORMAT =
  "\n\nפורמט התשובה: רק הרשימה עצמה. כל קטגוריה בשורה אחת עם אימוג'י ושם (למשל: 🥬 ירקות ופירות), " +
  "ומיד מתחתיה המוצרים, כל מוצר בשורה שמתחילה ב-\"• \". בלי שורות ריקות בכלל, בלי כותרת, בלי הקדמה, " +
  "בלי הסברים או הערות ובלי סיכום בסוף. מוצר לא ברור: בקטגוריה \"❓ לבדוק\". " +
  "קטגוריות: ירקות ופירות, חלב וביצים, בשר ודגים, לחם ומאפים, מזווה ושימורים, קפואים, שתייה, ניקיון והיגיינה, שונות (רק כאלה שיש בהן מוצרים).";

/** Keep only the list: category lines and "•" lines, no blank lines, nothing before or after. */
function cleanList(text, spacing = false) {
  const lines = String(text || "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, "").replace(/^\s*[-*]\s+/, "• "))
    .filter((l) => l.trim());
  const isItem = (l) => /^\s*•/.test(l);
  const first = lines.findIndex(isItem);
  if (first === -1) return lines.join("\n");
  let last = lines.length - 1;
  while (last > first && !isItem(lines[last])) last--;
  const start = first > 0 && lines[first - 1].length <= 40 ? first - 1 : first; // the first category line
  const out = lines.slice(start, last + 1).map((l) => (isItem(l) ? l.trim() : l.replace(/\*/g, "").trim()));
  // one empty line before each category except the first, when asked for
  return out.map((l, i) => (spacing && i > 0 && !isItem(l) ? `\n${l}` : l)).join("\n");
}

// --- Standing instructions the user gives in WhatsApp ("!תזכור ...", "!מעכשיו ...") ---

function rules() {
  return store.getState().rules || [];
}

function rulesText() {
  const r = rules();
  if (!r.length) return "";
  return (
    "\n\nהוראות קבועות שהמשתמש נתן (תמיד לקיים, והן גוברות על הוראות הפורמט למעלה):\n" +
    r.map((x, i) => `${i + 1}. ${x.text}`).join("\n")
  );
}

/** Blank line between categories? The latest instruction about it wins (standing rules, then this request). */
function wantsSpacing(requestText) {
  let on = false;
  for (const t of [...rules().map((x) => x.text), requestText]) {
    if (/(בלי|ללא|לא|תוריד|בלי\s+ה)\s*(רווח|רווחים|שורה ריקה|שורות ריקות|מרווח)/.test(t)) on = false;
    else if (/(רווח|שורה ריקה|שורות ריקות|מרווח)/.test(t)) on = true;
  }
  return on;
}

async function addRule(text, chatId, isGroup) {
  const t = String(text || "").replace(/^(מעכשיו|תזכור|זכור)\s*/, "").trim();
  if (!t) return reply(`כתוב מה לזכור, למשל: ${P}תזכור רווח אחד בין קטגוריות`, chatId, isGroup);
  store.updateState((s) => (s.rules = [...(s.rules || []), { text: t, at: Date.now() }]));
  return reply(`רשמתי, מעכשיו תמיד: ${t}\nכל ההוראות: ${P}הוראות`, chatId, isGroup);
}

async function cmdRules(arg, chatId, isGroup) {
  const m = String(arg || "").match(/^(מחק|תמחק|הסר|בטל)\s*(.*)$/);
  if (m) {
    const which = m[2].trim();
    if (/^(הכל|הכול)$/.test(which)) {
      store.updateState((s) => (s.rules = []));
      return reply("מחקתי את כל ההוראות.", chatId, isGroup);
    }
    const n = Number(which);
    const r = [...rules()];
    if (!n || n < 1 || n > r.length) return reply(`איזו? כתוב מספר, למשל: ${P}הוראות מחק 1`, chatId, isGroup);
    store.updateState((s) => s.rules.splice(n - 1, 1));
    return reply(`מחקתי: ${r[n - 1].text}`, chatId, isGroup);
  }
  const r = rules();
  if (!r.length) return reply(`אין הוראות קבועות. להוסיף: ${P}תזכור <הוראה>`, chatId, isGroup);
  return reply(
    `*ההוראות הקבועות:*\n${r.map((x, i) => `${i + 1}. ${x.text}`).join("\n")}\n\nלמחוק: ${P}הוראות מחק <מספר>`,
    chatId,
    isGroup
  );
}

async function cmdAsk(question, { isGroup, chatId, group: named = null }) {
  const group = named || targetGroup(isGroup, chatId);
  if (!group) return askWhichGroup(currentText, chatId, isGroup);
  const msgs = selectMessages(group.id, { sinceTs: 0 });
  if (!msgs.length) return reply(`אין עדיין הודעות שמורות מ*${group.name}*.`, chatId, isGroup);
  try {
    const answer = await askAboutMessages({ groupName: group.name, messages: msgs, instruction: question + rulesText(), config });
    await reply(`*${group.name}*\n\n${answer}`, chatId, isGroup);
  } catch (err) {
    console.error("שגיאה בשאלה:", err, err.cause);
    await reply(`משהו השתבש: ${explainError(err)}`, chatId, isGroup);
  }
}

function noGroupText() {
  const groups = store.watchedGroups();
  if (!groups.length) return `אין קבוצות במעקב. הוסף עם ${P}הוסף <שם קבוצה>`;
  return `על איזו קבוצה? בחר עם ${P}בחר <מספר>\n\n${groupList()}`;
}

// ---------------------------------------------------------------------------
// Automatic summaries (optional, see config.json -> autoSummary)
// ---------------------------------------------------------------------------

async function maybeAutoSummaryByCount(groupId) {
  const every = config.autoSummary?.everyMessages || 0;
  if (!every || busy.has(groupId)) return;
  const g = store.watchedGroups().find((x) => x.id === groupId);
  const since = g.lastSummaryAt ?? g.addedAt;
  if (store.countMessagesSince(groupId, since) >= every) {
    await runSummary(g, { sinceTs: since, label: `${every} הודעות חדשות` }, {}, myId, false);
  }
}

function localDateAndTime() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

setInterval(async () => {
  const at = config.autoSummary?.dailyAt;
  if (!at || !myId) return;
  const { date, time } = localDateAndTime();
  if (time < at || store.getState().lastDailySummaryDate === date) return;
  store.updateState((s) => (s.lastDailySummaryDate = date));
  for (const g of store.watchedGroups()) {
    const since = g.lastSummaryAt ?? Date.now() - 86400e3;
    if (store.countMessagesSince(g.id, since) === 0) continue;
    await runSummary(g, { sinceTs: since, label: "סיכום יומי" }, {}, myId, false);
  }
}, 60 * 1000);

// ---------------------------------------------------------------------------
// Scheduled tasks (config.json -> scheduled): e.g. a shopping list every Friday
// ---------------------------------------------------------------------------

const HEB_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

function localWeekday() {
  const en = new Intl.DateTimeFormat("en-US", { timeZone: config.timeZone, weekday: "short" }).format(new Date());
  return HEB_DAYS[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(en)];
}

function scheduledTasks() {
  // the task from the setup questionnaire replaces a config.json task with the same name
  const own = shopping.profileTask();
  const tasks = (config.scheduled || []).filter((t) => !own || t.name !== own.name);
  if (own) tasks.push(own);
  return tasks.filter((t) => t.enabled !== false || t === own); // a task without a schedule can still run by hand
}

function taskIsDueToday(task) {
  const days = task.days || ["כל יום"];
  return days.includes("כל יום") || days.some((d) => d.replace(/^יום\s*/, "") === localWeekday());
}

/** The user's own words as the instruction: do exactly this, nothing more. */
function exactly(text) {
  return (
    `הבקשה של המשתמש, במילים שלו: "${text}"\n` +
    "עשה בדיוק את מה שהוא ביקש, לא פחות ולא יותר. אל תוסיף דברים שלא ביקש (למשל השוואת מחירים, הערות או הצעות)."
  );
}

async function runTask(task, { range: override, scheduled = false, userText = "", group = null } = {}) {
  const g = group || matchByName(store.watchedGroups(), task.group)[0];
  if (!g) {
    return sendToMe(
      `לא הצלחתי להריץ את המשימה "${task.name}": הקבוצה "${task.group}" לא במעקב.\n` +
        `הוסף אותה עם ${P}הוסף ${task.group}`
    );
  }
  const prev = previousTaskRun(task);
  let range;
  if (override) {
    range = override;
  } else if (task.from) {
    // The last 3 weeks; Claude finds the last "new list" marker in any spelling,
    // by anyone ("חדש", "חדשששש", "רשימה חדשה"...). No marker: since the previous list.
    range = { sinceTs: Date.now() - 21 * 86400e3, label: "3 השבועות האחרונים" };
  } else {
    range = (task.range && parseRange(task.range)) || {
      sinceTs: prev ?? Date.now() - 7 * 86400e3,
      label: prev ? "מאז הרשימה הקודמת" : "7 הימים האחרונים",
    };
  }
  const instruction =
    (task.instruction || "") +
    "\nההודעות שקיבלת כבר מתחילות בתחילת הרשימה הנוכחית: השתמש בכולן, ואל תכניס מוצרים מרשימות קודמות." +
    (userText ? `\n\n${exactly(userText)}\nאם הבקשה סותרת את ההוראות למעלה, הבקשה קובעת.` : "");
  // price comparison never starts by itself unless config.json has "autoCompare": true
  const willCompare = task.compare && scheduled && config.autoCompare === true;
  const list = await runSummary(
    g,
    range,
    {
      instruction,
      title: task.name,
      findStart: true,
      listMode: true,
      fallbackSince: override ? undefined : prev ?? undefined,
      userText,
    },
    myId,
    false
  );
  if (scheduled && typeof list === "string") {
    store.updateState((s) => {
      s.taskLastRunTs = { ...(s.taskLastRunTs || {}), [task.name]: Date.now() };
    });
  }
  if (willCompare && typeof list === "string") await shopping.compareList(list); // only the weekly run compares by itself
}

/** The shopping-list task (from the questionnaire or config.json), even if its schedule is off. */
function listTask() {
  return (
    shopping.profileTask() ||
    (config.scheduled || []).find((t) => t.from || t.compare) || {
      name: "רשימת קניות",
      from: "חדש",
      instruction: "זו קבוצה של רשימת הקניות של המשפחה. הכן רשימת קניות אחת מסודרת לפי קטגוריות. אחד כפילויות, שמור כמויות, משקלים, מותגים ואחוזי שומן, הסר מה שנכתב שכבר נקנה, ואל תוסיף מוצרים שלא נכתבו.",
    }
  );
}

/** When the scheduled run of this task last made a list (null if never). */
function previousTaskRun(task) {
  const st = store.getState();
  const ts = st.taskLastRunTs?.[task.name];
  if (ts) return ts;
  const day = st.taskLastRun?.[task.name]; // older versions kept only the date
  if (!day || day === localDateAndTime().date) return null; // today's mark is the run happening now
  const [y, mo, d] = day.split("-").map(Number);
  const [h, mi] = (task.time || "09:00").split(":").map(Number);
  return zonedTs(y, mo, d, h, mi);
}

setInterval(async () => {
  if (!myId || config.autoList === false) return; // automatic lists are off ("autoList": false in config.json)
  const { date, time } = localDateAndTime();
  for (const task of scheduledTasks()) {
    if (task.enabled === false || !task.time || time < task.time || !taskIsDueToday(task)) continue;
    const last = store.getState().taskLastRun?.[task.name];
    if (last === date) continue;
    store.updateState((s) => {
      s.taskLastRun = { ...(s.taskLastRun || {}), [task.name]: date };
    });
    try {
      await runTask(task, { scheduled: true });
    } catch (err) {
      console.error(`שגיאה במשימה ${task.name}:`, err);
    }
  }
}, 60 * 1000);

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** Reply to a command: to my own chat by default, or inside the group if configured. */
async function reply(text, chatId, isGroup) {
  if (isGroup && config.replyIn === "group") return send(chatId, text);
  return sendToMe(text);
}

function sendToMe(text) {
  return send(myId, text);
}

async function send(to, text) {
  const full = `${BOT_MARK} ${text}`;
  const CHUNK = 60000;
  for (let i = 0; i < full.length; i += CHUNK) {
    await client.sendMessage(to, full.slice(i, i + CHUNK));
  }
}

// ---------------------------------------------------------------------------

process.on("SIGINT", async () => {
  console.log("\nסוגר...");
  updateJarvisNote(config, "כבוי (נסגר ידנית)");
  try {
    await client.destroy();
  } finally {
    process.exit(0);
  }
});

updateJarvisNote(config, "מתחבר לוואטסאפ...");
cleanupStaleChrome();
client.initialize().catch((err) => {
  console.error("הפעלת וואטסאפ נכשלה:", err);
  restartBot(`הפעלת וואטסאפ נכשלה: ${err.message}`);
});
