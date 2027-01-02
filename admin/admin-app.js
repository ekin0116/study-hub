/**
 * Study Hub v0.5.0 — Private Parent / Admin Console (Part 1 of 5)
 */

import {
  getAppIdentity,
  cacheAppIdentity,
  sanitizeIdentityValue,
  formatIdentityFooter,
  formatAppTitleWithVersion
} from "../ui/app-identity.js";
import {
  t,
  getUiLanguagePreference,
  setUiLanguagePreference,
  getActiveUiLanguage,
  applyDocumentLangAttribute
} from "../ui/i18n/index.js";
import {
  getDevicePreferences,
  updateDevicePreferences,
  applyThemePreference,
  getAdminGithubConfig,
  saveAdminGithubConfig,
  clearAdminGithubToken
} from "../core/storage.js";
import {
  VALID_ANSWER_PATTERNS,
  VALID_PRINT_LAYOUTS,
  sanitizeCustomType
} from "../core/test-types.js";
import {
  parseLessonMarkdown,
  validateLessonMarkdown,
  DEFAULT_READING_ALIASES,
  DEFAULT_READING_TAB_LABELS
} from "../core/markdown-parser.js";
import { escapeHtml } from "../core/exports.js";

const SUBJECT_CODE_MAP = Object.freeze({
  science: "sci",
  "araling-panlipunan": "ap",
  filipino: "fil",
  english: "eng",
  chinese: "zh",
  mandarin: "zh",
  math: "math",
  mathematics: "math"
});

const CHINESE_NUM_MAP = Object.freeze({
  "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
  "六": 6, "七": 7, "八": 8, "九": 9, "十": 10
});

function pad2(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return String(num);
  return n < 10 ? "0" + String(Math.floor(n)) : String(Math.floor(n));
}

function slugify(str) {
  return String(str || "")
    .replace(/['’]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function padStandaloneDigits(slugText) {
  return String(slugText || "").replace(/\b(\d)\b/g, "0$1");
}

function buildBookGradePrefix(levelId, subject, book) {
  const subSlug = slugify(subject) || "gen";
  const subCode = SUBJECT_CODE_MAP[subSlug] || subSlug.slice(0, 3);

  const rawBookWords = String(book || "")
    .replace(/['’]/g, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);

  const skipWords = new Set(["of", "the", "and", "in", "for", "to", "grade"]);
  const subWords = new Set(subSlug.split("-"));

  let bookCode = "";
  let bookGradeNum = "";

  for (const w of rawBookWords) {
    const low = w.toLowerCase();
    if (/^\d+$/.test(low)) {
      bookGradeNum = pad2(Number(low));
      continue;
    }
    if (skipWords.has(low) || subWords.has(low)) continue;
    bookCode += low[0];
  }

  let levelCode = bookGradeNum;
  if (!levelCode) {
    const lvMatch = String(levelId || "").match(/(\d+)/);
    if (lvMatch) levelCode = pad2(Number(lvMatch[1]));
    else if (levelId === "college") levelCode = "col";
    else if (levelId === "quiz-bee") levelCode = "qb";
  }

  return (subCode + bookCode + levelCode).replace(/[^a-z0-9]/g, "") || "lesson";
}

function parseZhOrArabicNum(token) {
  if (!token) return null;
  if (/^\d+$/.test(token)) return Number(token);
  if (CHINESE_NUM_MAP[token]) return CHINESE_NUM_MAP[token];
  return null;
}

function buildLessonTopicPart(title) {
  const text = String(title || "").trim();
  if (!text) return "new-lesson";

  const tags = [];
  const unitMatch = text.match(/\b(?:unit|yunit|module|mod|quarter|q)\s*(\d+)\b/i);
  if (unitMatch) {
    const lowMatch = unitMatch[0].toLowerCase();
    const label = lowMatch.startsWith("m") ? "m" : lowMatch.startsWith("q") ? "q" : "u";
    tags.push(label + pad2(Number(unitMatch[1])));
  }

  const chMatch = text.match(/\b(?:chapter|ch|kabanata)\s*(\d+)\b/i);
  if (chMatch) tags.push("ch" + pad2(Number(chMatch[1])));

  const lsArabic = text.match(/\b(?:lesson|l|aralin)\s*(\d+)\b/i);
  const lsZh = text.match(/第\s*([0-9一二三四五六七八九十]+)\s*[课課]/);
  if (lsArabic) {
    tags.push("l" + pad2(Number(lsArabic[1])));
  } else if (lsZh) {
    const num = parseZhOrArabicNum(lsZh[1]);
    if (num !== null) tags.push("l" + pad2(num));
  }

  const afterLesson = text.match(/\b(?:lesson|l|aralin)\s*\d+\s*[:.\-–—]\s*(.+)$/i);
  let topicRaw = afterLesson ? afterLesson[1] : text;
  if (!afterLesson) {
    topicRaw = topicRaw
      .replace(/^(?:chapter|ch|kabanata|unit|yunit|module|mod)\s*\d+\s*[:.,\-–—]?\s*/i, "")
      .replace(/^第\s*[0-9一二三四五六七八九十]+\s*[课課章]\s*[:：.\-–—]?\s*/, "");
  }

  let topicSlug = padStandaloneDigits(slugify(topicRaw));
  if (!topicSlug) topicSlug = "lesson";

  return [...tags, topicSlug].join("-");
}

export function buildSuggestedLessonSlug(draft) {
  const prefix = buildBookGradePrefix(draft.levelId, draft.subject, draft.book);
  const topicPart = buildLessonTopicPart(draft.title);
  return prefix + "-" + topicPart;
}

const MD_GEN_STORAGE_KEY = "studyHub.mdGeneratorDraft.v1";

const SUBJECT_PRESETS = Object.freeze([
  { id: "chinese", zhDept: true, label: "华语", alts: ["华语"], lang: "zh-en", reading: "课文" },
  { id: "chinese-speaking", zhDept: true, label: "说话", alts: ["说话", "华语说话"], lang: "zh-en", reading: "课文" },
  { id: "chinese-values", zhDept: true, label: "品德", alts: ["品德", "华文品德"], lang: "zh-en", reading: "课文" },
  { id: "chinese-math", zhDept: true, label: "中文数学", alts: ["中文数学"], lang: "zh-en", reading: "课文" },
  { id: "english", zhDept: false, label: "English", alts: ["English"], lang: "en", reading: "Full Story" },
  { id: "filipino", zhDept: false, label: "Filipino", alts: ["Filipino"], lang: "fil-en", reading: "Pagbasa" },
  { id: "science", zhDept: false, label: "Science", alts: ["Science"], lang: "en", reading: "Full Lesson" },
  { id: "math", zhDept: false, label: "Math", alts: ["Math"], lang: "en", reading: "Full Lesson" },
  { id: "araling-panlipunan", zhDept: false, label: "Araling Panlipunan", alts: ["Araling Panlipunan", "Social Studies"], lang: "en", reading: "Full Lesson" },
  { id: "epp-tle", zhDept: false, label: "HELE", alts: ["HELE", "EPP", "TLE"], lang: "en", reading: "Full Lesson" },
  { id: "mapeh", zhDept: false, label: "MAPEH", alts: ["MAPEH", "Music", "Arts", "PE", "Health"], lang: "en", reading: "Full Lesson" },
  { id: "computer", zhDept: false, label: "Computer", alts: ["Computer", "ICT"], lang: "en", reading: "Full Lesson" },
  { id: "robotics", zhDept: false, label: "Robotics", alts: ["Robotics"], lang: "en", reading: "Full Lesson" },
  { id: "other", zhDept: false, label: "Other", alts: [], lang: "en", reading: "Full Lesson" }
]);

const TERM_PRESET_GROUPS = Object.freeze([
  ["上学期", "下学期"],
  ["第一阶段", "第二阶段", "第三阶段"],
  ["第一学期", "第二学期", "第三学期", "第四学期"]
]);

const CARD_TITLE_QUICK_PICKS = Object.freeze([
  "本课生词",
  "阅读注释",
  "词语辨析与例句",
  "Buod",
  "Talasalitaan",
  "Panlapi Table",
  "Alam Mo Ba?",
  "Do You Know?",
  "Math Box",
  "Fact"
]);

const FORMULA_QUICK_SYMBOLS = Object.freeze([
  "₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉",
  "⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹",
  "⁺", "⁻", "→", "⇌", "°C", "^上标^", "~下标~", "[triangle: 顶 | 底左 | 底右]"
]);

function resolveSubjectFolder(subjectIdOrLabel) {
  const raw = String(subjectIdOrLabel || "").trim();
  const low = raw.toLowerCase();
  const matched = SUBJECT_PRESETS.find(
    (p) =>
      p.id === low ||
      p.label.toLowerCase() === low ||
      p.alts.some((a) => a.toLowerCase() === low)
  );
  if (matched) return matched.id;
  return slugify(raw) || "general";
}

function formatLevelLabelByDept(levelId, isZhDept) {
  const m = String(levelId || "").match(/(\d+)/);
  const n = m ? Number(m[1]) : 5;
  if (!isZhDept) return "Grade " + n;
  const zhDigits = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
  return (zhDigits[n] || String(n)) + "年级";
}

function yamlScalar(val) {
  const str = String(val ?? "");
  if (str.includes(": ") || /^["']/.test(str)) {
    return '"' + str.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  }
  return str;
}

function confirmAdminAction(i18nKey, params = {}, hasContent = true) {
  if (!hasContent) return true;
  const uiLang = getActiveUiLanguage();
  return confirm(t(i18nKey, params, uiLang));
}

export function buildSuggestedRepoPath(draft) {
  const levelFolder = slugify(draft.levelId) || "general";
  const subjectFolder = resolveSubjectFolder(draft.subjectId || draft.subject);
  const customFile = String(draft.filename || "").trim().replace(/\.md$/i, "");
  const filenameSlug = customFile || buildSuggestedLessonSlug(draft);
  return "library/lessons/" + levelFolder + "/" + subjectFolder + "/" + filenameSlug + ".md";
}

function extractChapterLabel(lesson) {
  const title = String(lesson?.title || "").trim();
  const pathStr = String(lesson?.path || "");
  const chMatch = title.match(/\b(chapter|ch|kabanata|unit|yunit|module|mod)\s*(\d+)\b/i);
  if (chMatch) {
    const rawKind = chMatch[1].toLowerCase();
    const label = rawKind.startsWith("k")
      ? "Kabanata"
      : rawKind.startsWith("u") || rawKind.startsWith("y")
      ? "Unit"
      : rawKind.startsWith("m")
      ? "Module"
      : "Chapter";
    return label + " " + pad2(Number(chMatch[2]));
  }
  const zhCh = title.match(/第\s*([0-9一二三四五六七八九十]+)\s*[章单元單元]/);
  if (zhCh) {
    const num = parseZhOrArabicNum(zhCh[1]);
    if (num !== null) return "Chapter " + pad2(num);
  }
  const pathCh = pathStr.match(/-(ch|u|m)(\d{2})(?:-|\.)/i);
  if (pathCh) {
    const kind = pathCh[1].toLowerCase();
    const prefix = kind === "u" ? "Unit" : kind === "m" ? "Module" : "Chapter";
    return prefix + " " + pathCh[2];
  }
  return "General / Other";
}

function groupLessonsByHierarchy(levels, lessons) {
  const levelMap = new Map();
  for (const lv of levels || []) {
    levelMap.set(lv.id, {
      id: lv.id,
      name: lv.name || lv.id,
      order: Number.isFinite(Number(lv.order)) ? Number(lv.order) : 999,
      books: new Map()
    });
  }

  for (const les of lessons || []) {
    const lvId = les.levelId || slugify(les.level || "general") || "general";
    if (!levelMap.has(lvId)) {
      levelMap.set(lvId, {
        id: lvId,
        name: les.level || lvId,
        order: 999,
        books: new Map()
      });
    }
    const lvGroup = levelMap.get(lvId);
    const bookTitle = String(les.book || "General").trim() || "General";
    if (!lvGroup.books.has(bookTitle)) {
      lvGroup.books.set(bookTitle, {
        title: bookTitle,
        chapters: new Map()
      });
    }
    const bookGroup = lvGroup.books.get(bookTitle);
    const chLabel = extractChapterLabel(les);
    if (!bookGroup.chapters.has(chLabel)) {
      bookGroup.chapters.set(chLabel, []);
    }
    bookGroup.chapters.get(chLabel).push(les);
  }

  return [...levelMap.values()]
    .filter((lv) => lv.books.size > 0)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

const adminState = {
  activeTab: "github",
  catalog: { schemaVersion: 1, levels: [], lessons: [] },
  customTypes: [],
  appMeta: null,
  statusMsg: "",
  statusKind: "info",
  repoAudit: {
    scanned: false,
    unloggedPaths: [],
    missingEntries: []
  },
  uploadDraft: {
    levelId: "grade-5",
    subject: "Science",
    book: "Science A Closer Look 5",
    term: "Quarter 2",
    title: "",
    language: "en",
    path: "library/lessons/grade-5/science/sciacl05-new-lesson.md",
    pathManuallyEdited: false,
    markdown: "",
    validation: null
  },
  mdGen: createInitialMdGenState()
};

function loadMdGenMemory() {
  try {
    const raw = localStorage.getItem(MD_GEN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveMdGenMemory(g) {
  try {
    localStorage.setItem(
      MD_GEN_STORAGE_KEY,
      JSON.stringify({
        abbr: g.abbr,
        bookGradeSlug: g.bookGradeSlug,
        groupMode: g.groupMode,
        groupNum: g.groupNum,
        levelId: g.levelId,
        level: g.level,
        subjectId: g.subjectId,
        subject: g.subject,
        bookId: g.bookId,
        book: g.book,
        term: g.term
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function createInitialMdGenState() {
  const mem = loadMdGenMemory();
  const subjectId = mem.subjectId || "chinese";
  const preset = SUBJECT_PRESETS.find((p) => p.id === subjectId) || SUBJECT_PRESETS[0];
  const levelId = mem.levelId || "grade-5";
  const abbr = mem.abbr || "flbhy";
  const g = {
    viewMode: "edit",
    groupMode: mem.groupMode === "chapter" ? "chapter" : "book",
    isReview: false,
    abbr,
    bookGradeSlug: mem.bookGradeSlug || abbr + pad2((levelId.match(/(\d+)/) || [0, 5])[1]),
    levelId,
    level: mem.level || formatLevelLabelByDept(levelId, preset.zhDept),
    subjectId,
    subject: mem.subject || preset.label,
    bookId: mem.bookId || abbr,
    book: mem.book || "第十册",
    term: mem.term || "下学期",
    groupNum: mem.groupNum || "10",
    groupName: mem.book || "第十册",
    lessonNum: "08",
    lessonName: "",
    lessonSlug: "",
    id: "",
    filename: "",
    title: "",
    language: preset.lang,
    readingHeading: preset.reading,
    readingBody: "",
    cards: [],
    questions: [],
    touched: {}
  };
  syncMdGenDerived(g);
  return g;
}

function syncMdGenDerived(g) {
  const preset = SUBJECT_PRESETS.find((p) => p.id === g.subjectId) || SUBJECT_PRESETS[0];
  const gradeDigits = pad2((String(g.levelId || "grade-5").match(/(\d+)/) || [0, 5])[1]);
  if (!g.touched.level) g.level = formatLevelLabelByDept(g.levelId, preset.zhDept);
  if (!g.touched.subject) g.subject = preset.label;
  if (!g.touched.language) g.language = preset.lang;
  if (!g.touched.readingHeading) g.readingHeading = preset.reading;
  const cleanAbbr = String(g.abbr || "book").toLowerCase().replace(/[^a-z0-9]+/g, "") || "book";
  if (!g.touched.bookGradeSlug) g.bookGradeSlug = cleanAbbr + gradeDigits;
  if (!g.touched.bookId) g.bookId = slugify(g.book) || cleanAbbr;

  const grpSeg =
    g.groupMode === "chapter"
      ? pad2(Number(g.groupNum) || 1)
      : "b" + pad2(Number(g.groupNum) || 1);
  const tailSlug = slugify(g.lessonSlug || g.lessonName) || "lesson";
  const autoId = g.isReview
    ? `${g.bookGradeSlug}-${grpSeg}-review-${tailSlug}`
    : `${g.bookGradeSlug}-${grpSeg}-${pad2(Number(g.lessonNum) || 1)}-${tailSlug}`;
  if (!g.touched.id) g.id = autoId;
  if (!g.touched.filename) g.filename = `${g.id}.md`;

  const grpLabel = String(g.groupName || g.book || "").trim();
  const lessonLabel = g.isReview
    ? (preset.zhDept ? "复习" : "Chapter Review")
    : String(g.lessonName || "").trim();
  if (!g.touched.title) {
    g.title = [grpLabel, lessonLabel].filter(Boolean).join(" - ") || g.id;
  }
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str ?? ""));
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function setAdminStatus(message, kind = "info") {
  adminState.statusMsg = message;
  adminState.statusKind = kind;
  const el = document.getElementById("adminStatusBanner");
  if (el) el.textContent = message;
}

function encodeRepoPath(repoPath) {
  return String(repoPath || "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function getRepoApiBase(cfg) {
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    throw new Error("GitHub repository owner, name, and token are required.");
  }
  const proto = "https://";
  const sub = "api.";
  const domain = "github.com";
  const prefix = "/repos/";
  return (
    proto +
    sub +
    domain +
    prefix +
    encodeURIComponent(cfg.owner) +
    "/" +
    encodeURIComponent(cfg.repo)
  );
}

async function githubGetFile(repoPath) {
  const cfg = getAdminGithubConfig();
  const base = getRepoApiBase(cfg);
  const branch = cfg.branch || "main";
  const url = base + "/contents/" + encodeRepoPath(repoPath) + "?ref=" + encodeURIComponent(branch);
  const res = await fetch(url, {
    headers: {
      Authorization: "Bearer " + cfg.token,
      Accept: "application/vnd.github+json"
    }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error("GitHub GET " + res.status + ": " + errText);
  }
  const data = await res.json();
  return {
    sha: data.sha,
    content: data.content ? base64ToUtf8(data.content) : ""
  };
}

async function githubPutFile(repoPath, textContent, commitMessage) {
  const cfg = getAdminGithubConfig();
  const base = getRepoApiBase(cfg);
  const existing = await githubGetFile(repoPath);
  const url = base + "/contents/" + encodeRepoPath(repoPath);
  const payload = {
    message: commitMessage,
    content: utf8ToBase64(textContent),
    branch: cfg.branch || "main"
  };
  if (existing?.sha) payload.sha = existing.sha;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: "Bearer " + cfg.token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error("GitHub PUT " + res.status + ": " + errText);
  }
  return res.json();
}

async function githubDeleteFile(repoPath, commitMessage) {
  const cfg = getAdminGithubConfig();
  const base = getRepoApiBase(cfg);
  const existing = await githubGetFile(repoPath);
  if (!existing?.sha) return { alreadyMissing: true };
  const url = base + "/contents/" + encodeRepoPath(repoPath);
  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: "Bearer " + cfg.token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: commitMessage,
      sha: existing.sha,
      branch: cfg.branch || "main"
    })
  });
  if (res.status === 404) return { alreadyMissing: true };
  if (!res.ok) {
    const errText = await res.text();
    throw new Error("GitHub DELETE " + res.status + ": " + errText);
  }
  return { deleted: true };
}

async function githubListLessonFilesRecursive() {
  const cfg = getAdminGithubConfig();
  const base = getRepoApiBase(cfg);
  const branch = cfg.branch || "main";
  const url = base + "/git/trees/" + encodeURIComponent(branch) + "?recursive=1";
  const res = await fetch(url, {
    headers: {
      Authorization: "Bearer " + cfg.token,
      Accept: "application/vnd.github+json"
    }
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error("GitHub TREE " + res.status + ": " + errText);
  }
  const data = await res.json();
  const tree = Array.isArray(data?.tree) ? data.tree : [];
  return tree
    .filter((item) => item.type === "blob" && /^library\/lessons\/.+\.md$/i.test(item.path))
    .map((item) => item.path)
    .sort((a, b) => a.localeCompare(b));
}

async function runRepoAudit() {
  const repoPaths = await githubListLessonFilesRecursive();
  const repoSet = new Set(repoPaths);
  const catalogLessons = adminState.catalog.lessons || [];
  const catalogPathSet = new Set(
    catalogLessons.map((l) => String(l.path || "").trim()).filter(Boolean)
  );
  adminState.repoAudit = {
    scanned: true,
    unloggedPaths: repoPaths.filter((p) => !catalogPathSet.has(p)),
    missingEntries: catalogLessons.filter((l) => !repoSet.has(String(l.path || "").trim()))
  };
}

async function openRepoLessonInEditor(repoPath) {
  const cleanPath = String(repoPath || "").trim();
  if (!cleanPath) return;
  const file = await githubGetFile(cleanPath);
  if (!file) throw new Error("File not found on GitHub: " + cleanPath);

  const d = adminState.uploadDraft;
  d.path = cleanPath;
  d.pathManuallyEdited = true;
  d.markdown = file.content;
  d.validation = validateLessonMarkdown(d.markdown, adminState.customTypes, adminState.appMeta);

  const existingLog = (adminState.catalog.lessons || []).find(
    (l) => String(l.path || "").trim() === cleanPath
  );
  if (existingLog) {
    if (existingLog.levelId) d.levelId = existingLog.levelId;
    if (existingLog.subject) d.subject = existingLog.subject;
    if (existingLog.book) d.book = existingLog.book;
    if (existingLog.term !== undefined) d.term = existingLog.term;
    if (existingLog.title) d.title = existingLog.title;
    if (existingLog.language) d.language = existingLog.language;
  }
  if (d.validation.parsed?.meta) applyFrontmatterToDraft(d.validation.parsed.meta);

  adminState.activeTab = "upload";
  setAdminStatus("Loaded " + cleanPath + " for editing.", "info");
  renderAdminTopbar();
  renderAdminActiveTab();
}

async function syncFromLocalOrGithub() {
  const cfg = getAdminGithubConfig();
  if (cfg.owner && cfg.repo && cfg.token) {
    try {
      const [catFile, typesFile, metaFile] = await Promise.all([
        githubGetFile("library/catalog.json"),
        githubGetFile("library/custom-types.json"),
        githubGetFile("library/app-meta.json")
      ]);
      if (catFile?.content) adminState.catalog = JSON.parse(catFile.content);
      if (typesFile?.content) {
        const td = JSON.parse(typesFile.content);
        adminState.customTypes = Array.isArray(td?.types) ? td.types : [];
      }
      if (metaFile?.content) {
        const rawMeta = JSON.parse(metaFile.content);
        cacheAppIdentity(rawMeta);
        adminState.appMeta = rawMeta;
      }
      return;
    } catch {
      // Fallback to relative static files
    }
  }

  try {
    const [catRes, typesRes, metaRes] = await Promise.all([
      fetch("../library/catalog.json", { cache: "no-cache" }).catch(() => null),
      fetch("../library/custom-types.json", { cache: "no-cache" }).catch(() => null),
      fetch("../library/app-meta.json", { cache: "no-cache" }).catch(() => null)
    ]);
    if (catRes?.ok) adminState.catalog = await catRes.json();
    if (typesRes?.ok) {
      const td = await typesRes.json();
      adminState.customTypes = Array.isArray(td?.types) ? td.types : [];
    }
    if (metaRes?.ok) {
      const rawMeta = await metaRes.json();
      cacheAppIdentity(rawMeta);
      adminState.appMeta = rawMeta;
    }
  } catch {
    // Ignore offline fallback error
  }
}

function applyFrontmatterToDraft(meta) {
  if (!meta) return;
  const d = adminState.uploadDraft;
  const levels = adminState.catalog.levels || [];

  if (meta.levelId && levels.some((l) => l.id === meta.levelId)) {
    d.levelId = meta.levelId;
  } else if (meta.level) {
    const byName = levels.find((l) => l.name.toLowerCase() === meta.level.toLowerCase());
    if (byName) d.levelId = byName.id;
  }
  if (meta.subject) d.subject = meta.subject;
  if (meta.book) d.book = meta.book;
  if (meta.term) d.term = meta.term;
  if (meta.lessonTitle && meta.lessonTitle !== "Untitled Lesson") d.title = meta.lessonTitle;
  if (meta.language) {
    const langLow = String(meta.language).toLowerCase();
    const cleanLang = langLow === "ap" ? "fil" : langLow;
    if (["en", "fil", "en-fil", "zh", "zh-en"].includes(cleanLang)) d.language = cleanLang;
  }
  if (!d.pathManuallyEdited) d.path = buildSuggestedRepoPath(d);
}

function renderAdminTopbar() {
  const uiLang = getActiveUiLanguage();
  const prefs = getDevicePreferences();
  const identity = getAppIdentity(adminState.appMeta);

  applyDocumentLangAttribute(uiLang);
  applyThemePreference(prefs.theme);

  const fullAdminTitle = formatAppTitleWithVersion(identity);
  document.title = fullAdminTitle;
  document.getElementById("adminAppTitle").textContent = fullAdminTitle;
  document.getElementById("adminModeBadge").textContent = t("common.adminModeBadge", {}, uiLang);
  document.getElementById("adminPrivateWarning").textContent = t("admin.privateDeviceWarning", {}, uiLang);
  document.getElementById("adminFooterIdentity").textContent = formatIdentityFooter(uiLang, identity);
  document.getElementById("adminAboutBtn").textContent = t("common.about", {}, uiLang);

  const themeSel = document.getElementById("adminThemeSelect");
  themeSel.value = prefs.theme;
  themeSel.options[0].textContent = t("appearance.themeSystem", {}, uiLang);
  themeSel.options[1].textContent = t("appearance.themeLight", {}, uiLang);
  themeSel.options[2].textContent = t("appearance.themeDark", {}, uiLang);
  themeSel.options[3].textContent = t("appearance.themeWarm", {}, uiLang);

  const langSel = document.getElementById("adminLangSelect");
  langSel.value = getUiLanguagePreference();
  langSel.options[0].textContent = t("appearance.langSystem", {}, uiLang);

  document.getElementById("tabBtnGithub").textContent = t("admin.navGithub", {}, uiLang);
  const mdGenTabBtn = document.getElementById("tabBtnMdGen");
  if (mdGenTabBtn) mdGenTabBtn.textContent = t("admin.navMdGen", {}, uiLang);
  document.getElementById("tabBtnUpload").textContent = t("admin.navUpload", {}, uiLang);
  document.getElementById("tabBtnTaxonomy").textContent = t("admin.navTaxonomy", {}, uiLang);
  document.getElementById("tabBtnCustomTypes").textContent = t("admin.navCustomTypes", {}, uiLang);
  document.getElementById("tabBtnIdentity").textContent = t("admin.navIdentity", {}, uiLang);

  document.querySelectorAll("#adminNavTabs .nav-tab").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === adminState.activeTab);
  });
}

function renderGithubTab() {
  const uiLang = getActiveUiLanguage();
  const cfg = getAdminGithubConfig();
  const noticeCls =
    adminState.statusKind === "success"
      ? "notice-success"
      : adminState.statusKind === "error"
      ? "notice-error"
      : "";
  return [
    '<h2 class="card-title" style="margin-bottom:12px;">' + escapeHtml(t("admin.githubSectionTitle", {}, uiLang)) + "</h2>",
    '<div class="three-col-grid">',
    '  <div class="field"><label for="ghOwner">' + escapeHtml(t("admin.repoOwner", {}, uiLang)) + '</label><input type="text" id="ghOwner" value="' + escapeHtml(cfg.owner) + '" placeholder="e.g., family-owner"></div>',
    '  <div class="field"><label for="ghRepo">' + escapeHtml(t("admin.repoName", {}, uiLang)) + '</label><input type="text" id="ghRepo" value="' + escapeHtml(cfg.repo) + '" placeholder="study-hub"></div>',
    '  <div class="field"><label for="ghBranch">' + escapeHtml(t("admin.repoBranch", {}, uiLang)) + '</label><input type="text" id="ghBranch" value="' + escapeHtml(cfg.branch || "main") + '" placeholder="main"></div>',
    "</div>",
    '<div class="field"><label for="ghToken">' + escapeHtml(t("admin.patLabel", {}, uiLang)) + '</label><input type="password" id="ghToken" value="' + escapeHtml(cfg.token) + '" placeholder="' + escapeHtml(t("admin.patPlaceholder", {}, uiLang)) + '"></div>',
    '<div class="action-bar">',
    '  <button type="button" class="btn btn-primary" id="ghSaveBtn">' + escapeHtml(t("admin.saveConnection", {}, uiLang)) + "</button>",
    '  <button type="button" class="btn" id="ghTestBtn">' + escapeHtml(t("admin.testConnection", {}, uiLang)) + "</button>",
    '  <button type="button" class="btn btn-danger" id="ghClearTokenBtn">' + escapeHtml(t("admin.clearToken", {}, uiLang)) + "</button>",
    "</div>",
    '<div id="ghFeedbackBox" class="notice ' + noticeCls + " " + (adminState.statusMsg ? "" : "hidden") + '" style="margin-top:12px;">' + escapeHtml(adminState.statusMsg) + "</div>"
  ].join("\n");
}

function renderUploadTab() {
  const uiLang = getActiveUiLanguage();
  const d = adminState.uploadDraft;
  const levels = adminState.catalog.levels || [];
  const val = d.validation;

  let valBox = "";
  if (val) {
    if (val.valid) {
      valBox = '<div class="notice notice-success">' + escapeHtml(t("admin.validationPassed", { count: val.itemCount }, uiLang)) + "</div>";
    } else {
      const items = val.issues.map((iss) => "<li>" + escapeHtml(iss) + "</li>").join("");
      valBox =
        '<div class="notice notice-error"><strong>' +
        escapeHtml(t("admin.validationFailed", { count: val.issues.length }, uiLang)) +
        '</strong><ul style="margin:6px 0 0;padding-left:18px;">' +
        items +
        "</ul></div>";
    }
  }

  const levelOpts = levels
    .map((l) => '<option value="' + escapeHtml(l.id) + '"' + (d.levelId === l.id ? " selected" : "") + ">" + escapeHtml(l.name) + "</option>")
    .join("");
  const langOpts = ["en", "fil", "fil-en", "en-fil", "zh", "zh-en"]
    .map((code) => '<option value="' + code + '"' + (d.language === code ? " selected" : "") + ">" + escapeHtml(t("lessonLanguages." + code, {}, uiLang)) + "</option>")
    .join("");

  return [
    '<h2 class="card-title" style="margin-bottom:12px;">' + escapeHtml(t("admin.uploadSectionTitle", {}, uiLang)) + "</h2>",
    '<div class="three-col-grid">',
    '  <div class="field"><label for="upLevel">' + escapeHtml(t("admin.targetLevel", {}, uiLang)) + '</label><select id="upLevel">' + levelOpts + "</select></div>",
    '  <div class="field"><label for="upSubject">' + escapeHtml(t("admin.targetSubject", {}, uiLang)) + '</label><input type="text" id="upSubject" value="' + escapeHtml(d.subject) + '"></div>',
    '  <div class="field"><label for="upBook">' + escapeHtml(t("admin.targetBook", {}, uiLang)) + '</label><input type="text" id="upBook" value="' + escapeHtml(d.book) + '"></div>',
    '  <div class="field"><label for="upTerm">' + escapeHtml(t("admin.targetTerm", {}, uiLang)) + '</label><input type="text" id="upTerm" value="' + escapeHtml(d.term) + '" placeholder="Quarter 1 / Term 1"></div>',
    '  <div class="field"><label for="upTitle">' + escapeHtml(t("admin.lessonTitle", {}, uiLang)) + '</label><input type="text" id="upTitle" value="' + escapeHtml(d.title) + '" placeholder="Chapter 8, Lesson 1: Earth\'s Landforms"></div>',
    '  <div class="field"><label for="upLang">' + escapeHtml(t("admin.lessonLanguage", {}, uiLang)) + '</label><select id="upLang">' + langOpts + "</select></div>",
    "</div>",
    '<div class="field"><label for="upPath">' + escapeHtml(t("admin.filePath", {}, uiLang)) + '</label><div style="display:flex;gap:8px;align-items:center;"><input type="text" id="upPath" class="mono" value="' + escapeHtml(d.path) + '"><button type="button" class="btn btn-sm" id="upRegenPathBtn" style="white-space:nowrap;">↻ Auto</button></div></div>',
    '<div class="action-bar" style="margin-bottom:10px;"><input type="file" id="upFileInput" accept=".md,.markdown,text/markdown,text/plain" class="hidden"><button type="button" class="btn btn-sm" id="upChooseFileBtn">' + escapeHtml(t("admin.chooseMdFile", {}, uiLang)) + '</button><button type="button" class="btn btn-sm btn-danger" id="upClearMdBtn" style="margin-left:auto;">' + escapeHtml(t("admin.clearMdText", {}, uiLang)) + "</button></div>",
    '<div class="field"><label for="upMarkdown">' + escapeHtml(t("admin.pasteOrEditMd", {}, uiLang)) + '</label><textarea id="upMarkdown" class="mono" style="min-height:220px;">' + escapeHtml(d.markdown) + "</textarea></div>",
    valBox,
    '<div class="action-bar"><button type="button" class="btn" id="upValidateBtn">' + escapeHtml(t("admin.validateBtn", {}, uiLang)) + '</button><button type="button" class="btn btn-primary" id="upCommitBtn"' + (!val?.valid ? " disabled" : "") + ">" + escapeHtml(t("admin.uploadCommitBtn", {}, uiLang)) + "</button></div>"
  ].join("\n");
}

function renderTaxonomyTab() {
  const uiLang = getActiveUiLanguage();
  const levels = adminState.catalog.levels || [];
  const lessons = adminState.catalog.lessons || [];
  const hierarchy = groupLessonsByHierarchy(levels, lessons);
  const audit = adminState.repoAudit;

  const groupedHtml = hierarchy.length
    ? hierarchy
        .map((lvGroup) => {
          const bookBlocks = [...lvGroup.books.values()]
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((bookGroup) => {
              const chapterBlocks = [...bookGroup.chapters.entries()]
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([chLabel, chLessons]) => {
                  const rows = chLessons
                    .slice()
                    .sort((a, b) => String(a.path || a.title).localeCompare(String(b.path || b.title)))
                    .map((les) => {
                      const archLabel = t(les.archived ? "common.unarchive" : "common.archive", {}, uiLang);
                      return (
                        '<div style="border:1px solid var(--border, #d1d5db);border-radius:8px;padding:10px;margin:8px 0;display:flex;flex-direction:column;gap:8px;">' +
                        "<div><strong>" + escapeHtml(les.title) + '</strong><br><small class="mono" style="word-break:break-all;">' + escapeHtml(les.path) + "</small><br><small>" + escapeHtml(les.subject || "") + "</small></div>" +
                        '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">' +
                        '<input type="text" data-lesson-term-id="' + escapeHtml(les.id) + '" value="' + escapeHtml(les.term || "") + '" placeholder="' + escapeHtml(t("library.termTag", {}, uiLang)) + '" style="min-width:120px;max-width:180px;">' +
                        '<button type="button" class="btn btn-sm" data-edit-repo-path="' + escapeHtml(les.path) + '">' + escapeHtml(t("admin.editMdBtn", {}, uiLang)) + "</button>" +
                        '<button type="button" class="btn btn-sm" data-toggle-lesson-archive="' + escapeHtml(les.id) + '">' + escapeHtml(archLabel) + "</button>" +
                        '<button type="button" class="btn btn-sm btn-danger" data-delete-logged-path="' + escapeHtml(les.path) + '" data-delete-logged-id="' + escapeHtml(les.id) + '">' + escapeHtml(t("common.delete", {}, uiLang)) + "</button>" +
                        "</div></div>"
                      );
                    })
                    .join("");

                  return (
                    '<details style="margin:6px 0 6px 10px;padding:6px 10px;border-left:2px solid var(--border, #d1d5db);">' +
                    '<summary style="cursor:pointer;font-weight:600;">' + escapeHtml(chLabel) + " (" + chLessons.length + ")</summary>" +
                    '<div style="margin-top:6px;">' + rows + "</div></details>"
                  );
                })
                .join("");

              const bookCount = [...bookGroup.chapters.values()].reduce((sum, arr) => sum + arr.length, 0);
              return (
                '<details style="margin:8px 0 8px 8px;padding:6px 10px;border:1px solid var(--border, #e5e7eb);border-radius:8px;">' +
                '<summary style="cursor:pointer;font-weight:700;">' + escapeHtml(bookGroup.title) + " (" + bookCount + ")</summary>" +
                '<div style="margin-top:6px;">' + chapterBlocks + "</div></details>"
              );
            })
            .join("");

          const levelCount = [...lvGroup.books.values()].reduce(
            (sum, bg) => sum + [...bg.chapters.values()].reduce((s, arr) => s + arr.length, 0),
            0
          );
          return (
            '<details open style="margin:10px 0;padding:8px 12px;border:1px solid var(--border, #cbd5e1);border-radius:10px;">' +
            '<summary style="cursor:pointer;font-weight:700;font-size:1.02rem;">' + escapeHtml(lvGroup.name) + " (" + levelCount + ")</summary>" +
            '<div style="margin-top:6px;">' + bookBlocks + "</div></details>"
          );
        })
        .join("")
    : '<p style="color:var(--text-muted);">No logged lessons yet.</p>';

  let auditHtml = "";
  if (audit.scanned) {
    const unloggedList = audit.unloggedPaths.length
      ? audit.unloggedPaths
          .map(
            (repoPath) =>
              '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:8px;border:1px solid var(--border, #d1d5db);border-radius:8px;margin-top:6px;">' +
              '<span class="mono" style="word-break:break-all;">' + escapeHtml(repoPath) + "</span>" +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="btn btn-sm" data-edit-repo-path="' + escapeHtml(repoPath) + '">Edit .md</button>' +
              '<button type="button" class="btn btn-sm btn-danger" data-delete-unlogged-path="' + escapeHtml(repoPath) + '">Delete File</button>' +
              "</div></div>"
          )
          .join("")
      : '<p style="font-size:0.9rem;color:var(--text-muted);margin:6px 0 0;">None — every .md file under library/lessons/ is logged.</p>';

    const missingList = audit.missingEntries.length
      ? audit.missingEntries
          .map(
            (les) =>
              '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:8px;border:1px solid var(--border, #d1d5db);border-radius:8px;margin-top:6px;">' +
              "<div><strong>" + escapeHtml(les.title) + '</strong><br><small class="mono" style="word-break:break-all;">' + escapeHtml(les.path) + "</small></div>" +
              '<button type="button" class="btn btn-sm btn-danger" data-remove-missing-id="' + escapeHtml(les.id) + '" data-remove-missing-path="' + escapeHtml(les.path) + '">Remove Log Entry</button>' +
              "</div>"
          )
          .join("")
      : '<p style="font-size:0.9rem;color:var(--text-muted);margin:6px 0 0;">None — every catalog entry points to an existing file.</p>';

    auditHtml =
      '<div style="margin-top:12px;padding:12px;border:1px solid var(--border, #cbd5e1);border-radius:10px;">' +
      '<h4 style="margin:0 0 6px;">Unlogged / Leftover Repo Files (' + audit.unloggedPaths.length + ")</h4>" +
      unloggedList +
      '<h4 style="margin:14px 0 6px;">Missing Catalog Entries (' + audit.missingEntries.length + ")</h4>" +
      missingList +
      "</div>";
  }

  const levelChips = levels
    .map(
      (lv) =>
        '<div class="chip-btn ' + (lv.archived ? "" : "is-active") + '" style="gap:8px;">' +
        "<span>" + escapeHtml(lv.name) + "</span>" +
        '<button type="button" class="btn btn-sm" data-toggle-level-archive="' + escapeHtml(lv.id) + '">' +
        escapeHtml(t(lv.archived ? "common.unarchive" : "common.archive", {}, uiLang)) +
        "</button></div>"
    )
    .join("");

  return [
    '<h2 class="card-title" style="margin-bottom:12px;">' + escapeHtml(t("admin.navTaxonomy", {}, uiLang)) + "</h2>",
    '<div class="two-col-grid" style="align-items:end;margin-bottom:16px;">',
    '  <div class="field" style="margin-bottom:0;"><label for="taxNewLevelName">' + escapeHtml(t("library.levels", {}, uiLang)) + '</label><input type="text" id="taxNewLevelName" placeholder="' + escapeHtml(t("admin.addLevelPlaceholder", {}, uiLang)) + '"></div>',
    '  <div><button type="button" class="btn btn-primary" id="taxAddLevelBtn">' + escapeHtml(t("admin.addLevelBtn", {}, uiLang)) + "</button></div>",
    "</div>",
    '<h3 style="margin:12px 0 8px;">' + escapeHtml(t("library.levels", {}, uiLang)) + "</h3>",
    '<div class="pill-list" style="margin-bottom:16px;">' + levelChips + "</div>",
    '<h3 style="margin:12px 0 8px;">' + escapeHtml(t("library.lessons", {}, uiLang)) + "</h3>",
    groupedHtml,
    '<div class="action-bar" style="margin-top:14px;">',
    '  <button type="button" class="btn btn-primary" id="taxSaveCatalogBtn">' + escapeHtml(t("common.save", {}, uiLang)) + " (catalog.json → GitHub)</button>",
    '  <button type="button" class="btn" id="taxScanRepoBtn">' + escapeHtml(t("admin.scanRepoBtn", {}, uiLang)) + "</button>",
    "</div>",
    auditHtml
  ].join("\n");
}

function renderCustomTypesTab() {
  const uiLang = getActiveUiLanguage();
  const types = adminState.customTypes || [];

  const patternOpts = VALID_ANSWER_PATTERNS.map(
    (p) => '<option value="' + p + '">' + escapeHtml(t("admin.patterns." + p, {}, uiLang)) + "</option>"
  ).join("");
  const layoutOpts = VALID_PRINT_LAYOUTS.map(
    (ly) => '<option value="' + ly + '">' + escapeHtml(t("admin.printLayouts." + ly, {}, uiLang)) + "</option>"
  ).join("");
  const typeRows = types
    .map(
      (ct) =>
        "<tr>" +
        '<td class="mono">' + escapeHtml(ct.id) + "</td>" +
        "<td>" + escapeHtml(ct.labels?.en || ct.id) + "</td>" +
        "<td>" + escapeHtml(t("admin.patterns." + ct.pattern, {}, uiLang)) + "</td>" +
        "<td>" + escapeHtml(t("admin.printLayouts." + ct.printLayout, {}, uiLang)) + "</td>" +
        '<td style="display:flex;gap:6px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-sm" data-edit-ct="' + escapeHtml(ct.id) + '">' +
        escapeHtml(t("common.edit", {}, uiLang)) +
        "</button>" +
        '<button type="button" class="btn btn-sm" data-toggle-ct-archive="' + escapeHtml(ct.id) + '">' +
        escapeHtml(t(ct.archived ? "common.unarchive" : "common.archive", {}, uiLang)) +
        "</button></td></tr>"
    )
    .join("");

  return [
    '<h2 class="card-title" style="margin-bottom:12px;">' + escapeHtml(t("admin.customTypesTitle", {}, uiLang)) + "</h2>",
    '<div class="three-col-grid">',
    '  <div class="field"><label for="ctSlug">' + escapeHtml(t("admin.customTypeKey", {}, uiLang)) + '</label><input type="text" id="ctSlug" placeholder="e.g., error-spotting"></div>',
    '  <div class="field"><label for="ctEn">' + escapeHtml(t("admin.customTypeEn", {}, uiLang)) + '</label><input type="text" id="ctEn" placeholder="e.g., Error Spotting"></div>',
    '  <div class="field"><label for="ctZhHans">' + escapeHtml(t("admin.customTypeZhHans", {}, uiLang)) + '</label><input type="text" id="ctZhHans" placeholder="例如：病句改错"></div>',
    '  <div class="field"><label for="ctZhHant">' + escapeHtml(t("admin.customTypeZhHant", {}, uiLang)) + '</label><input type="text" id="ctZhHant" placeholder="例如：病句改錯"></div>',
    '  <div class="field"><label for="ctPattern">' + escapeHtml(t("admin.customTypePattern", {}, uiLang)) + '</label><select id="ctPattern">' + patternOpts + "</select></div>",
    '  <div class="field"><label for="ctLayout">' + escapeHtml(t("admin.customTypePrintLayout", {}, uiLang)) + '</label><select id="ctLayout">' + layoutOpts + "</select></div>",
    "</div>",
    '<div class="action-bar" style="margin-bottom:16px;">',
    '  <button type="button" class="btn btn-primary" id="ctAddBtn">' + escapeHtml(t("common.add", {}, uiLang)) + "</button>",
    '  <button type="button" class="btn" id="ctSaveGithubBtn">' + escapeHtml(t("common.save", {}, uiLang)) + " (custom-types.json → GitHub)</button>",
    "</div>",
    '<div class="report-table-wrap"><table class="report-table"><thead><tr>',
    "  <th>ID</th>",
    "  <th>" + escapeHtml(t("admin.customTypeEn", {}, uiLang)) + "</th>",
    "  <th>" + escapeHtml(t("admin.customTypePattern", {}, uiLang)) + "</th>",
    "  <th>" + escapeHtml(t("admin.customTypePrintLayout", {}, uiLang)) + "</th>",
    "  <th>" + escapeHtml(t("common.archive", {}, uiLang)) + "</th>",
    "</tr></thead><tbody>" + typeRows + "</tbody></table></div>"
  ].join("\n");
}

function renderIdentityTab() {
  const uiLang = getActiveUiLanguage();
  const idObj = getAppIdentity(adminState.appMeta);
  const aliases = Array.isArray(adminState.appMeta?.readingAliases) && adminState.appMeta.readingAliases.length > 0
    ? adminState.appMeta.readingAliases
    : DEFAULT_READING_ALIASES;
  const labelMap = {
    ...DEFAULT_READING_TAB_LABELS,
    ...(adminState.appMeta?.readingTabLabels || {})
  };
  const labelsText = Object.entries(labelMap)
    .map(([k, v]) => k + ": " + v)
    .join("\n");

  return [
    '<h2 class="card-title" style="margin-bottom:12px;">' + escapeHtml(t("admin.identitySectionTitle", {}, uiLang)) + "</h2>",
    '<div class="two-col-grid">',
    '  <div class="field"><label for="idAuthor">' + escapeHtml(t("admin.authorField", {}, uiLang)) + '</label><input type="text" id="idAuthor" value="' + escapeHtml(idObj.authorName) + '"></div>',
    '  <div class="field"><label for="idVersion">' + escapeHtml(t("admin.versionField", {}, uiLang)) + '</label><input type="text" id="idVersion" value="' + escapeHtml(idObj.version) + '"></div>',
    "</div>",
    '<div class="field"><label for="idReadingAliases">' + escapeHtml(t("admin.readingAliasesLabel", {}, uiLang)) + '</label><input type="text" id="idReadingAliases" value="' + escapeHtml(aliases.join(", ")) + '"></div>',
    '<div class="field"><label for="idReadingLabels">' + escapeHtml(t("admin.readingLabelsLabel", {}, uiLang)) + '</label><textarea id="idReadingLabels" class="mono" style="min-height:130px;">' + escapeHtml(labelsText) + "</textarea></div>",
    '<p style="font-size:0.88rem;color:var(--text-muted);">' + escapeHtml(formatIdentityFooter(uiLang, idObj)) + "</p>",
    '<button type="button" class="btn btn-primary" id="idSaveBtn">' + escapeHtml(t("admin.saveIdentityToRepo", {}, uiLang)) + "</button>"
  ].join("\n");
}

function parseOcrTableText(rawText) {
  const lines = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  return lines
    .filter((l) => !/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(l))
    .map((line) => {
      if (line.includes("|")) {
        return line
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      }
      if (line.includes("\t")) {
        return line.split("\t").map((c) => c.trim());
      }
      return line.split(/\s{2,}/).map((c) => c.trim());
    });
}

function serializeMarkdownTable(rows, headerMode = "empty") {
  if (!Array.isArray(rows) || !rows.length) return "";
  const colCount = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 1)));
  const norm = (r) =>
    Array.from({ length: colCount }, (_, i) => String((r && r[i]) || "").trim());
  const sep = "| " + Array.from({ length: colCount }, () => "---").join(" | ") + " |";
  const formatRow = (r) => "| " + norm(r).join(" | ") + " |";
  if (headerMode === "with" && rows.length >= 1) {
    return [formatRow(rows[0]), sep, ...rows.slice(1).map(formatRow)].join("\n");
  }
  if (headerMode === "none") {
    return rows.map(formatRow).join("\n");
  }
  const emptyHead = "| " + Array.from({ length: colCount }, () => "").join(" | ") + " |";
  return [emptyHead, sep, ...rows.map(formatRow)].join("\n");
}

function buildGeneratedMarkdown(g) {
  syncMdGenDerived(g);
  const fm = [
    "---",
    "id: " + yamlScalar(g.id),
    "title: " + yamlScalar(g.title),
    "level_id: " + yamlScalar(g.levelId),
    "level: " + yamlScalar(g.level),
    "subject_id: " + yamlScalar(g.subjectId),
    "subject: " + yamlScalar(g.subject),
    "book_id: " + yamlScalar(g.bookId),
    "book: " + yamlScalar(g.book),
    "term: " + yamlScalar(g.term),
    "language: " + yamlScalar(g.language),
    "---"
  ];
  const parts = [fm.join("\n"), "# " + g.title];

  if (String(g.readingBody || "").trim()) {
    parts.push("## " + (g.readingHeading || "Full Lesson") + "\n" + String(g.readingBody).trim());
  }

  for (const card of g.cards || []) {
    const heading = String(card.title || "").trim();
    const body = String(card.body || "").trim();
    const tblMd = serializeMarkdownTable(card.rows || [], card.headerMode || "empty");
    if (!heading && !body && !tblMd) continue;
    const secParts = [];
    if (body) secParts.push(body);
    if (tblMd) secParts.push(tblMd);
    parts.push("## " + (heading || "Notes") + "\n" + secParts.join("\n\n"));
  }

  if ((g.questions || []).length > 0) {
    const qBlocks = g.questions.map((q, idx) => {
      const slug = String(q.typeSlug || "identification").trim() || "identification";
      const lines = ["### " + (idx + 1) + ". [" + slug + "]"];
      const promptParts = [];
      if (slug === "pianpang" && String(q.sharedBank || "").trim()) {
        promptParts.push("（" + String(q.sharedBank).trim() + "）");
      } else if ((slug === "xuanliangci" || slug === "wanxingtiankong") && String(q.sharedBank || "").trim()) {
        const prefixLabel = slug === "xuanliangci" ? "选量词：" : "选词：";
        promptParts.push("（" + prefixLabel + String(q.sharedBank).trim() + "）");
      }
      if (String(q.prompt || "").trim()) promptParts.push(String(q.prompt).trim());
      if (promptParts.length) lines.push(promptParts.join(" "));
      if (String(q.image || "").trim()) {
        lines.push("**Image:** " + String(q.image).trim());
      }
      if (slug !== "zuju" && String(q.pinyin || "").trim()) {
        lines.push("**Pinyin:** " + String(q.pinyin).trim());
      }
      let ans = String(q.answer || "").trim();
      if (slug === "lianxianchengzi" && String(q.rightPart || "").trim()) {
        const comb = String(q.combinedChar || "").trim();
        ans = comb ? String(q.rightPart).trim() + "（" + comb + "）" : String(q.rightPart).trim();
      } else if (slug === "xuanliangci" || slug === "wanxingtiankong") {
        ans = ans.replace(/\s*[;；]\s*/g, "；");
      }
      if (ans) lines.push("**Answer:** " + ans);
      return lines.join("\n");
    });
    parts.push("## Questions\n\n" + qBlocks.join("\n\n"));
  }

  return parts.join("\n\n") + "\n";
}

function getMdGenTypeOrder(subjectId) {
  const zhSlugs = [
    "shengci", "zuci", "dapeiduanyu", "pianpang", "lianxianchengzi",
    "xuanliangci", "xuancitiankong", "wanxingtiankong",
    "zuju", "wanchengjuzi", "koutoubiaoda", "zuowen"
  ];
  const base = ["multiple-choice", "true-false", "modified-true-false", "identification", "matching", "fill-in-blanks", "short-essay"];
  const customIds = (adminState.customTypes || []).filter((c) => !c.archived).map((c) => c.id);
  const preset = SUBJECT_PRESETS.find((p) => p.id === subjectId);
  const preferred = preset?.zhDept ? zhSlugs : base;
  return Array.from(new Set([...preferred, ...base, ...customIds]));
}

function buildMdGenFrontmatterBlock(g) {
  syncMdGenDerived(g);
  const preset = SUBJECT_PRESETS.find((p) => p.id === g.subjectId) || SUBJECT_PRESETS[0];
  const defaultKind = g.isReview
    ? "review"
    : preset.id === "filipino"
    ? "pagbasa"
    : preset.id === "english"
    ? "story"
    : "lesson";
  const kindVal = String(g.contentKind || defaultKind).trim();
  return [
    "---",
    "id: " + yamlScalar(g.id),
    "title: " + yamlScalar(g.title),
    "level: " + yamlScalar(g.level),
    "level_id: " + yamlScalar(g.levelId),
    "subject: " + yamlScalar(g.subject),
    "subject_id: " + yamlScalar(g.subjectId),
    "book: " + yamlScalar(g.book),
    "book_id: " + yamlScalar(g.bookId),
    "term: " + yamlScalar(g.term),
    "language: " + yamlScalar(g.language),
    "content_kind: " + yamlScalar(kindVal),
    "---"
  ].join("\n");
}

async function fetchSubjectPromptTemplate(subjectId) {
  const preset = SUBJECT_PRESETS.find((p) => p.id === subjectId);
  const candidates = preset?.zhDept
    ? ["chinese.md"]
    : subjectId === "filipino"
    ? ["filipino.md"]
    : [String(subjectId || "default") + ".md", "default.md"];
  const unique = Array.from(new Set(candidates));
  for (const name of unique) {
    try {
      const res = await fetch("../library/prompts/" + encodeURIComponent(name), { cache: "no-cache" });
      if (res && res.ok) {
        return { filename: name, text: await res.text() };
      }
    } catch {
      // Try next fallback candidate
    }
  }
  return { filename: unique[unique.length - 1], text: "" };
}

function renderMdGenTab() {
  const uiLang = getActiveUiLanguage();
  const g = adminState.mdGen;
  syncMdGenDerived(g);
  const rawMd = buildGeneratedMarkdown(g);
  const parsed = parseLessonMarkdown(rawMd, adminState.customTypes, adminState.appMeta);
  const typeCounts = new Map();
  const warnings = [];
  const knownTypes = new Set(getMdGenTypeOrder(g.subjectId));

  (g.questions || []).forEach((q, idx) => {
    const slug = String(q.typeSlug || "identification").trim();
    typeCounts.set(slug, (typeCounts.get(slug) || 0) + 1);
    if (!knownTypes.has(slug)) {
      warnings.push(t("admin.mdGen.warnUnknownType", { num: idx + 1, type: slug }, uiLang));
    }
    if (slug === "zuju" && String(q.pinyin || "").trim()) {
      q.pinyin = "";
      warnings.push(t("admin.mdGen.warnZujuPinyin", { num: idx + 1 }, uiLang));
    }
    const effectiveAns =
      slug === "lianxianchengzi"
        ? String(q.rightPart || q.answer || "").trim()
        : String(q.answer || "").trim();
    if (!effectiveAns) {
      warnings.push(t("admin.mdGen.warnMissingAnswer", { num: idx + 1 }, uiLang));
    }
  });

  const levelOpts = Array.from({ length: 12 }, (_, i) => {
    const id = "grade-" + (i + 1);
    return '<option value="' + id + '"' + (g.levelId === id ? " selected" : "") + ">Grade " + (i + 1) + "</option>";
  }).join("");

  const subjectOpts = SUBJECT_PRESETS.map(
    (p) => '<option value="' + p.id + '"' + (g.subjectId === p.id ? " selected" : "") + ">" + escapeHtml(p.id + " — " + p.label) + "</option>"
  ).join("");
  const curPreset = SUBJECT_PRESETS.find((p) => p.id === g.subjectId) || SUBJECT_PRESETS[0];
  const altChips = (curPreset.alts || [])
    .map(
      (alt) =>
        '<button type="button" class="btn btn-sm" data-mdgen-subject-alt="' + escapeHtml(alt) + '">' + escapeHtml(alt) + "</button>"
    )
    .join("");

  const termChips = TERM_PRESET_GROUPS.flat()
    .map(
      (tm) =>
        '<button type="button" class="btn btn-sm" data-mdgen-term-pick="' + escapeHtml(tm) + '">' + escapeHtml(tm) + "</button>"
    )
    .join("");

  const viewSwitcher =
    '<div class="action-bar" style="margin-bottom:12px;">' +
    '<button type="button" class="btn btn-sm ' + (g.viewMode === "edit" ? "btn-primary" : "") + '" data-mdgen-view="edit">' + escapeHtml(t("admin.mdGen.viewEdit", {}, uiLang)) + "</button>" +
    '<button type="button" class="btn btn-sm ' + (g.viewMode === "preview" ? "btn-primary" : "") + '" data-mdgen-view="preview">' + escapeHtml(t("admin.mdGen.viewPreview", {}, uiLang)) + "</button>" +
    '<button type="button" class="btn btn-sm ' + (g.viewMode === "raw" ? "btn-primary" : "") + '" data-mdgen-view="raw">' + escapeHtml(t("admin.mdGen.viewRaw", {}, uiLang)) + "</button>" +
    '<span class="badge" style="margin-left:auto;">' + escapeHtml(t("admin.mdGen.itemCountBadge", { count: parsed.items.length }, uiLang)) + "</span>" +
    "</div>";

  let stageHtml = "";
  if (g.viewMode === "raw") {
    stageHtml = '<textarea class="mono" readonly style="min-height:320px;width:100%;">' + escapeHtml(rawMd) + "</textarea>";
  } else if (g.viewMode === "preview") {
    const countPills = [...typeCounts.entries()]
      .map(([k, v]) => '<span class="badge">' + escapeHtml(k + ": " + v) + "</span>")
      .join(" ");
    const warnHtml = warnings.length
      ? '<div class="notice notice-warning" style="margin:10px 0;">' + warnings.map((w) => "<div>" + escapeHtml(w) + "</div>").join("") + "</div>"
      : "";
    const previewItems = parsed.items
      .map(
        (it, i) =>
          '<div style="padding:8px 0;border-bottom:1px solid var(--border,#e5e7eb);"><strong>' +
          (i + 1) + ". [" + escapeHtml(it.typeId) + "]</strong> " +
          escapeHtml(it.prompt) +
          (it.answer ? '<div style="font-size:0.88rem;color:var(--text-muted);">→ ' + escapeHtml(it.answer) + "</div>" : "") +
          "</div>"
      )
      .join("");
    stageHtml =
      '<div style="margin-bottom:8px;"><strong>' + escapeHtml(parsed.meta.lessonTitle) + '</strong> <small class="mono">(' + escapeHtml(parsed.meta.lessonId) + ")</small></div>" +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">' + countPills + "</div>" +
      warnHtml +
      previewItems;
  } else {
    const formulaBar = FORMULA_QUICK_SYMBOLS.map(
      (sym) => '<button type="button" class="btn btn-sm" data-mdgen-insert-sym="' + escapeHtml(sym) + '">' + escapeHtml(sym) + "</button>"
    ).join("");
    const cardTitleChips = CARD_TITLE_QUICK_PICKS.map(
      (lbl) => '<button type="button" class="btn btn-sm" data-mdgen-card-pick="' + escapeHtml(lbl) + '">' + escapeHtml(lbl) + "</button>"
    ).join("");

    const cardsHtml = (g.cards || [])
      .map((card, cIdx) => {
        const rows = card.rows || [];
        const expectedCols = rows[0] ? rows[0].length : 0;
        const mismatchHtml = rows
          .map((r, rIdx) =>
            rIdx > 0 && r.length !== expectedCols
              ? '<div class="notice notice-warning" style="margin-top:4px;">' +
                escapeHtml(t("admin.mdGen.rowMismatchWarn", { row: rIdx + 1, cols: r.length, expected: expectedCols }, uiLang)) +
                "</div>"
              : ""
          )
          .join("");
        const colControls =
          expectedCols > 0
            ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">' +
              Array.from({ length: expectedCols }, (_, col) =>
                '<span class="badge" style="display:inline-flex;align-items:center;gap:4px;">' +
                "C" + (col + 1) +
                (col > 0 ? ' <button type="button" class="btn btn-sm" data-mdgen-col-swap="' + cIdx + ":" + col + ':-1">←</button>' : "") +
                (col < expectedCols - 1 ? ' <button type="button" class="btn btn-sm" data-mdgen-col-swap="' + cIdx + ":" + col + ':1">→</button>' : "") +
                ' <button type="button" class="btn btn-sm btn-danger" style="margin-left:6px;" data-mdgen-col-del="' + cIdx + ":" + col + '">×</button>' +
                "</span>"
              ).join("") +
              "</div>"
            : "";
        return (
          '<div style="border:1px solid var(--border,#cbd5e1);border-radius:8px;padding:10px;margin-bottom:10px;">' +
          '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">' +
          '<input type="text" data-mdgen-card-field="' + cIdx + ':title" value="' + escapeHtml(card.title || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.cardTitlePlaceholder", {}, uiLang)) + '" style="flex:1;">' +
          '<button type="button" class="btn btn-sm btn-danger" style="margin-left:8px;" data-mdgen-card-del="' + cIdx + '">' + escapeHtml(t("common.delete", {}, uiLang)) + "</button>" +
          "</div>" +
          '<textarea data-mdgen-card-field="' + cIdx + ':body" placeholder="' + escapeHtml(t("admin.mdGen.cardBodyPlaceholder", {}, uiLang)) + '" style="min-height:64px;width:100%;margin-bottom:6px;">' + escapeHtml(card.body || "") + "</textarea>" +
          '<textarea data-mdgen-card-ocr="' + cIdx + '" placeholder="' + escapeHtml(t("admin.mdGen.ocrPastePlaceholder", {}, uiLang)) + '" style="min-height:64px;width:100%;">' + escapeHtml(card.ocrRaw || "") + "</textarea>" +
          '<div style="margin-top:6px;">' +
          '<select data-mdgen-card-field="' + cIdx + ':headerMode">' +
          '<option value="empty"' + ((card.headerMode || "empty") === "empty" ? " selected" : "") + ">" + escapeHtml(t("admin.mdGen.headerModeEmpty", {}, uiLang)) + "</option>" +
          '<option value="with"' + (card.headerMode === "with" ? " selected" : "") + ">" + escapeHtml(t("admin.mdGen.headerModeWith", {}, uiLang)) + "</option>" +
          '<option value="none"' + (card.headerMode === "none" ? " selected" : "") + ">" + escapeHtml(t("admin.mdGen.headerModeNone", {}, uiLang)) + "</option>" +
          "</select></div>" +
          colControls +
          mismatchHtml +
          "</div>"
        );
      })
      .join("");

    const slugList = getMdGenTypeOrder(g.subjectId);
    const questionsHtml = (g.questions || [])
      .map((q, qIdx) => {
        const slug = String(q.typeSlug || "identification");
        const slugOpts = slugList
          .map((s) => '<option value="' + escapeHtml(s) + '"' + (slug === s ? " selected" : "") + ">" + escapeHtml(s) + "</option>")
          .join("");
        const showBank = slug === "pianpang" || slug === "xuanliangci" || slug === "wanxingtiankong";
        const isLianxian = slug === "lianxianchengzi";
        return (
          '<div style="border:1px solid var(--border,#cbd5e1);border-radius:8px;padding:10px;margin-bottom:10px;">' +
          '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">' +
          "<strong>#" + (qIdx + 1) + "</strong>" +
          '<select data-mdgen-q-field="' + qIdx + ':typeSlug" style="flex:1;">' + slugOpts + "</select>" +
          '<button type="button" class="btn btn-sm btn-danger" style="margin-left:8px;" data-mdgen-q-del="' + qIdx + '">' + escapeHtml(t("common.delete", {}, uiLang)) + "</button>" +
          "</div>" +
          (showBank
            ? '<input type="text" data-mdgen-q-field="' + qIdx + ':sharedBank" value="' + escapeHtml(q.sharedBank || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.sharedBankPlaceholder", {}, uiLang)) + '" style="width:100%;margin-bottom:6px;">'
            : "") +
          '<textarea data-mdgen-q-field="' + qIdx + ':prompt" placeholder="Prompt" style="min-height:56px;width:100%;margin-bottom:6px;">' + escapeHtml(q.prompt || "") + "</textarea>" +
          '<input type="text" data-mdgen-q-field="' + qIdx + ':image" value="' + escapeHtml(q.image || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.imagePlaceholder", { id: g.id }, uiLang)) + '" style="width:100%;margin-bottom:6px;">' +
          (slug !== "zuju"
            ? '<input type="text" data-mdgen-q-field="' + qIdx + ':pinyin" value="' + escapeHtml(q.pinyin || "") + '" placeholder="Pinyin" style="width:100%;margin-bottom:6px;">'
            : "") +
          (isLianxian
            ? '<div class="two-col-grid"><input type="text" data-mdgen-q-field="' + qIdx + ':rightPart" value="' + escapeHtml(q.rightPart || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.rightPartPlaceholder", {}, uiLang)) + '"><input type="text" data-mdgen-q-field="' + qIdx + ':combinedChar" value="' + escapeHtml(q.combinedChar || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.combinedCharPlaceholder", {}, uiLang)) + '"></div>'
            : '<input type="text" data-mdgen-q-field="' + qIdx + ':answer" value="' + escapeHtml(q.answer || "") + '" placeholder="' + escapeHtml(t("admin.mdGen.answerPlaceholder", {}, uiLang)) + '" style="width:100%;">') +
          "</div>"
        );
      })
      .join("");
    stageHtml =
      '<div class="three-col-grid">' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.levelIdLabel", {}, uiLang)) + '</label><select data-mdgen-field="levelId">' + levelOpts + "</select></div>" +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.levelDisplayLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="level" value="' + escapeHtml(g.level) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.subjectPresetLabel", {}, uiLang)) + '</label><select data-mdgen-field="subjectId">' + subjectOpts + "</select></div>" +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.subjectDisplayLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="subject" value="' + escapeHtml(g.subject) + '">' + (altChips ? '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">' + altChips + "</div>" : "") + "</div>" +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.abbrLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="abbr" value="' + escapeHtml(g.abbr) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.slugLabel", {}, uiLang)) + '</label><input type="text" class="mono" data-mdgen-field="bookGradeSlug" value="' + escapeHtml(g.bookGradeSlug) + '"></div>' +
      "</div>" +
      '<div class="action-bar" style="margin-bottom:10px;align-items:center;">' +
      '<button type="button" class="btn btn-sm ' + (g.groupMode === "chapter" ? "btn-primary" : "") + '" data-mdgen-gmode="chapter">' + escapeHtml(t("admin.mdGen.modeChapter", {}, uiLang)) + "</button>" +
      '<button type="button" class="btn btn-sm ' + (g.groupMode === "book" ? "btn-primary" : "") + '" data-mdgen-gmode="book">' + escapeHtml(t("admin.mdGen.modeBook", {}, uiLang)) + "</button>" +
      '<label style="display:inline-flex;align-items:center;gap:6px;margin-left:8px;"><input type="checkbox" data-mdgen-field="isReview"' + (g.isReview ? " checked" : "") + "> " + escapeHtml(t("admin.mdGen.reviewToggle", {}, uiLang)) + "</label>" +
      "</div>" +
      '<div class="three-col-grid">' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.groupNumLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="groupNum" value="' + escapeHtml(g.groupNum) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.groupNameLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="groupName" value="' + escapeHtml(g.groupName) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.lessonNumLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="lessonNum" value="' + escapeHtml(g.lessonNum) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.lessonNameLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="lessonName" value="' + escapeHtml(g.lessonName) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.lessonSlugLabel", {}, uiLang)) + '</label><input type="text" class="mono" data-mdgen-field="lessonSlug" value="' + escapeHtml(g.lessonSlug) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.termLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="term" value="' + escapeHtml(g.term) + '"></div>' +
      "</div>" +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">' + termChips + "</div>" +
      '<div class="three-col-grid">' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.idLabel", {}, uiLang)) + '</label><input type="text" class="mono" data-mdgen-field="id" value="' + escapeHtml(g.id) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.filenameLabel", {}, uiLang)) + '</label><input type="text" class="mono" data-mdgen-field="filename" value="' + escapeHtml(g.filename) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.titleLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="title" value="' + escapeHtml(g.title) + '"></div>' +
      "</div>" +
      '<div class="two-col-grid">' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.readingHeadingLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="readingHeading" value="' + escapeHtml(g.readingHeading) + '"></div>' +
      '  <div class="field"><label>' + escapeHtml(t("admin.mdGen.langLabel", {}, uiLang)) + '</label><input type="text" data-mdgen-field="language" value="' + escapeHtml(g.language) + '"></div>' +
      "</div>" +
      '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;">' + formulaBar + "</div>" +
      '<div class="field"><label>' + escapeHtml(t("admin.mdGen.readingBodyLabel", {}, uiLang)) + '</label><textarea data-mdgen-field="readingBody" style="min-height:110px;">' + escapeHtml(g.readingBody) + "</textarea></div>" +
      '<h3 style="margin:12px 0 6px;">' + escapeHtml(t("admin.mdGen.cardsHeading", {}, uiLang)) + "</h3>" +
      '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;">' + cardTitleChips + "</div>" +
      cardsHtml +
      '<button type="button" class="btn btn-sm" id="mdGenAddCardBtn" style="margin-bottom:12px;">' + escapeHtml(t("admin.mdGen.addCardBtn", {}, uiLang)) + "</button>" +
      '<h3 style="margin:12px 0 6px;">' + escapeHtml(t("admin.mdGen.questionsHeading", {}, uiLang)) + "</h3>" +
      questionsHtml +
      '<button type="button" class="btn btn-sm" id="mdGenAddQuestionBtn">' + escapeHtml(t("admin.mdGen.addQuestionBtn", {}, uiLang)) + "</button>";
  }

  const copyNoticeHtml = g.promptNotice
    ? '<div class="notice notice-success" style="margin-bottom:8px;">' + escapeHtml(g.promptNotice) + "</div>"
    : "";
  const copyFallbackHtml = g.promptFallbackText
    ? '<div class="field" style="margin-bottom:10px;"><label>' +
      escapeHtml(t("admin.mdGen.copyPromptFallbackTitle", {}, uiLang)) +
      '</label><textarea id="mdGenPromptFallbackBox" class="mono" style="min-height:160px;width:100%;">' +
      escapeHtml(g.promptFallbackText) +
      "</textarea></div>"
    : "";

  return (
    '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
    '  <h2 class="card-title" style="margin:0;">' + escapeHtml(t("admin.mdGen.title", {}, uiLang)) + "</h2>" +
    '  <button type="button" class="btn btn-sm" id="mdGenCopyPromptBtn">' + escapeHtml(t("admin.mdGen.copyPromptBtn", {}, uiLang)) + "</button>" +
    "</div>" +
    copyNoticeHtml +
    copyFallbackHtml +
    viewSwitcher +
    stageHtml +
    '<div class="action-bar" style="margin-top:14px;">' +
    '  <button type="button" class="btn btn-primary" id="mdGenPushToUploadBtn">' + escapeHtml(t("admin.mdGen.pushToUploadBtn", {}, uiLang)) + "</button>" +
    '  <button type="button" class="btn btn-danger" id="mdGenClearDraftBtn" style="margin-left:auto;">' + escapeHtml(t("admin.mdGen.clearDraftBtn", {}, uiLang)) + "</button>" +
    "</div>"
  );
}

function renderAdminActiveTab() {
  const stage = document.getElementById("adminTabStage");
  if (adminState.activeTab === "github") stage.innerHTML = renderGithubTab();
  else if (adminState.activeTab === "mdGen") stage.innerHTML = renderMdGenTab();
  else if (adminState.activeTab === "upload") stage.innerHTML = renderUploadTab();
  else if (adminState.activeTab === "taxonomy") stage.innerHTML = renderTaxonomyTab();
  else if (adminState.activeTab === "customTypes") stage.innerHTML = renderCustomTypesTab();
  else if (adminState.activeTab === "identity") stage.innerHTML = renderIdentityTab();
}

function openAdminAboutModal() {
  const uiLang = getActiveUiLanguage();
  const identity = getAppIdentity(adminState.appMeta);
  const root = document.getElementById("adminModalRoot");
  const card = document.getElementById("adminModalCard");
  card.innerHTML = [
    '<div class="modal-header">',
    '  <h3 class="modal-title">' + escapeHtml(t("about.title", {}, uiLang)) + "</h3>",
    '  <button type="button" class="btn btn-sm btn-ghost" id="closeAdminModalBtn">✕</button>',
    "</div>",
    "<p><strong>" + escapeHtml(formatAppTitleWithVersion(identity)) + "</strong></p>",
    "<p>" + escapeHtml(formatIdentityFooter(uiLang, identity)) + "</p>",
    "<p>" + escapeHtml(t("about.description", {}, uiLang)) + "</p>"
  ].join("\n");
  root.classList.remove("hidden");
}

function syncPathInputIfAuto() {
  const d = adminState.uploadDraft;
  if (d.pathManuallyEdited) return;
  d.path = buildSuggestedRepoPath(d);
  const pathInput = document.getElementById("upPath");
  if (pathInput) pathInput.value = d.path;
}

function bindAdminEvents() {
  document.getElementById("adminThemeSelect").addEventListener("change", (e) => {
    const prefs = updateDevicePreferences({ theme: e.target.value });
    applyThemePreference(prefs.theme);
  });

  document.getElementById("adminLangSelect").addEventListener("change", () => {
    setUiLanguagePreference(document.getElementById("adminLangSelect").value);
    renderAdminTopbar();
    renderAdminActiveTab();
  });

  document.getElementById("adminAboutBtn").addEventListener("click", openAdminAboutModal);
  document.getElementById("adminModalRoot").addEventListener("click", (e) => {
    if (e.target.id === "adminModalRoot" || e.target.id === "closeAdminModalBtn") {
      document.getElementById("adminModalRoot").classList.add("hidden");
    }
  });

  document.getElementById("adminNavTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    adminState.activeTab = btn.dataset.tab;
    renderAdminTopbar();
    renderAdminActiveTab();
  });

  const stage = document.getElementById("adminTabStage");

  stage.addEventListener("input", (e) => {
    const d = adminState.uploadDraft;
    if (e.target.id === "upSubject") {
      d.subject = e.target.value;
      syncPathInputIfAuto();
    } else if (e.target.id === "upBook") {
      d.book = e.target.value;
      syncPathInputIfAuto();
    } else if (e.target.id === "upTerm") {
      d.term = e.target.value;
    } else if (e.target.id === "upTitle") {
      d.title = e.target.value;
      syncPathInputIfAuto();
    } else if (e.target.id === "upPath") {
      d.path = e.target.value;
      d.pathManuallyEdited = true;
    } else if (e.target.id === "upMarkdown") {
      d.markdown = e.target.value;
      d.validation = null;
    } else if (e.target.dataset.lessonTermId) {
      const target = (adminState.catalog.lessons || []).find(
        (l) => l.id === e.target.dataset.lessonTermId
      );
      if (target) target.term = e.target.value;
    } else if (e.target.dataset.mdgenField) {
      const g = adminState.mdGen;
      const f = e.target.dataset.mdgenField;
      const val = e.target.value;
      const lockable = new Set(["level", "subject", "bookGradeSlug", "bookId", "language", "readingHeading", "id", "filename", "title"]);
      g[f] = val;
      if (lockable.has(f)) {
        g.touched[f] = String(val || "").trim() !== "";
      }
      if (f === "groupName") g.book = val;
      syncMdGenDerived(g);
      saveMdGenMemory(g);
    } else if (e.target.dataset.mdgenCardField) {
      const [cIdxStr, key] = e.target.dataset.mdgenCardField.split(":");
      const card = adminState.mdGen.cards[Number(cIdxStr)];
      if (card) card[key] = e.target.value;
    } else if (e.target.dataset.mdgenCardOcr !== undefined) {
      const card = adminState.mdGen.cards[Number(e.target.dataset.mdgenCardOcr)];
      if (card) {
        card.ocrRaw = e.target.value;
        card.rows = parseOcrTableText(e.target.value);
      }
    } else if (e.target.dataset.mdgenQField) {
      const [qIdxStr, key] = e.target.dataset.mdgenQField.split(":");
      const q = adminState.mdGen.questions[Number(qIdxStr)];
      if (q) q[key] = e.target.value;
    }
  });

  stage.addEventListener("change", async (e) => {
    const d = adminState.uploadDraft;
    if (e.target.id === "upLevel") {
      d.levelId = e.target.value;
      syncPathInputIfAuto();
      renderAdminActiveTab();
    } else if (e.target.id === "upLang") {
      d.language = e.target.value;
    } else if (e.target.id === "upFileInput") {
      const file = e.target.files?.[0];
      if (!file) return;
      d.markdown = await file.text();
      d.pathManuallyEdited = false;
      d.validation = validateLessonMarkdown(d.markdown, adminState.customTypes, adminState.appMeta);
      if (d.validation.parsed?.meta) applyFrontmatterToDraft(d.validation.parsed.meta);
      if (!d.title) {
        d.title = file.name.replace(/\.md$/i, "");
        d.path = buildSuggestedRepoPath(d);
      }
      renderAdminActiveTab();
    } else if (e.target.dataset.mdgenField) {
      const g = adminState.mdGen;
      const f = e.target.dataset.mdgenField;
      if (f === "isReview") g.isReview = Boolean(e.target.checked);
      else g[f] = e.target.value;
      syncMdGenDerived(g);
      saveMdGenMemory(g);
      renderAdminActiveTab();
    } else if (e.target.dataset.mdgenQField) {
      const [qIdxStr, key] = e.target.dataset.mdgenQField.split(":");
      const q = adminState.mdGen.questions[Number(qIdxStr)];
      if (q) {
        q[key] = e.target.value;
        if (key === "typeSlug" && q.typeSlug === "zuju") q.pinyin = "";
        if (key === "typeSlug" && q.typeSlug === "pianpang" && !q.sharedBank) {
          const prev = adminState.mdGen.questions.find((x) => x.typeSlug === "pianpang" && x.sharedBank);
          if (prev) q.sharedBank = prev.sharedBank;
        }
        renderAdminActiveTab();
      }
    } else if (e.target.dataset.mdgenCardField) {
      const [cIdxStr, key] = e.target.dataset.mdgenCardField.split(":");
      const card = adminState.mdGen.cards[Number(cIdxStr)];
      if (card) {
        card[key] = e.target.value;
        renderAdminActiveTab();
      }
    }
  });

    stage.addEventListener("click", async (e) => {
    const uiLang = getActiveUiLanguage();
    const btn = e.target.closest("button");
    if (!btn) return;

    if (btn.id === "mdGenCopyPromptBtn") {
      const g = adminState.mdGen;
      const loaded = await fetchSubjectPromptTemplate(g.subjectId);
      if (!loaded.text) {
        g.promptNotice = "";
        g.promptFallbackText = "";
        alert(t("admin.mdGen.copyPromptMissing", { file: loaded.filename }, uiLang));
        renderAdminActiveTab();
        return;
      }
      const combined = buildMdGenFrontmatterBlock(g) + "\n\n" + loaded.text.trim() + "\n";
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
          throw new Error("Clipboard unavailable");
        }
        await navigator.clipboard.writeText(combined);
        g.promptFallbackText = "";
        g.promptNotice = t("admin.mdGen.copyPromptSuccess", { file: loaded.filename }, uiLang);
      } catch {
        g.promptNotice = "";
        g.promptFallbackText = combined;
      }
      renderAdminActiveTab();
      const box = document.getElementById("mdGenPromptFallbackBox");
      if (box) {
        box.focus();
        box.select();
      }
      return;
    } else if (btn.dataset.mdgenView) {
      adminState.mdGen.viewMode = btn.dataset.mdgenView;
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenGmode) {
      adminState.mdGen.groupMode = btn.dataset.mdgenGmode;
      syncMdGenDerived(adminState.mdGen);
      saveMdGenMemory(adminState.mdGen);
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenSubjectAlt) {
      adminState.mdGen.subject = btn.dataset.mdgenSubjectAlt;
      adminState.mdGen.touched.subject = true;
      saveMdGenMemory(adminState.mdGen);
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenTermPick) {
      adminState.mdGen.term = btn.dataset.mdgenTermPick;
      saveMdGenMemory(adminState.mdGen);
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenInsertSym) {
      adminState.mdGen.readingBody = (adminState.mdGen.readingBody || "") + btn.dataset.mdgenInsertSym;
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenCardPick) {
      adminState.mdGen.cards.push({ title: btn.dataset.mdgenCardPick, body: "", ocrRaw: "", rows: [], headerMode: "empty" });
      renderAdminActiveTab();
      return;
    } else if (btn.id === "mdGenAddCardBtn") {
      adminState.mdGen.cards.push({ title: "", body: "", ocrRaw: "", rows: [], headerMode: "empty" });
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenCardDel !== undefined) {
      const cIdx = Number(btn.dataset.mdgenCardDel);
      const card = adminState.mdGen.cards[cIdx];
      const hasContent = Boolean(card && (card.title?.trim() || card.body?.trim() || card.ocrRaw?.trim()));
      if (!confirmAdminAction("admin.mdGen.confirmDeleteCard", {}, hasContent)) return;
      adminState.mdGen.cards.splice(cIdx, 1);
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenColSwap) {
      const [cIdx, col, dir] = btn.dataset.mdgenColSwap.split(":").map(Number);
      const card = adminState.mdGen.cards[cIdx];
      if (card && Array.isArray(card.rows)) {
        const target = col + dir;
        card.rows = card.rows.map((r) => {
          const copy = [...r];
          if (target >= 0 && target < copy.length) {
            [copy[col], copy[target]] = [copy[target], copy[col]];
          }
          return copy;
        });
        card.ocrRaw = card.rows.map((r) => r.join(" | ")).join("\n");
        renderAdminActiveTab();
      }
      return;
    } else if (btn.dataset.mdgenColDel) {
      const [cIdx, col] = btn.dataset.mdgenColDel.split(":").map(Number);
      const card = adminState.mdGen.cards[cIdx];
      const colHasData = Boolean(card?.rows?.some((r) => String(r[col] || "").trim()));
      if (!confirmAdminAction("admin.mdGen.confirmDeleteCol", { col: col + 1 }, colHasData)) return;
      if (card && Array.isArray(card.rows)) {
        card.rows = card.rows.map((r) => r.filter((_, idx) => idx !== col)).filter((r) => r.length > 0);
        card.ocrRaw = card.rows.map((r) => r.join(" | ")).join("\n");
        renderAdminActiveTab();
      }
      return;
    } else if (btn.id === "mdGenAddQuestionBtn") {
      const defaultSlug = getMdGenTypeOrder(adminState.mdGen.subjectId)[0] || "identification";
      adminState.mdGen.questions.push({ typeSlug: defaultSlug, prompt: "", pinyin: "", answer: "", sharedBank: "", rightPart: "", combinedChar: "", image: "" });
      renderAdminActiveTab();
      return;
    } else if (btn.dataset.mdgenQDel !== undefined) {
      const qIdx = Number(btn.dataset.mdgenQDel);
      const q = adminState.mdGen.questions[qIdx];
      const hasContent = Boolean(q && (q.prompt?.trim() || q.answer?.trim() || q.rightPart?.trim() || q.image?.trim()));
      if (!confirmAdminAction("admin.mdGen.confirmDeleteQuestion", { num: qIdx + 1 }, hasContent)) return;
      adminState.mdGen.questions.splice(qIdx, 1);
      renderAdminActiveTab();
      return;
    } else if (btn.id === "mdGenClearDraftBtn") {
      const g = adminState.mdGen;
      const hasDraft = Boolean(g.readingBody.trim() || g.cards.length || g.questions.length);
      if (!confirmAdminAction("admin.mdGen.confirmClearDraft", {}, hasDraft)) return;
      adminState.mdGen = createInitialMdGenState();
      renderAdminActiveTab();
      return;
    } else if (btn.id === "mdGenPushToUploadBtn") {
      const g = adminState.mdGen;
      const md = buildGeneratedMarkdown(g);
      const d = adminState.uploadDraft;
      d.levelId = g.levelId;
      d.subject = g.subject;
      d.subjectId = g.subjectId;
      d.book = g.book;
      d.term = g.term;
      d.title = g.title;
      d.language = g.language;
      d.filename = g.filename;
      d.path = buildSuggestedRepoPath(d);
      d.pathManuallyEdited = false;
      d.markdown = md;
      d.validation = validateLessonMarkdown(md, adminState.customTypes, adminState.appMeta);
      adminState.activeTab = "upload";
      renderAdminTopbar();
      renderAdminActiveTab();
      return;
    }
    if (btn.id === "ghSaveBtn") {
      saveAdminGithubConfig({
        owner: document.getElementById("ghOwner").value,
        repo: document.getElementById("ghRepo").value,
        branch: document.getElementById("ghBranch").value,
        token: document.getElementById("ghToken").value
      });
      setAdminStatus(t("common.ready", {}, uiLang), "success");
      renderAdminActiveTab();
    } else if (btn.id === "ghClearTokenBtn") {
      const hasToken = Boolean(getAdminGithubConfig().token);
      if (!confirmAdminAction("admin.confirmClearToken", {}, hasToken)) return;
      clearAdminGithubToken();
      setAdminStatus(t("admin.clearToken", {}, uiLang), "info");
      renderAdminActiveTab();
    } else if (btn.id === "ghTestBtn") {
      try {
        saveAdminGithubConfig({
          owner: document.getElementById("ghOwner").value,
          repo: document.getElementById("ghRepo").value,
          branch: document.getElementById("ghBranch").value,
          token: document.getElementById("ghToken").value
        });
        await githubGetFile("library/catalog.json");
        await syncFromLocalOrGithub();
        setAdminStatus(t("admin.connectionOk", {}, uiLang), "success");
      } catch (err) {
        setAdminStatus(t("admin.connectionFail", {}, uiLang) + " (" + err.message + ")", "error");
      }
      renderAdminActiveTab();
    } else if (btn.id === "upRegenPathBtn") {
      adminState.uploadDraft.pathManuallyEdited = false;
      adminState.uploadDraft.path = buildSuggestedRepoPath(adminState.uploadDraft);
      renderAdminActiveTab();
    } else if (btn.id === "upChooseFileBtn") {
      document.getElementById("upFileInput").click();
    } else if (btn.id === "upClearMdBtn") {
      if (!confirmAdminAction("admin.confirmClearMd", {}, Boolean(adminState.uploadDraft.markdown.trim()))) return;
      adminState.uploadDraft.markdown = "";
      adminState.uploadDraft.validation = null;
      const mdEl = document.getElementById("upMarkdown");
      if (mdEl) mdEl.value = "";
      const fileEl = document.getElementById("upFileInput");
      if (fileEl) fileEl.value = "";
      renderAdminActiveTab();
    } else if (btn.id === "upValidateBtn") {
      const d = adminState.uploadDraft;
      let res = validateLessonMarkdown(d.markdown, adminState.customTypes, adminState.appMeta);
      if (res.fixedMarkdown && res.fixedMarkdown !== d.markdown) {
        d.markdown = res.fixedMarkdown;
        res = validateLessonMarkdown(d.markdown, adminState.customTypes, adminState.appMeta);
      }
      d.validation = res;
      if (d.validation.parsed?.meta) applyFrontmatterToDraft(d.validation.parsed.meta);
      renderAdminActiveTab();
    } else if (btn.id === "upCommitBtn") {
      try {
        const d = adminState.uploadDraft;
        const val = validateLessonMarkdown(d.markdown, adminState.customTypes, adminState.appMeta);
        if (!val.valid) {
          d.validation = val;
          renderAdminActiveTab();
          return;
        }
        const levelObj = (adminState.catalog.levels || []).find((l) => l.id === d.levelId);
        const hasExplicitId = /^id:\s*\S+/m.test(d.markdown);
        const lessonId = hasExplicitId ? val.parsed.meta.lessonId : buildSuggestedLessonSlug(d);
        const cleanTitle = d.title.trim() || val.parsed.meta.lessonTitle;

        await githubPutFile(d.path.trim(), d.markdown, "Upload lesson: " + cleanTitle);

        const lessons = adminState.catalog.lessons || [];
        const entry = {
          id: lessonId,
          title: cleanTitle,
          levelId: d.levelId,
          level: levelObj?.name || d.levelId,
          subjectId: slugify(d.subject) || "general",
          subject: d.subject.trim() || "General",
          bookId: slugify(d.book) || "general",
          book: d.book.trim() || "General",
          term: d.term.trim(),
          language: d.language,
          path: d.path.trim(),
          archived: false
        };
        const existingIdx = lessons.findIndex((l) => l.path === entry.path || l.id === entry.id);
        if (existingIdx >= 0) lessons[existingIdx] = entry;
        else lessons.push(entry);
        adminState.catalog.lessons = lessons;

        await githubPutFile(
          "library/catalog.json",
          JSON.stringify(adminState.catalog, null, 2),
          "Update catalog for " + cleanTitle
        );
        setAdminStatus(t("admin.uploadSuccess", {}, uiLang), "success");
        alert(t("admin.uploadSuccess", {}, uiLang));
      } catch (err) {
        alert(err.message);
      }
      } else if (btn.id === "taxAddLevelBtn") {
      const name = document.getElementById("taxNewLevelName").value.trim();
      if (!name) return;
      const levels = adminState.catalog.levels || [];
      const id = slugify(name);
      if (!levels.some((l) => l.id === id)) {
        levels.push({ id, name, order: levels.length + 1, archived: false });
      }
      adminState.catalog.levels = levels;
      renderAdminActiveTab();
    } else if (btn.dataset.toggleLevelArchive) {
      const lv = (adminState.catalog.levels || []).find(
        (l) => l.id === btn.dataset.toggleLevelArchive
      );
      if (lv) lv.archived = !lv.archived;
      renderAdminActiveTab();
    } else if (btn.dataset.toggleLessonArchive) {
      const les = (adminState.catalog.lessons || []).find(
        (l) => l.id === btn.dataset.toggleLessonArchive
      );
      if (les) les.archived = !les.archived;
      renderAdminActiveTab();
    } else if (btn.dataset.editRepoPath) {
      try {
        await openRepoLessonInEditor(btn.dataset.editRepoPath);
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.dataset.deleteLoggedPath) {
      const targetPath = btn.dataset.deleteLoggedPath;
      const targetId = btn.dataset.deleteLoggedId;
      if (!confirmAdminAction("admin.confirmDeleteLesson", { path: targetPath }, true)) return;
      try {
        await githubDeleteFile(targetPath, "Delete lesson file: " + targetPath);
        adminState.catalog.lessons = (adminState.catalog.lessons || []).filter(
          (l) => String(l.path || "").trim() !== targetPath && l.id !== targetId
        );
        await githubPutFile(
          "library/catalog.json",
          JSON.stringify(adminState.catalog, null, 2),
          "Remove deleted lesson from catalog: " + targetPath
        );
        if (adminState.repoAudit.scanned) await runRepoAudit();
        setAdminStatus("Deleted " + targetPath + " and updated catalog.json.", "success");
        renderAdminActiveTab();
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.id === "taxScanRepoBtn") {
      try {
        await runRepoAudit();
        setAdminStatus("Scanned repository lesson files.", "success");
        renderAdminActiveTab();
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.dataset.deleteUnloggedPath) {
      const targetPath = btn.dataset.deleteUnloggedPath;
      if (!confirmAdminAction("admin.confirmDeleteUnlogged", { path: targetPath }, true)) return;
      try {
        await githubDeleteFile(targetPath, "Delete unlogged lesson file: " + targetPath);
        if (adminState.repoAudit.scanned) await runRepoAudit();
        setAdminStatus("Deleted unlogged file " + targetPath + ".", "success");
        renderAdminActiveTab();
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.dataset.removeMissingId || btn.dataset.removeMissingPath) {
      const missingId = btn.dataset.removeMissingId;
      const missingPath = btn.dataset.removeMissingPath;
      if (!confirmAdminAction("admin.confirmRemoveMissing", { path: missingPath }, true)) return;
      try {
        adminState.catalog.lessons = (adminState.catalog.lessons || []).filter(
          (l) => !(l.id === missingId && String(l.path || "").trim() === missingPath)
        );
        await githubPutFile(
          "library/catalog.json",
          JSON.stringify(adminState.catalog, null, 2),
          "Remove missing catalog entry: " + missingPath
        );
        if (adminState.repoAudit.scanned) await runRepoAudit();
        setAdminStatus("Removed missing catalog entry for " + missingPath + ".", "success");
        renderAdminActiveTab();
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.id === "taxSaveCatalogBtn") {
      try {
        await githubPutFile(
          "library/catalog.json",
          JSON.stringify(adminState.catalog, null, 2),
          "Update library catalog taxonomy"
        );
        setAdminStatus("catalog.json saved to GitHub.", "success");
        alert("catalog.json saved to GitHub.");
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.id === "ctAddBtn") {
      const newType = sanitizeCustomType({
        id: document.getElementById("ctSlug").value || document.getElementById("ctEn").value,
        pattern: document.getElementById("ctPattern").value,
        printLayout: document.getElementById("ctLayout").value,
        labels: {
          en: document.getElementById("ctEn").value,
          "zh-Hans": document.getElementById("ctZhHans").value,
          "zh-Hant": document.getElementById("ctZhHant").value
        }
      });
      if (!newType.id) return;
      const idx = adminState.customTypes.findIndex((c) => c.id === newType.id);
      if (idx >= 0) adminState.customTypes[idx] = newType;
      else adminState.customTypes.push(newType);
      renderAdminActiveTab();
          } else if (btn.dataset.editCt) {
      const target = adminState.customTypes.find((c) => c.id === btn.dataset.editCt);
      if (target) {
        document.getElementById("ctSlug").value = target.id || "";
        document.getElementById("ctEn").value = target.labels?.en || "";
        document.getElementById("ctZhHans").value = target.labels?.["zh-Hans"] || "";
        document.getElementById("ctZhHant").value = target.labels?.["zh-Hant"] || "";
        document.getElementById("ctPattern").value = target.pattern || VALID_ANSWER_PATTERNS[0];
        document.getElementById("ctLayout").value = target.printLayout || VALID_PRINT_LAYOUTS[0];
        document.getElementById("ctSlug").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } else if (btn.dataset.toggleCtArchive) {
      const target = adminState.customTypes.find((c) => c.id === btn.dataset.toggleCtArchive);
      if (target) target.archived = !target.archived;
      renderAdminActiveTab();
    } else if (btn.id === "ctSaveGithubBtn") {
      try {
        await githubPutFile(
          "library/custom-types.json",
          JSON.stringify({ types: adminState.customTypes }, null, 2),
          "Update custom test types"
        );
        setAdminStatus("custom-types.json saved to GitHub.", "success");
        alert("custom-types.json saved to GitHub.");
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.id === "idSaveBtn") {
      try {
        const rawAliases = document.getElementById("idReadingAliases")?.value || "";
        const readingAliases = rawAliases
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const readingTabLabels = {};
        const rawLabels = document.getElementById("idReadingLabels")?.value || "";
        for (const line of rawLabels.split("\n")) {
          const idx = line.indexOf(":");
          if (idx <= 0) continue;
          const k = line.slice(0, idx).trim().toLowerCase();
          const v = line.slice(idx + 1).trim();
          if (k && v) readingTabLabels[k] = v;
        }
        const meta = {
          appName: "Study Hub",
          authorName: sanitizeIdentityValue(document.getElementById("idAuthor").value) || "Jayson Chua",
          version: sanitizeIdentityValue(document.getElementById("idVersion").value) || getAppIdentity(adminState.appMeta).version,
          readingAliases: readingAliases.length ? readingAliases : [...DEFAULT_READING_ALIASES],
          readingTabLabels: Object.keys(readingTabLabels).length ? readingTabLabels : { ...DEFAULT_READING_TAB_LABELS }
        };
        cacheAppIdentity(meta);
        adminState.appMeta = meta;
        await githubPutFile(
          "library/app-meta.json",
          JSON.stringify(meta, null, 2),
          "Update app identity and reading settings"
        );
        renderAdminTopbar();
        renderAdminActiveTab();
        alert("app-meta.json saved to GitHub.");
      } catch (err) {
        alert(err.message);
      }
    }
  });
}

async function initAdminApp() {
  await syncFromLocalOrGithub();
  renderAdminTopbar();
  renderAdminActiveTab();
  bindAdminEvents();
}

initAdminApp();
