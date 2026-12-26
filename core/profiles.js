/**
 * Multiple Learner Profiles Manager (Student Page)
 * Isolates attempts, Unseen / Missed Before pools, competition scores, and timed accuracy
 * strictly per profile: Profile -> Level -> Subject -> Book -> Lesson -> Item number.
 */

import {
  ACTIVE_PROFILE_KEY,
  PROFILES_STORE_KEY,
  readJsonStorage,
  writeJsonStorage
} from "./storage.js";

export const PROFILE_COLORS = Object.freeze([
  "#2563eb",
  "#16a34a",
  "#ea580c",
  "#9333ea",
  "#db2777",
  "#0891b2",
  "#ca8a04",
  "#475569"
]);

export const PROFILE_ICONS = Object.freeze(["📘", "🌟", "🦉", "🚀", "🐼", "🎨", "🏆", "🌱"]);

function createUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `prof-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyStats() {
  return {
    items: {},
    sessions: []
  };
}

function normalizeProfile(raw) {
  return {
    id: String(raw?.id || createUuid()),
    nickname: String(raw?.nickname || "Learner").trim() || "Learner",
    color: PROFILE_COLORS.includes(raw?.color) ? raw.color : PROFILE_COLORS[0],
    icon: PROFILE_ICONS.includes(raw?.icon) ? raw.icon : PROFILE_ICONS[0],
    defaultLevelId: String(raw?.defaultLevelId || "").trim(),
    createdAt: raw?.createdAt || new Date().toISOString(),
    stats: {
      items: raw?.stats?.items && typeof raw.stats.items === "object" ? raw.stats.items : {},
      sessions: Array.isArray(raw?.stats?.sessions) ? raw.stats.sessions : []
    }
  };
}

function ensureStore() {
  let list = readJsonStorage(PROFILES_STORE_KEY, null);
  if (!Array.isArray(list) || list.length === 0) {
    const starter = normalizeProfile({
      id: "profile-default",
      nickname: "Learner 1",
      color: PROFILE_COLORS[0],
      icon: PROFILE_ICONS[0],
      defaultLevelId: ""
    });
    list = [starter];
    writeJsonStorage(PROFILES_STORE_KEY, list);
    try {
      localStorage.setItem(ACTIVE_PROFILE_KEY, starter.id);
    } catch {
      // Ignore storage failure
    }
  } else {
    list = list.map(normalizeProfile);
  }
  return list;
}

function saveStore(profiles) {
  writeJsonStorage(PROFILES_STORE_KEY, profiles);
}

export function buildItemStatKey(meta, itemNumber) {
  const level = String(meta?.levelId || meta?.level || "general").trim();
  const subject = String(meta?.subjectId || meta?.subject || "general").trim();
  const book = String(meta?.bookId || meta?.book || "general").trim();
  const lesson = String(meta?.lessonId || meta?.lessonTitle || "lesson").trim();
  const num = String(itemNumber || 1).trim();
  return `${level}::${subject}::${book}::${lesson}::${num}`;
}

export function listProfiles() {
  return ensureStore();
}

export function getActiveProfileId() {
  const profiles = ensureStore();
  let activeId = "";
  try {
    activeId = localStorage.getItem(ACTIVE_PROFILE_KEY) || "";
  } catch {
    activeId = "";
  }
  const found = profiles.find((p) => p.id === activeId);
  if (found) return found.id;
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, profiles[0].id);
  } catch {
    // Ignore storage failure
  }
  return profiles[0].id;
}

export function getActiveProfile() {
  const profiles = ensureStore();
  const activeId = getActiveProfileId();
  return profiles.find((p) => p.id === activeId) || profiles[0];
}

export function switchActiveProfile(profileId) {
  const profiles = ensureStore();
  const target = profiles.find((p) => p.id === profileId);
  if (!target) return getActiveProfile();
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, target.id);
  } catch {
    // Ignore storage failure
  }
  return target;
}

export function createProfile({ nickname, color, icon, defaultLevelId = "" }) {
  const profiles = ensureStore();
  const created = normalizeProfile({
    id: createUuid(),
    nickname: String(nickname || "New Learner").trim() || "New Learner",
    color,
    icon,
    defaultLevelId,
    stats: createEmptyStats()
  });
  profiles.push(created);
  saveStore(profiles);
  switchActiveProfile(created.id);
  return created;
}

export function updateProfile(profileId, patch) {
  const profiles = ensureStore();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx === -1) return null;
  const current = profiles[idx];
  profiles[idx] = normalizeProfile({
    ...current,
    nickname: patch?.nickname !== undefined ? String(patch.nickname).trim() || current.nickname : current.nickname,
    color: patch?.color || current.color,
    icon: patch?.icon || current.icon,
    defaultLevelId: patch?.defaultLevelId !== undefined ? String(patch.defaultLevelId) : current.defaultLevelId
  });
  saveStore(profiles);
  return profiles[idx];
}

export function resetProfileHistory(profileId) {
  const profiles = ensureStore();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx === -1) return null;
  profiles[idx] = {
    ...profiles[idx],
    stats: createEmptyStats()
  };
  saveStore(profiles);
  return profiles[idx];
}

export function deleteProfile(profileId) {
  const profiles = ensureStore();
  if (profiles.length <= 1) {
    throw new Error("At least one learner profile must remain on this device.");
  }
  const filtered = profiles.filter((p) => p.id !== profileId);
  saveStore(filtered);
  if (getActiveProfileId() === profileId) {
    switchActiveProfile(filtered[0].id);
  }
  return filtered;
}

/**
 * Records a completed quiz session and updates per-item Unseen / Missed Before / Timed pools.
 */
export function recordProfileQuizResults(profileId, sessionSummary, itemResults) {
  const profiles = ensureStore();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx === -1) return null;

  const profile = profiles[idx];
  const itemsMap = { ...(profile.stats.items || {}) };

  for (const entry of itemResults) {
    const key = entry.statKey || buildItemStatKey(entry.lessonMeta, entry.itemNumber);
    const prev = itemsMap[key] || {
      attempts: 0,
      correctCount: 0,
      missedCount: 0,
      lastResult: "unseen",
      timedAttempts: 0,
      timedCorrect: 0,
      level: entry.lessonMeta?.level || "",
      subject: entry.lessonMeta?.subject || "",
      lessonTitle: entry.lessonMeta?.lessonTitle || ""
    };

    const isCorrect = entry.status === "correct" || entry.status === "override";
    const isPending = entry.status === "pending";

    itemsMap[key] = {
      ...prev,
      attempts: prev.attempts + 1,
      correctCount: prev.correctCount + (isCorrect ? 1 : 0),
      missedCount: prev.missedCount + (!isCorrect && !isPending ? 1 : 0),
      lastResult: isPending ? "pending" : isCorrect ? "correct" : "missed",
      timedAttempts: prev.timedAttempts + (entry.wasTimed ? 1 : 0),
      timedCorrect: prev.timedCorrect + (entry.wasTimed && isCorrect ? 1 : 0),
      level: entry.lessonMeta?.level || prev.level,
      subject: entry.lessonMeta?.subject || prev.subject,
      lessonTitle: entry.lessonMeta?.lessonTitle || prev.lessonTitle,
      updatedAt: new Date().toISOString()
    };
  }

  const sessions = [sessionSummary, ...(profile.stats.sessions || [])].slice(0, 60);
  profiles[idx] = {
    ...profile,
    stats: {
      items: itemsMap,
      sessions
    }
  };
  saveStore(profiles);
  return profiles[idx];
}

/**
 * Updates a single item's stat in the most recent matching session when Parent Override is clicked.
 */
export function applyParentOverrideToProfile(profileId, sessionId, statKey) {
  const profiles = ensureStore();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx === -1) return null;

  const profile = profiles[idx];
  const itemsMap = { ...(profile.stats.items || {}) };
  if (itemsMap[statKey]) {
    const prev = itemsMap[statKey];
    if (prev.lastResult !== "correct") {
      itemsMap[statKey] = {
        ...prev,
        correctCount: prev.correctCount + 1,
        missedCount: Math.max(0, prev.missedCount - 1),
        lastResult: "correct",
        updatedAt: new Date().toISOString()
      };
    }
  }

  const sessions = (profile.stats.sessions || []).map((s) => {
    if (s.sessionId !== sessionId) return s;
    const nextCorrect = Math.min(s.totalItems, s.correctCount + 1);
    return {
      ...s,
      correctCount: nextCorrect,
      accuracy: s.totalItems > 0 ? Math.round((nextCorrect / s.totalItems) * 100) : 0
    };
  });

  profiles[idx] = {
    ...profile,
    stats: {
      items: itemsMap,
      sessions
    }
  };
  saveStore(profiles);
  return profiles[idx];
}

/**
 * Builds the compact PIN-unlocked per-child summary (recent sessions, accuracy by subject/grade, top missed topics).
 */
export function buildProfileSummary(profile) {
  const sessions = Array.isArray(profile?.stats?.sessions) ? profile.stats.sessions : [];
  const items = Object.values(profile?.stats?.items || {});

  const subjectMap = new Map();
  const topicMissMap = new Map();

  for (const item of items) {
    const groupKey = `${item.level || "General"} · ${item.subject || "General"}`;
    const curr = subjectMap.get(groupKey) || { label: groupKey, attempts: 0, correct: 0 };
    curr.attempts += item.attempts || 0;
    curr.correct += item.correctCount || 0;
    subjectMap.set(groupKey, curr);

    if ((item.missedCount || 0) > 0) {
      const topicKey = `${item.lessonTitle || "Lesson"} (${item.subject || "General"})`;
      const prevMiss = topicMissMap.get(topicKey) || { topic: topicKey, missedCount: 0 };
      prevMiss.missedCount += item.missedCount;
      topicMissMap.set(topicKey, prevMiss);
    }
  }

  const accuracyBySubject = Array.from(subjectMap.values()).map((entry) => ({
    label: entry.label,
    attempts: entry.attempts,
    accuracy: entry.attempts > 0 ? Math.round((entry.correct / entry.attempts) * 100) : 0
  }));

  const topMissedTopics = Array.from(topicMissMap.values())
    .sort((a, b) => b.missedCount - a.missedCount)
    .slice(0, 6);

  return {
    recentSessions: sessions.slice(0, 8),
    accuracyBySubject,
    topMissedTopics
  };
}

/**
 * Local export of one profile or all profiles (never touches GitHub).
 */
export function exportProfilesPayload(profileId = null) {
  const profiles = ensureStore();
  const selected = profileId ? profiles.filter((p) => p.id === profileId) : profiles;
  return JSON.stringify(
    {
      schema: "studyhub.profiles.backup.v1",
      exportedAt: new Date().toISOString(),
      profiles: selected
    },
    null,
    2
  );
}

/**
 * Local import & merge of one or multiple profiles from a JSON backup file.
 */
export function importProfilesPayload(jsonText) {
  const parsed = JSON.parse(String(jsonText || ""));
  if (
    !parsed ||
    parsed.schema !== "studyhub.profiles.backup.v1" ||
    !Array.isArray(parsed.profiles) ||
    parsed.profiles.length === 0
  ) {
    throw new Error("Invalid Study Hub profile backup file.");
  }

  const existing = ensureStore();
  const byId = new Map(existing.map((p) => [p.id, p]));

  for (const incomingRaw of parsed.profiles) {
    const incoming = normalizeProfile(incomingRaw);
    if (byId.has(incoming.id)) {
      const current = byId.get(incoming.id);
      const mergedItems = { ...(current.stats.items || {}), ...(incoming.stats.items || {}) };
      const sessionMap = new Map();
      for (const s of [...(incoming.stats.sessions || []), ...(current.stats.sessions || [])]) {
        if (s?.sessionId) sessionMap.set(s.sessionId, s);
      }
      const mergedSessions = Array.from(sessionMap.values())
        .sort((a, b) => String(b.dateIso || "").localeCompare(String(a.dateIso || "")))
        .slice(0, 60);

      byId.set(incoming.id, {
        ...incoming,
        stats: { items: mergedItems, sessions: mergedSessions }
      });
    } else {
      byId.set(incoming.id, incoming);
    }
  }

  const nextList = Array.from(byId.values());
  saveStore(nextList);
  return nextList;
}
