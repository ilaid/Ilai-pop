// Connection health helpers: clean up a Chrome left over from a crashed run,
// and keep one status line about the bot in the "Jarvis connections" note.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const AUTH_DIR = path.resolve(".wwebjs_auth");

/**
 * A Chrome left running by a previous (crashed) run keeps the WhatsApp profile
 * locked, and the new run then hangs without connecting. Kill it and remove
 * the stale lock files before starting.
 */
export function cleanupStaleChrome() {
  try {
    execSync(`pkill -f ${JSON.stringify(AUTH_DIR)}`, { stdio: "ignore" });
    console.log("סגרתי Chrome ישן שנשאר מהריצה הקודמת.");
  } catch {
    // nothing was running
  }
  for (const dir of [path.join(AUTH_DIR, "session"), AUTH_DIR]) {
    for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
      try {
        fs.rmSync(path.join(dir, f), { force: true });
      } catch {
        // ignore
      }
    }
  }
}

const NOTE_TITLE = "# החיבורים של ג'ארוויס";
const LINE_KEY = "- wa-bot:";

function notePath(config) {
  const p = process.env.JARVIS_NOTE || config.jarvisNote || "data/jarvis-connections.md";
  return path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));
}

let lastStatus = null;

/**
 * Update (or add) the single "wa-bot" line in the Jarvis connections note.
 * Other lines in the note are left untouched. Writes only when the status changes.
 */
export function updateJarvisNote(config, status) {
  if (status === lastStatus) return;
  lastStatus = status;
  const file = notePath(config);
  const when = new Intl.DateTimeFormat("he-IL", {
    timeZone: config.timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  const line = `${LINE_KEY} ${status} (עודכן ${when})`;
  try {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      text = `${NOTE_TITLE}\n\n`;
    }
    const lines = text.split("\n");
    const i = lines.findIndex((l) => l.startsWith(LINE_KEY));
    if (i >= 0) lines[i] = line;
    else {
      while (lines.length && lines[lines.length - 1] === "") lines.pop();
      lines.push(line, "");
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, lines.join("\n"));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error("לא הצלחתי לעדכן את פתק החיבורים:", err.message);
  }
}
