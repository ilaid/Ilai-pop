// WhatsApp summary bot.
// Connects to your WhatsApp as a linked device (like WhatsApp Web), keeps the
// messages of the groups you choose, and answers your commands with Claude.
// Only YOUR messages can give it commands; nobody else in the group can.
import "dotenv/config";
import fs from "node:fs";
import qrcode from "qrcode-terminal";
import wweb from "whatsapp-web.js";
import * as store from "./store.js";
import { askAboutMessages, explainError } from "./ai.js";
import { createShopping } from "./shopping.js";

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
    return store.watchedGroups().find((g) => g.name === name) || store.watchedGroups().find((g) => g.name.includes(name)) || null;
  },
});

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

client.on("qr", (qr) => {
  console.log("\nסרוק את הקוד עם וואטסאפ: הגדרות ← מכשירים מקושרים ← קישור מכשיר\n");
  qrcode.generate(qr, { small: true });
});

client.on("authenticated", () => console.log("מחובר לוואטסאפ."));
client.on("auth_failure", (m) => console.error("החיבור נכשל:", m));
client.on("disconnected", (reason) => {
  console.error("נותק מוואטסאפ:", reason);
  process.exit(1); // pm2 will restart it
});

client.on("ready", async () => {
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
  await sendToMe(
    `הבוט פועל ✅\n` +
      (groups.length
        ? `קבוצות במעקב: ${groups.map((g) => g.name).join(", ")}`
        : `עוד אין קבוצות במעקב. כתוב כאן ${P}הוסף <שם הקבוצה>`) +
      `\nלרשימת פקודות: ${P}עזרה`
  );
  if (shopping.needsOnboarding()) await shopping.startWizard();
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

    // 1b) answers to the setup questionnaire or to the price questions: plain text in my own chat
    if (msg.fromMe && !isGroup && body && shopping.wantsPlainText()) {
      if (myIds.has(chatId) || (await isChatWithMyself(msg))) return shopping.plainText(body);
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

${P}משימות - המשימות הקבועות (למשל רשימת קניות כל שישי)
${P}משימה <שם> - להריץ משימה קבועה עכשיו

${P}שאל <שאלה> - שאלה על מה שנכתב, למשל: ${P}שאל מה החליטו לגבי שישי?
${P}<כל הוראה אחרת> - למשל: ${P}תכין רשימה של כל מי שאמר שהוא מגיע

${shopping.HELP}`;

async function handleCommand(text, { isGroup, chatId, msg }) {
  const [rawCmd, ...rest] = text.split(/\s+/);
  const cmd = (rawCmd || "").toLowerCase();
  const arg = rest.join(" ").trim();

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
      store.updateState((s) => (s.selectedGroupId = g.id));
      return reply(`נבחרה הקבוצה: *${g.name}*`, chatId, isGroup);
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
      const tasks = scheduledTasks();
      const t = tasks.find((x) => x.name === arg) || tasks.find((x) => arg && x.name.includes(arg));
      if (!t) return reply(`לא מצאתי משימה כזאת. לרשימה: ${P}משימות`, chatId, isGroup);
      return runTask(t);
    }

    case "שאל":
    case "ask":
      if (!arg) return reply(`מה לשאול? למשל: ${P}שאל מי מגיע מחר?`, chatId, isGroup);
      return cmdAsk(arg, { isGroup, chatId });

    default:
      // Anything else is treated as a free-form instruction about the group.
      if (!text) return reply(HELP, chatId, isGroup);
      return cmdAsk(text, { isGroup, chatId });
  }
}

async function cmdAdd(arg, { isGroup, chatId, msg }) {
  let chat;
  if (isGroup && !arg) {
    chat = await msg.getChat();
  } else {
    if (!arg) return reply(`כתוב את שם הקבוצה: ${P}הוסף <שם>`, chatId, isGroup);
    const chats = await client.getChats();
    const matches = chats.filter((c) => c.isGroup && c.name?.includes(arg));
    if (matches.length === 0) return reply(`לא מצאתי קבוצה ששמה מכיל "${arg}".`, chatId, isGroup);
    if (matches.length > 1) {
      const exact = matches.find((c) => c.name === arg);
      if (!exact) {
        return reply(
          `מצאתי כמה קבוצות, תהיה יותר מדויק:\n${matches.map((c) => `• ${c.name}`).join("\n")}`,
          chatId,
          isGroup
        );
      }
      chat = exact;
    } else {
      chat = matches[0];
    }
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
  return groups.find((g) => g.name === arg) || groups.find((g) => g.name.includes(arg)) || null;
}

/** Which group a command refers to: the group it was written in, else the selected one. */
function targetGroup(isGroup, chatId) {
  if (isGroup) return store.watchedGroups().find((g) => g.id === chatId) || null;
  const groups = store.watchedGroups();
  if (groups.length === 1) return groups[0];
  const sel = store.getState().selectedGroupId;
  return groups.find((g) => g.id === sel) || null;
}

/**
 * Parse the start of a summary argument into a time/message range.
 * Returns { sinceTs?, lastN?, label, rest } or null when no range was given.
 */
function parseRange(arg) {
  const s = arg.trim();
  let m;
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
  return null;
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
  if (range.lastN !== undefined) msgs = msgs.slice(-range.lastN);
  if (range.fromWord) {
    // whole-word match, so "חדש" does not match "חדשה" or "חדשות"
    const esc = range.fromWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "iu");
    let idx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (wordRe.test(msgs[i].text)) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      range.notFound = true;
      return [];
    }
    msgs = msgs.slice(idx); // from that message (inclusive) to the end
  }
  const max = config.maxMessagesPerRequest ?? 1500;
  return msgs.slice(-max);
}

async function cmdSummary(arg, { isGroup, chatId }) {
  const group = targetGroup(isGroup, chatId);
  if (!group) return reply(noGroupText(), chatId, isGroup);

  let range = parseRange(arg);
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
    const instruction =
      (custom || `סכם את ההודעות (${range.label}).`) + (extra ? ` דגש מיוחד: ${extra}` : "");
    const answer = await askAboutMessages({ groupName: group.name, messages: msgs, instruction, config });
    store.updateState((s) => {
      if (s.groups[group.id]) s.groups[group.id].lastSummaryAt = Date.now();
    });
    await reply(`*${title} ${group.name}* (${range.label}, ${msgs.length} הודעות)\n\n${answer}`, chatId, isGroup);
    return answer;
  } catch (err) {
    console.error("שגיאה בסיכום:", err, err.cause);
    await reply(`משהו השתבש בסיכום: ${explainError(err)}`, chatId, isGroup);
  } finally {
    busy.delete(group.id);
  }
}

async function cmdAsk(question, { isGroup, chatId }) {
  const group = targetGroup(isGroup, chatId);
  if (!group) return reply(noGroupText(), chatId, isGroup);
  const msgs = selectMessages(group.id, { sinceTs: 0 });
  if (!msgs.length) return reply(`אין עדיין הודעות שמורות מ*${group.name}*.`, chatId, isGroup);
  try {
    const answer = await askAboutMessages({ groupName: group.name, messages: msgs, instruction: question, config });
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

async function runTask(task) {
  const g = store.watchedGroups().find((x) => x.name === task.group) ||
    store.watchedGroups().find((x) => x.name.includes(task.group));
  if (!g) {
    return sendToMe(
      `לא הצלחתי להריץ את המשימה "${task.name}": הקבוצה "${task.group}" לא במעקב.\n` +
        `הוסף אותה עם ${P}הוסף ${task.group}`
    );
  }
  let range;
  if (task.from) {
    range = { fromWord: task.from, label: `מההודעה האחרונה עם "${task.from}"` };
  } else {
    range = (task.range && parseRange(task.range)) || {
      sinceTs: g.lastSummaryAt ?? Date.now() - 7 * 86400e3,
      label: "מאז הפעם הקודמת",
    };
  }
  const list = await runSummary(g, range, { instruction: task.instruction, title: task.name }, myId, false);
  if (task.compare && typeof list === "string") await shopping.compareList(list);
}

setInterval(async () => {
  if (!myId) return;
  const { date, time } = localDateAndTime();
  for (const task of scheduledTasks()) {
    if (task.enabled === false || !task.time || time < task.time || !taskIsDueToday(task)) continue;
    const last = store.getState().taskLastRun?.[task.name];
    if (last === date) continue;
    store.updateState((s) => {
      s.taskLastRun = { ...(s.taskLastRun || {}), [task.name]: date };
    });
    try {
      await runTask(task);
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
  try {
    await client.destroy();
  } finally {
    process.exit(0);
  }
});

client.initialize();
