/**
 * Quiz Mixing, Seeded Shuffle, Pool Filtering & Competition Engine
 * Supports:
 * - Deterministic 4-digit shuffle codes (e.g., Set #4821) shared by Blank Quiz Sheets & Answer Keys
 * - Pure Random and Balanced Mix (round-robin across selected lessons)
 * - Per-Profile Pool Filtering: All, Unseen First/Only, Missed Before
 * - Competition tiers: Easy (1 pt), Average (2 pts), Difficult (3 pts) + Clincher sudden-death items
 */

import { buildItemStatKey } from "./profiles.js";

export const DIFFICULTY_POINTS = Object.freeze({
  easy: 1,
  average: 2,
  difficult: 3
});

export function generateShuffleCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function createSeededRng(seedStr) {
  let h = 2166136261 >>> 0;
  const s = String(seedStr || "4821");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return function nextRandom() {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleWithSeed(array, seedStr) {
  const copy = [...array];
  const rand = createSeededRng(seedStr);
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function getPointsForDifficulty(difficulty) {
  return DIFFICULTY_POINTS[difficulty] || 1;
}

/**
 * Attaches deterministic shuffled right-hand options to Matching Type items
 * so Blank Quiz Sheets and Matching Answer Keys use the exact same letter labels.
 */
function prepareItemForSession(item, shuffleCode) {
  const statKey = buildItemStatKey(item.lessonMeta, item.itemNumber);
  if (item.pattern !== "pair-matching" || !Array.isArray(item.pairs) || item.pairs.length === 0) {
    return {
      ...item,
      statKey,
      points: getPointsForDifficulty(item.difficulty)
    };
  }

  const rightTexts = item.pairs.map((p) => p.right);
  const shuffledRights = shuffleWithSeed(rightTexts, `${shuffleCode}-match-${statKey}`);
  const rightOptions = shuffledRights.map((text, idx) => ({
    letter: String.fromCharCode(65 + idx),
    text
  }));

  return {
    ...item,
    statKey,
    points: getPointsForDifficulty(item.difficulty),
    shuffledRightOptions: rightOptions
  };
}

/**
 * Filters candidate items from selected lessons by test types, difficulty tiers, and learner pool.
 */
export function filterCandidateItems(lessons, profile, options = {}) {
  const {
    allowedTypes = [],
    allowedDifficulties = ["easy", "average", "difficult"],
    poolMode = "all" // "all" | "unseen" | "missed"
  } = options;

  const profileItems = profile?.stats?.items || {};
  const allItems = [];

  for (const lesson of lessons) {
    for (const item of lesson.items || []) {
      if (allowedTypes.length > 0 && !allowedTypes.includes(item.typeId)) {
        continue;
      }
      if (allowedDifficulties.length > 0 && !allowedDifficulties.includes(item.difficulty)) {
        continue;
      }
      const statKey = buildItemStatKey(item.lessonMeta, item.itemNumber);
      const stat = profileItems[statKey] || null;
      allItems.push({
        ...item,
        statKey,
        _stat: stat
      });
    }
  }

  if (poolMode === "missed") {
    return allItems.filter((it) => it._stat && (it._stat.lastResult === "missed" || it._stat.missedCount > 0));
  }

  if (poolMode === "unseen") {
    const strictlyUnseen = allItems.filter((it) => !it._stat || it._stat.attempts === 0);
    if (strictlyUnseen.length > 0) {
      return strictlyUnseen;
    }
  }

  return allItems;
}

/**
 * Builds a deterministic quiz set + optional clincher items.
 */
export function buildQuizSession(lessons, profile, options = {}) {
  const {
    mixMode = "pure-random", // "pure-random" | "balanced-mix"
    poolMode = "all",
    allowedTypes = [],
    allowedDifficulties = ["easy", "average", "difficult"],
    questionCount = 20,
    shuffleCode = generateShuffleCode(),
    includeClincher = false,
    clincherCount = 3
  } = options;

  const candidates = filterCandidateItems(lessons, profile, {
    allowedTypes,
    allowedDifficulties,
    poolMode
  });

  const targetCount = Math.max(1, Number(questionCount) || candidates.length || 1);
  let selected = [];

  if (mixMode === "balanced-mix") {
    const buckets = new Map();
    for (const item of candidates) {
      const key = item.lessonMeta?.lessonId || "lesson";
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    }

    const shuffledBuckets = Array.from(buckets.entries()).map(([k, arr]) =>
      shuffleWithSeed(arr, `${shuffleCode}-bucket-${k}`)
    );

    const cursors = shuffledBuckets.map(() => 0);
    while (selected.length < targetCount) {
      let addedInPass = false;
      for (let b = 0; b < shuffledBuckets.length && selected.length < targetCount; b += 1) {
        if (cursors[b] < shuffledBuckets[b].length) {
          selected.push(shuffledBuckets[b][cursors[b]]);
          cursors[b] += 1;
          addedInPass = true;
        }
      }
      if (!addedInPass) break;
    }
  } else {
    selected = shuffleWithSeed(candidates, `${shuffleCode}-pure`).slice(0, targetCount);
  }

  const mainItems = selected.map((it, idx) => ({
    ...prepareItemForSession(it, shuffleCode),
    sessionIndex: idx + 1,
    isClincher: false
  }));

  let clincherItems = [];
  if (includeClincher) {
    const usedKeys = new Set(mainItems.map((it) => it.statKey));
    const remainingPool = candidates.filter((it) => !usedKeys.has(it.statKey));
    const prioritized = [
      ...remainingPool.filter((it) => it.difficulty === "difficult"),
      ...remainingPool.filter((it) => it.difficulty === "average"),
      ...remainingPool.filter((it) => it.difficulty === "easy")
    ];
    clincherItems = shuffleWithSeed(prioritized, `${shuffleCode}-clincher`)
      .slice(0, clincherCount)
      .map((it, idx) => ({
        ...prepareItemForSession(it, shuffleCode),
        sessionIndex: idx + 1,
        isClincher: true
      }));
  }

  return {
    shuffleCode,
    mainItems,
    clincherItems,
    totalCandidateCount: candidates.length
  };
}
