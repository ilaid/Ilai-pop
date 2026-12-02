// Local storage: which groups are watched, and the messages seen in them.
// Everything lives in ./data as plain JSON so it is easy to inspect or delete.
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.resolve("data");
const MSG_DIR = path.join(DATA_DIR, "messages");
const STATE_FILE = path.join(DATA_DIR, "state.json");

fs.mkdirSync(MSG_DIR, { recursive: true });

// ---------- state (watched groups, selected group, last summary times) ----------

const defaultState = {
  groups: {}, // groupId -> { name, addedAt, lastSummaryAt }
  selectedGroupId: null,
  lastDailySummaryDate: null,
};

let state = loadState();

function loadState() {
  try {
    return { ...defaultState, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) };
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

export function getState() {
  return state;
}

export function updateState(mutator) {
  mutator(state);
  saveState();
}

export function isWatched(groupId) {
  return Boolean(state.groups[groupId]);
}

export function watchedGroups() {
  return Object.entries(state.groups).map(([id, g]) => ({ id, ...g }));
}

// ---------- messages (one JSON-lines file per group) ----------

function msgFile(groupId) {
  return path.join(MSG_DIR, groupId.replace(/[^\w.-]/g, "_") + ".jsonl");
}

const seenIds = new Map(); // groupId -> Set of message ids (dedupe)

function seenSet(groupId) {
  if (!seenIds.has(groupId)) {
    seenIds.set(groupId, new Set(readMessages(groupId).map((m) => m.id)));
  }
  return seenIds.get(groupId);
}

/** Append a message ({id, ts, author, text}) if it has not been stored yet. */
export function addMessage(groupId, message) {
  const seen = seenSet(groupId);
  if (seen.has(message.id)) return false;
  seen.add(message.id);
  fs.appendFileSync(msgFile(groupId), JSON.stringify(message) + "\n");
  return true;
}

/** All stored messages for a group, oldest first. */
export function readMessages(groupId) {
  let raw;
  try {
    raw = fs.readFileSync(msgFile(groupId), "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // skip a half-written line
    }
  }
  return out.sort((a, b) => a.ts - b.ts);
}

export function countMessagesSince(groupId, sinceTs) {
  return readMessages(groupId).filter((m) => m.ts > sinceTs).length;
}

/** Delete messages older than `days` days, to keep the files small. */
export function pruneOlderThan(days) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  for (const file of fs.readdirSync(MSG_DIR)) {
    const full = path.join(MSG_DIR, file);
    const kept = fs
      .readFileSync(full, "utf8")
      .split("\n")
      .filter((line) => {
        if (!line.trim()) return false;
        try {
          return JSON.parse(line).ts >= cutoff;
        } catch {
          return false;
        }
      });
    fs.writeFileSync(full, kept.length ? kept.join("\n") + "\n" : "");
  }
  seenIds.clear();
}
