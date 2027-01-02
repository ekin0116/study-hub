/**
 * Study Hub v0.5.0 — Student Page Application (Part 1 of 3)
 * Read-only against the shared library; never stores or receives the GitHub write token.
 */

import {
  getAppIdentity,
  cacheAppIdentity,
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
  applyThemePreference
} from "../core/storage.js";
import {
  hasParentPinConfigured,
  isParentPinUnlocked,
  lockParentPinSession,
  setParentPin,
  verifyParentPin
} from "../core/pin-guard.js";
import {
  PROFILE_COLORS,
  PROFILE_ICONS,
  listProfiles,
  getActiveProfile,
  switchActiveProfile,
  createProfile,
  updateProfile,
  resetProfileHistory,
  deleteProfile,
  buildItemStatKey,
  recordProfileQuizResults,
  applyParentOverrideToProfile,
  buildProfileSummary,
  exportProfilesPayload,
  importProfilesPayload
} from "../core/profiles.js";
import { buildTypeRegistry, getTestTypeDisplayName } from "../core/test-types.js";
import { parseLessonMarkdown } from "../core/markdown-parser.js";
import { gradeQuizItem } from "../core/grader.js";
import {
  generatePrintableHtmlDocument,
  exportToDocxBlob,
  renderPaginatedPngCards,
  buildExportFilename,
  downloadBlob,
  shareOrDownloadPngCards,
  triggerPrintExport,
  applyDynamicPrintPageRule,
  resolveExportPageSpec,
  escapeHtml,
  formatBinaryChoiceLabel,
  localizeBinaryDisplayText
} from "../core/exports.js";

const state = {
  catalog: { levels: [], lessons: [] },
  customTypes: [],
  appMeta: null,
  parsedLessonCache: new Map(),
  localLessons: [],
  activeView: "setup",
  studyGuideTab: "guide",
  showReadingTranslation: false,
  selectedLevelIds: new Set(),
  selectedSubjectIds: new Set(),
  selectedBookIds: new Set(),
  selectedLessonIds: new Set(),
  showArchived: false,
  searchQuery: "",
  setup: {
    mixMode: "pure-random",
    itemPool: "all",
    questionCount: 10,
    gradingTiming: "instant",
    caseSensitive: false,
    runMtfAsPlainTf: false,
    accentTolerance: false,
    pinyinMode: "on",
    tianZiGeOnPrint: false,
    wordBuildCount: 2,
    selectedTestTypes: new Set(),
    competitionEnabled: false,
    selectedDifficulties: new Set(["easy", "average", "difficult"]),
    timerSeconds: 0,
    blindMode: false,
    clincherRound: false
  },
  session: null,
  lastReport: null,
  reportMissedOnly: false,
  exportCfg: {
    docType: "study-guide-single",
    format: "pdf",
    includeFullReading: false,
    includeEnTranslation: false,
    customDocTitle: "",
    exportPinyinMode: "off",
    pngCards: [],
    selectedPngPages: []
  }
};

let countdownIntervalId = null;

function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function generateShuffleCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function getDifficultyPoints(difficulty) {
  if (difficulty === "difficult") return 3;
  if (difficulty === "average") return 2;
  return 1;
}

function getAllCatalogLessons() {
  return [...state.localLessons.map((l) => l.catalogEntry), ...(state.catalog.lessons || [])];
}

function getVisibleLessons() {
  const q = state.searchQuery.trim().toLowerCase();
  return getAllCatalogLessons().filter((les) => {
    if (!state.showArchived && les.archived) return false;
    if (q) {
      const hay = `${les.title} ${les.level} ${les.subject} ${les.book} ${les.term || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function getFilteredLessonsByHierarchy() {
  return getVisibleLessons().filter((les) => {
    if (state.selectedLevelIds.size > 0 && !state.selectedLevelIds.has(les.levelId)) return false;
    if (state.selectedSubjectIds.size > 0 && !state.selectedSubjectIds.has(les.subjectId)) return false;
    if (state.selectedBookIds.size > 0 && !state.selectedBookIds.has(les.bookId)) return false;
    return true;
  });
}

async function ensureLessonParsed(catalogEntry) {
  if (catalogEntry.isLocal && catalogEntry.parsed) {
    return catalogEntry.parsed;
  }
  if (state.parsedLessonCache.has(catalogEntry.id)) {
    return state.parsedLessonCache.get(catalogEntry.id);
  }
  const resp = await fetch(`./${catalogEntry.path.replace(/^\.?\//, "")}`);
  if (!resp.ok) throw new Error(`Unable to load ${catalogEntry.path}`);
  const mdText = await resp.text();
  const parsed = parseLessonMarkdown(mdText, state.customTypes, {
    lessonId: catalogEntry.id,
    title: catalogEntry.title,
    level: catalogEntry.level,
    levelId: catalogEntry.levelId,
    subject: catalogEntry.subject,
    subjectId: catalogEntry.subjectId,
    book: catalogEntry.book,
    bookId: catalogEntry.bookId,
    term: catalogEntry.term,
    language: catalogEntry.language,
    readingConfig: state.appMeta
  });
  state.parsedLessonCache.set(catalogEntry.id, parsed);
  return parsed;
}

async function getSelectedParsedLessons() {
  const available = getFilteredLessonsByHierarchy();
  const targets =
    state.selectedLessonIds.size > 0
      ? available.filter((l) => state.selectedLessonIds.has(l.id))
      : available.slice(0, 1);
  const loaded = [];
  const failedPaths = [];
  for (const entry of targets) {
    try {
      loaded.push(await ensureLessonParsed(entry));
    } catch {
      failedPaths.push(entry.path || entry.title);
    }
  }
  if (failedPaths.length > 0) {
    alert(`Could not load:\n${failedPaths.join("\n")}`);
  }
  return loaded;
}
function filterItemsBySetup(lessons) {
  const profile = getActiveProfile();
  const profileItems = profile?.stats?.items || {};
  const poolMode = state.setup.itemPool;
  const typeFilter = state.setup.selectedTestTypes;
  const diffFilter = state.setup.selectedDifficulties;

  const perLessonBuckets = [];
  for (const les of lessons) {
    const bucket = [];
    for (const item of les.items || []) {
      if (typeFilter.size > 0 && !typeFilter.has(item.typeId)) continue;
      if (state.setup.competitionEnabled && diffFilter.size > 0 && !diffFilter.has(item.difficulty)) continue;

      const statKey = buildItemStatKey(item.lessonMeta, item.itemNumber);
      const stat = profileItems[statKey];
      if (poolMode === "unseen" && stat && stat.attempts > 0) continue;
      if (poolMode === "missed" && (!stat || stat.lastResult !== "missed")) continue;

      const prepared = {
        ...item,
        statKey,
        shuffledRight:
          item.pattern === "pair-matching" && Array.isArray(item.pairs)
            ? shuffleArray(item.pairs.map((p) => p.right))
            : undefined
      };
      bucket.push(prepared);
    }
    if (bucket.length > 0) perLessonBuckets.push(bucket);
  }
  return perLessonBuckets;
}

function extractItemSectionKey(item) {
  const prompt = String(item?.prompt || "").trim();
  const zhSection = prompt.match(/^[一二三四五六七八九十]+、\s*([^（(:：\n]+)/);
  if (zhSection) {
    return `${item.typeId || "item"}::${zhSection[1].trim()}`;
  }
  return String(item?.typeId || "item");
}

function sortItemsBySectionAndOrder(items, lessonsOrder = []) {
  const lessonRank = new Map();
  lessonsOrder.forEach((les, idx) => {
    const id = les?.meta?.lessonId || les?.id;
    if (id && !lessonRank.has(id)) lessonRank.set(id, idx);
  });

  const groupOrder = new Map();
  for (const it of items || []) {
    const gKey = extractItemSectionKey(it);
    if (!groupOrder.has(gKey)) groupOrder.set(gKey, groupOrder.size);
  }

  return [...(items || [])].sort((a, b) => {
    const ga = groupOrder.get(extractItemSectionKey(a)) ?? 999;
    const gb = groupOrder.get(extractItemSectionKey(b)) ?? 999;
    if (ga !== gb) return ga - gb;
    const la = lessonRank.get(a?.lessonMeta?.lessonId) ?? 0;
    const lb = lessonRank.get(b?.lessonMeta?.lessonId) ?? 0;
    if (la !== lb) return la - lb;
    return (Number(a?.itemNumber) || 0) - (Number(b?.itemNumber) || 0);
  });
}

function buildQuizRoundItems(lessons, desiredCount) {
  const rawBuckets = filterItemsBySetup(lessons);
  if (rawBuckets.length === 0) return [];

  if (state.setup.mixMode === "grouped-order") {
    const orderedAll = sortItemsBySectionAndOrder(rawBuckets.flat(), lessons);
    return orderedAll.slice(0, desiredCount);
  }

  const buckets = rawBuckets.map((b) => shuffleArray(b));
  const selected = [];

  if (state.setup.mixMode === "balanced") {
    let idx = 0;
    while (selected.length < desiredCount) {
      let addedAny = false;
      for (const bucket of buckets) {
        if (idx < bucket.length && selected.length < desiredCount) {
          selected.push(bucket[idx]);
          addedAny = true;
        }
      }
      if (!addedAny) break;
      idx += 1;
    }
    return shuffleArray(selected);
  }

  const allFlat = shuffleArray(buckets.flat());
  return allFlat.slice(0, desiredCount);
}

function setActiveView(viewName) {
  state.activeView = viewName;
  const map = {
    setup: "setupView",
    studyGuide: "studyGuideView",
    runner: "quizRunnerView",
    report: "scoreReportView",
    export: "exportCenterView"
  };
  Object.entries(map).forEach(([key, elId]) => {
    const el = document.getElementById(elId);
    if (el) el.classList.toggle("hidden", key !== viewName);
  });
}

function formatPromptHtml(promptText) {
  return escapeHtml(promptText)
    .replace(/==([^=]+)==/g, '<span class="mtf-target">$1</span>')
    .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<span class="mtf-target">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<span class="mtf-target">$1</span>')
    .replace(/`([^`\n]+)`/g, "<strong>$1</strong>");
}

function formatInlineStudyHtml(text) {
  return escapeHtml(text)
    .replace(/`([^`\n]+)`/g, "<strong>$1</strong>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
}

function formatStudyNotesHtml(prose) {
  const lines = String(prose || "").split("\n");
  const out = [];
  let listTag = "";

  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = "";
    }
  };

  for (const raw of lines) {
    const expanded = raw.replace(/\u00a0/g, " ").replace(/\t/g, "  ");
    const indent = (expanded.match(/^( *)/) || ["", ""])[1].length;
    const line = expanded.trim();
    if (!line) {
      closeList();
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      closeList();
      out.push(`<h4 style="margin:14px 0 6px;">${formatInlineStudyHtml(h3[1])}</h4>`);
      continue;
    }
    const ul = line.match(/^[-*•◦▪]\s+(.+)$/);
    if (ul && indent >= 1) {
      const level = Math.max(1, Math.ceil(indent / 2));
      const marker = level === 1 ? "◦" : "▪";
      const marginLeft = 18 + level * 18;
      out.push(
        `<div style="margin:4px 0 4px ${marginLeft}px;display:flex;gap:8px;"><span>${marker}</span><span>${formatInlineStudyHtml(ul[1])}</span></div>`
      );
      continue;
    }
    if (ul) {
      if (listTag !== "ul") {
        closeList();
        listTag = "ul";
        out.push('<ul style="margin:6px 0 10px;padding-left:20px;">');
      }
      out.push(`<li style="margin-bottom:6px;">${formatInlineStudyHtml(ul[1])}</li>`);
      continue;
    }
    const ol = line.match(/^\d+[.)]\s+(.+)$/);
    if (ol) {
      if (listTag !== "ol") {
        closeList();
        listTag = "ol";
        out.push('<ol style="margin:6px 0 10px;padding-left:20px;">');
      }
      out.push(`<li style="margin-bottom:6px;">${formatInlineStudyHtml(ol[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p style="margin:6px 0;">${formatInlineStudyHtml(line)}</p>`);
  }

  closeList();
  return out.join("");
}

function hasInlineEnTranslation(text) {
  return /^>\s*EN:\s*.+/im.test(String(text || ""));
}

function parseInlineMarkdownTable(lines) {
  if (!Array.isArray(lines) || lines.length < 2) return null;
  const splitRow = (line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  const isSeparator = (line) =>
    /^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(line.trim());

  if (isSeparator(lines[1])) {
    const firstRow = splitRow(lines[0]);
    const isEmptyHeader = firstRow.every((cell) => cell === "");
    const rows = [];
    for (let i = 2; i < lines.length; i += 1) {
      if (isSeparator(lines[i])) continue;
      rows.push(splitRow(lines[i]));
    }
    return { headers: isEmptyHeader ? [] : firstRow, rows };
  }

  return {
    headers: [],
    rows: lines.filter((l) => !isSeparator(l)).map(splitRow)
  };
}

function formatReadingWithTranslationHtml(text, showEn) {
  const lines = String(text || "").split("\n");
  const out = [];
  let tableBuf = [];

  const flushTable = () => {
    if (tableBuf.length === 0) return;
    const tbl = parseInlineMarkdownTable(tableBuf);
    if (tbl) {
      out.push(renderStudyTableHtml(tbl));
    } else {
      out.push(formatStudyNotesHtml(tableBuf.join("\n")));
    }
    tableBuf = [];
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("|")) {
      tableBuf.push(trimmed);
      continue;
    }
    flushTable();

    const trMatch = trimmed.match(/^>\s*EN:\s*(.+)$/i);
    if (trMatch) {
      if (showEn) {
        out.push(
          '<div style="margin:-2px 0 10px 12px;padding:4px 10px;' +
            "border-left:2px solid var(--border-subtle, #94a3b8);" +
            'font-size:0.9rem;color:var(--text-muted);">' +
            formatInlineStudyHtml(trMatch[1].trim()) +
            "</div>"
        );
      }
      continue;
    }
    out.push(formatStudyNotesHtml(raw));
  }

  flushTable();
  return out.join("");
}

function renderTopbarControls() {
  const uiLang = getActiveUiLanguage();
  const prefs = getDevicePreferences();
  const identity = getAppIdentity(state.appMeta);

  applyDocumentLangAttribute(uiLang);
  applyThemePreference(prefs.theme);

  const fullAppTitle = formatAppTitleWithVersion(identity);
  document.title = fullAppTitle;
  document.getElementById("studentAppTitle").textContent = fullAppTitle;
  document.getElementById("studentModeBadge").textContent = t("common.studentModeBadge", {}, uiLang);
  document.getElementById("appFooterIdentity").textContent = formatIdentityFooter(uiLang, identity);

  const themeSelect = document.getElementById("themeSelect");
  themeSelect.value = prefs.theme;
  themeSelect.options[0].textContent = t("appearance.themeSystem", {}, uiLang);
  themeSelect.options[1].textContent = t("appearance.themeLight", {}, uiLang);
  themeSelect.options[2].textContent = t("appearance.themeDark", {}, uiLang);
  themeSelect.options[3].textContent = t("appearance.themeWarm", {}, uiLang);

  const langSelect = document.getElementById("uiLangSelect");
  langSelect.value = getUiLanguagePreference();
  langSelect.options[0].textContent = t("appearance.langSystem", {}, uiLang);

  const pinBtn = document.getElementById("pinStatusBtn");
  pinBtn.textContent = isParentPinUnlocked() ? "🔓 PIN" : "🔒 PIN";
  document.getElementById("aboutBtn").textContent = t("common.about", {}, uiLang);

  const activeProf = getActiveProfile();
  document.getElementById("activeProfileDot").style.backgroundColor = activeProf.color;
  document.getElementById("activeProfileIcon").textContent = activeProf.icon;
  document.getElementById("activeProfileName").textContent = activeProf.nickname;
}

function renderLibrarySidebar() {
  const uiLang = getActiveUiLanguage();
  document.getElementById("libraryPanelTitle").textContent = t("library.title", {}, uiLang);
  document.getElementById("showArchivedLabel").textContent = t("library.showArchived", {}, uiLang);
  document.getElementById("librarySearchInput").placeholder = `${t("common.search", {}, uiLang)}...`;
  document.getElementById("levelsHeading").textContent = t("library.levels", {}, uiLang);
  document.getElementById("subjectsHeading").textContent = t("library.subjects", {}, uiLang);
  document.getElementById("booksHeading").textContent = t("library.books", {}, uiLang);
  document.getElementById("lessonsHeading").textContent = t("library.lessons", {}, uiLang);
  document.getElementById("selectAllLessonsBtn").textContent = t("common.selectAll", {}, uiLang);
  document.getElementById("clearLessonsBtn").textContent = t("common.clear", {}, uiLang);
  document.getElementById("loadLocalMdBtn").textContent = t("library.loadLocalMd", {}, uiLang);

  const visibleLessons = getVisibleLessons();
  const levelsWithContent = new Set(visibleLessons.map((l) => l.levelId));
  const levelsToShow = (state.catalog.levels || []).filter(
    (lv) => levelsWithContent.has(lv.id) && (state.showArchived || !lv.archived)
  );

  const levelsEl = document.getElementById("levelsList");
  levelsEl.innerHTML = levelsToShow
    .map((lv) => {
      const active = state.selectedLevelIds.has(lv.id) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-level-id="${escapeHtml(lv.id)}">${escapeHtml(lv.name)}</button>`;
    })
    .join("");

  const levelFiltered = visibleLessons.filter(
    (l) => state.selectedLevelIds.size === 0 || state.selectedLevelIds.has(l.levelId)
  );

  const subjectMap = new Map();
  levelFiltered.forEach((l) => {
    if (l.subjectId && !subjectMap.has(l.subjectId)) subjectMap.set(l.subjectId, l.subject);
  });
  document.getElementById("subjectsList").innerHTML = Array.from(subjectMap.entries())
    .map(([id, name]) => {
      const active = state.selectedSubjectIds.has(id) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-subject-id="${escapeHtml(id)}">${escapeHtml(name)}</button>`;
    })
    .join("");

  const subjectFiltered = levelFiltered.filter(
    (l) => state.selectedSubjectIds.size === 0 || state.selectedSubjectIds.has(l.subjectId)
  );
  const bookMap = new Map();
  subjectFiltered.forEach((l) => {
    if (l.bookId && !bookMap.has(l.bookId)) bookMap.set(l.bookId, l.book);
  });
  document.getElementById("booksList").innerHTML = Array.from(bookMap.entries())
    .map(([id, name]) => {
      const active = state.selectedBookIds.has(id) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-book-id="${escapeHtml(id)}">${escapeHtml(name)}</button>`;
    })
    .join("");

  const finalLessons = getFilteredLessonsByHierarchy();
  const lessonsEl = document.getElementById("lessonsList");
  if (finalLessons.length === 0) {
    lessonsEl.innerHTML = `<div class="notice">${escapeHtml(t("library.emptyShelf", {}, uiLang))}</div>`;
  } else {
    lessonsEl.innerHTML = finalLessons
      .map((les) => {
        const checked = state.selectedLessonIds.has(les.id);
        return `
          <label class="lesson-item-row ${checked ? "is-selected" : ""}">
            <input type="checkbox" data-lesson-check="${escapeHtml(les.id)}" ${checked ? "checked" : ""}>
            <div style="min-width:0;flex:1;">
              <div style="font-weight:600;font-size:0.92rem;">${escapeHtml(les.title)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">
                ${escapeHtml([les.level, les.subject, les.book, les.term].filter(Boolean).join(" · "))}
                ${les.archived ? ` · <span class="badge">${escapeHtml(t("common.archived", {}, uiLang))}</span>` : ""}
              </div>
            </div>
          </label>
        `;
      })
      .join("");
  }
}

/**
 * Student Page Application (Part 2 of 3: Setup, Study Guide, & Quiz Runner)
 */

function renderStudyTableHtml(tbl) {
  if (!tbl) return "";
  const hasHeaders =
    Array.isArray(tbl.headers) &&
    tbl.headers.some((h) => String(h || "").trim() !== "");
  const headHtml = hasHeaders
    ? `<thead><tr>${tbl.headers.map((h) => `<th>${formatInlineStudyHtml(h)}</th>`).join("")}</tr></thead>`
    : "";
  const bodyHtml = (tbl.rows || [])
    .map((r) => `<tr>${r.map((c) => `<td>${formatInlineStudyHtml(c)}</td>`).join("")}</tr>`)
    .join("");
  return `
    <div class="report-table-wrap">
      <table class="study-ref-table">
        ${headHtml}
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>
  `;
}

function renderSetupView() {
  const uiLang = getActiveUiLanguage();
  const container = document.getElementById("setupView");
  const filtered = getFilteredLessonsByHierarchy();
  const selectedCount = state.selectedLessonIds.size > 0 ? state.selectedLessonIds.size : Math.min(filtered.length, 1);
  const allTypes = buildTypeRegistry(state.customTypes).filter((tt) => !tt.archived);

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">${escapeHtml(t("quizSetup.title", {}, uiLang))}</h2>
        <span class="badge">${escapeHtml(t("library.selectedLessonsCount", { count: selectedCount }, uiLang))}</span>
      </div>

      <div class="two-col-grid">
        <div class="field">
          <label for="setupMixMode">${escapeHtml(t("quizSetup.mixMode", {}, uiLang))}</label>
          <select id="setupMixMode">
            <option value="pure-random" ${state.setup.mixMode === "pure-random" ? "selected" : ""}>${escapeHtml(t("quizSetup.pureRandom", {}, uiLang))}</option>
            <option value="balanced" ${state.setup.mixMode === "balanced" ? "selected" : ""}>${escapeHtml(t("quizSetup.balancedMix", {}, uiLang))}</option>
            <option value="grouped-order" ${state.setup.mixMode === "grouped-order" ? "selected" : ""}>${escapeHtml(t("quizSetup.groupedOrder", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="setupWordBuildCount">${escapeHtml(t("quizSetup.wordBuildCount", {}, uiLang))}</label>
          <select id="setupWordBuildCount">
            ${[1, 2, 3, 4]
              .map(
                (n) =>
                  `<option value="${n}" ${Number(state.setup.wordBuildCount) === n ? "selected" : ""}>${escapeHtml(t("quizSetup.wordBuildCountOption", { count: n }, uiLang))}</option>`
              )
              .join("")}
          </select>
        </div>

        <div class="field">
          <label for="setupItemPool">${escapeHtml(t("quizSetup.itemPool", {}, uiLang))}</label>
          <select id="setupItemPool">
            <option value="all" ${state.setup.itemPool === "all" ? "selected" : ""}>${escapeHtml(t("quizSetup.poolAll", {}, uiLang))}</option>
            <option value="unseen" ${state.setup.itemPool === "unseen" ? "selected" : ""}>${escapeHtml(t("quizSetup.poolUnseen", {}, uiLang))}</option>
            <option value="missed" ${state.setup.itemPool === "missed" ? "selected" : ""}>${escapeHtml(t("quizSetup.poolMissed", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="setupCount">${escapeHtml(t("quizSetup.questionCount", {}, uiLang))}</label>
          <input type="number" id="setupCount" min="1" max="200" value="${state.setup.questionCount}">
        </div>

        <div class="field">
          <label for="setupGradingTiming">${escapeHtml(t("quizSetup.gradingTiming", {}, uiLang))}</label>
          <select id="setupGradingTiming">
            <option value="instant" ${state.setup.gradingTiming === "instant" ? "selected" : ""}>${escapeHtml(t("quizSetup.instantCheck", {}, uiLang))}</option>
            <option value="end" ${state.setup.gradingTiming === "end" ? "selected" : ""}>${escapeHtml(t("quizSetup.endOfRound", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="setupPinyinMode">${escapeHtml(t("quizSetup.pinyinMode", {}, uiLang))}</label>
          <select id="setupPinyinMode">
            <option value="on" ${state.setup.pinyinMode === "on" ? "selected" : ""}>${escapeHtml(t("quizSetup.pinyinOn", {}, uiLang))}</option>
            <option value="off" ${state.setup.pinyinMode === "off" ? "selected" : ""}>${escapeHtml(t("quizSetup.pinyinOff", {}, uiLang))}</option>
            <option value="results" ${state.setup.pinyinMode === "results" ? "selected" : ""}>${escapeHtml(t("quizSetup.pinyinResultsOnly", {}, uiLang))}</option>
          </select>
        </div>
      </div>

      <div class="field">
        <span class="field-label">${escapeHtml(t("testTypes.allTypes", {}, uiLang))}</span>
        <div class="pill-list" id="setupTypePills">
          ${allTypes
            .map((tp) => {
              const active = state.setup.selectedTestTypes.has(tp.id) ? "is-active" : "";
              return `<button type="button" class="chip-btn ${active}" data-setup-type="${escapeHtml(tp.id)}">${escapeHtml(getTestTypeDisplayName(tp.id, uiLang, state.customTypes))}</button>`;
            })
            .join("")}
        </div>
      </div>

      <div class="two-col-grid" style="margin-bottom:12px;">
        <label class="checkbox-row">
          <input type="checkbox" id="setupCaseSensitive" ${state.setup.caseSensitive ? "checked" : ""}>
          <span>${escapeHtml(t("quizSetup.caseSensitive", {}, uiLang))}</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="setupMtfPlain" ${state.setup.runMtfAsPlainTf ? "checked" : ""}>
          <span>${escapeHtml(t("quizSetup.mtfAsPlainTf", {}, uiLang))}</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="setupAccentTol" ${state.setup.accentTolerance ? "checked" : ""}>
          <span>${escapeHtml(t("quizSetup.accentTolerance", {}, uiLang))}</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="setupTianZiGePrint" ${state.setup.tianZiGeOnPrint ? "checked" : ""}>
          <span>${escapeHtml(t("quizSetup.tianZiGeOnPrint", {}, uiLang))}</span>
        </label>
      </div>

      <div style="border-top:1px solid var(--border-subtle);padding-top:12px;margin-top:8px;">
        <label class="checkbox-row" style="font-weight:700;margin-bottom:10px;">
          <input type="checkbox" id="setupCompetitionToggle" ${state.setup.competitionEnabled ? "checked" : ""}>
          <span>${escapeHtml(t("competition.enableCompetition", {}, uiLang))}</span>
        </label>

        <div id="competitionOptionsBox" class="${state.setup.competitionEnabled ? "" : "hidden"}">
          <div class="two-col-grid">
            <div class="field">
              <span class="field-label">${escapeHtml(t("competition.difficultyFilter", {}, uiLang))}</span>
              <div class="pill-list">
                ${["easy", "average", "difficult"]
                  .map((d) => {
                    const active = state.setup.selectedDifficulties.has(d) ? "is-active" : "";
                    return `<button type="button" class="chip-btn ${active}" data-comp-diff="${d}">${escapeHtml(t(`competition.${d}`, {}, uiLang))}</button>`;
                  })
                  .join("")}
              </div>
            </div>
            <div class="field">
              <label for="setupTimerSeconds">${escapeHtml(t("competition.timerSeconds", {}, uiLang))}</label>
              <input type="number" id="setupTimerSeconds" min="0" max="300" value="${state.setup.timerSeconds}">
            </div>
          </div>
          <div class="two-col-grid">
            <label class="checkbox-row">
              <input type="checkbox" id="setupBlindMode" ${state.setup.blindMode ? "checked" : ""}>
              <span>${escapeHtml(t("competition.blindMode", {}, uiLang))}</span>
            </label>
            <label class="checkbox-row">
              <input type="checkbox" id="setupClincherRound" ${state.setup.clincherRound ? "checked" : ""}>
              <span>${escapeHtml(t("competition.clincherRound", {}, uiLang))}</span>
            </label>
          </div>
        </div>
      </div>

      <div class="action-bar" style="margin-top:16px;">
        <button type="button" class="btn btn-primary" id="startQuizBtn">${escapeHtml(t("quizSetup.startQuiz", {}, uiLang))}</button>
        <button type="button" class="btn" id="openStudyGuideBtn">${escapeHtml(t("quizSetup.viewStudyGuide", {}, uiLang))}</button>
        <button type="button" class="btn" id="openExportsBtn">${escapeHtml(t("quizSetup.generateExports", {}, uiLang))}</button>
      </div>
    </div>
  `;
}

async function renderStudyGuideView() {
  const uiLang = getActiveUiLanguage();
  const container = document.getElementById("studyGuideView");
  const lessons = await getSelectedParsedLessons();

  if (lessons.length === 0) {
    container.innerHTML = `<div class="card"><div class="notice">${escapeHtml(t("library.emptyShelf", {}, uiLang))}</div><button type="button" class="btn" id="backFromStudyBtn">${escapeHtml(t("common.back", {}, uiLang))}</button></div>`;
    setActiveView("studyGuide");
    return;
  }

  const hasReading = lessons.some((les) => Boolean(les.fullReadingText));
  if (!hasReading) state.studyGuideTab = "guide";
  const activeTab = hasReading && state.studyGuideTab === "reading" ? "reading" : "guide";
  const firstWithReading = lessons.find((les) => Boolean(les.fullReadingText));
  const secondTabLabel = firstWithReading?.readingTabLabel || firstWithReading?.meta?.readingTabLabel || "Full Text";

  const tabSwitcherHtml = hasReading
    ? `<div class="pill-list" style="margin-bottom:12px;">
        <button type="button" class="chip-btn ${activeTab === "guide" ? "is-active" : ""}" data-study-tab="guide">${escapeHtml(t("runner.studyGuideTab", {}, uiLang))}</button>
        <button type="button" class="chip-btn ${activeTab === "reading" ? "is-active" : ""}" data-study-tab="reading">${escapeHtml(secondTabLabel)}</button>
      </div>`
    : "";

  const showPinyin = state.setup.pinyinMode !== "off";
  const blocksHtml = lessons
    .map((les) => {
      const m = les.meta || {};
      const g = les.studyGuides || {};
      const headerHtml = `
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(m.lessonTitle)}</h2>
            <div style="font-size:0.84rem;color:var(--text-muted);">${escapeHtml([m.level, m.subject, m.book, m.term].filter(Boolean).join(" · "))}</div>
          </div>
          <span class="badge">${escapeHtml(t(`lessonLanguages.${m.language || "en"}`, {}, uiLang))}</span>
        </div>
      `;

      if (activeTab === "reading") {
        const secLabel = les.readingTabLabel || m.readingTabLabel || "Full Text";
        const hasTr = hasInlineEnTranslation(les.fullReadingText);
        const toggleHtml = hasTr
          ? '<label class="checkbox-row" style="margin:6px 0 10px;">' +
            '<input type="checkbox" id="studyShowEnTranslation"' +
            (state.showReadingTranslation ? " checked" : "") +
            "><span>" + escapeHtml(t("runner.showEnTranslation", {}, uiLang)) + "</span></label>"
          : "";
        const bodyHtml = les.fullReadingText
          ? formatReadingWithTranslationHtml(
              les.fullReadingText,
              Boolean(hasTr && state.showReadingTranslation)
            )
          : '<p style="color:var(--text-muted);">' + escapeHtml(t("runner.noReadingInLesson", {}, uiLang)) + "</p>";
        return (
          '<div class="card" style="margin-bottom:14px;">' +
          headerHtml +
          "<h3>" +
          escapeHtml(secLabel) +
          "</h3>" +
          toggleHtml +
          bodyHtml +
          "</div>"
        );
      }

      return `
        <div class="card" style="margin-bottom:14px;">
          ${headerHtml}
          ${g.summary ? `<h3>${escapeHtml(t("runner.storySummary", {}, uiLang))}</h3><p>${formatInlineStudyHtml(g.summary).replace(/\n/g, "<br>")}</p>` : ""}
          ${(g.notes || []).map((n) => `<h3>${escapeHtml(n.title)}</h3>${n.prose ? formatStudyNotesHtml(n.prose) : ""}${n.table ? renderStudyTableHtml(n.table) : ""}`).join("")}
          ${(g.affixTables || []).map((tb) => `<h3>${escapeHtml(tb.title || t("runner.affixTable", {}, uiLang))}</h3>${renderStudyTableHtml(tb)}`).join("")}
          ${(g.timelines || []).map((tb) => `<h3>${escapeHtml(tb.title || t("runner.timelineTable", {}, uiLang))}</h3>${renderStudyTableHtml(tb)}`).join("")}
          ${(g.comparisonTables || []).map((tb) => `<h3>${escapeHtml(tb.title || t("runner.comparisonTable", {}, uiLang))}</h3>${renderStudyTableHtml(tb)}`).join("")}
          ${(g.mapClueTables || []).map((tb) => `<h3>${escapeHtml(tb.title || t("runner.mapClueTable", {}, uiLang))}</h3>${renderStudyTableHtml(tb)}`).join("")}
          <h3>${escapeHtml(t("exports.textbookQaKey", {}, uiLang))}</h3>
          ${(les.items || [])
            .map((item, idx) => {
              const ans =
                item.pattern === "pair-matching"
                  ? (item.pairs || []).map((p) => `${p.left} → ${p.right}`).join("; ")
                  : item.pattern === "binary-correction" && item.replacement
                  ? `${formatBinaryChoiceLabel(item.answer, item, m)} (${item.replacement})`
                  : localizeBinaryDisplayText(item.answer || item.sampleAnswer || "", item, m);
              return `
                <div style="padding:8px 0;border-bottom:1px solid var(--border-subtle);">
                  <div><strong>${idx + 1}.</strong> ${formatPromptHtml(item.prompt)}</div>
                  ${showPinyin && item.pinyin ? `<div class="pinyin-text">${escapeHtml(item.pinyin)}</div>` : ""}
                  <div style="color:var(--success-text);font-weight:600;">→ ${escapeHtml(ans)}</div>
                  ${item.note ? `<div style="font-size:0.84rem;color:var(--text-muted);">${formatInlineStudyHtml(item.note)}</div>` : ""}
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="action-bar" style="margin-bottom:12px;">
      <button type="button" class="btn" id="backFromStudyBtn">← ${escapeHtml(t("common.back", {}, uiLang))}</button>
      <button type="button" class="btn btn-primary" id="exportFromStudyBtn">${escapeHtml(t("quizSetup.generateExports", {}, uiLang))}</button>
    </div>
    ${tabSwitcherHtml}
    ${blocksHtml}
  `;
  setActiveView("studyGuide");
  syncLibraryToggleUi();
}

function stopQuestionTimer() {
  if (countdownIntervalId !== null) {
    clearInterval(countdownIntervalId);
    countdownIntervalId = null;
  }
}

function startQuestionTimer() {
  stopQuestionTimer();
  const ses = state.session;
  if (!ses || !ses.timerSeconds || ses.timerSeconds <= 0) return;
  const idx = ses.currentIndex;
  if (ses.checkedMap[idx] || ses.lockedExpiredMap[idx]) return;

  if (ses.remainingMap[idx] === undefined) {
    ses.remainingMap[idx] = ses.timerSeconds;
  }

  countdownIntervalId = setInterval(() => {
    if (!state.session || state.activeView !== "runner") {
      stopQuestionTimer();
      return;
    }
    const curIdx = state.session.currentIndex;
    if (state.session.checkedMap[curIdx] || state.session.lockedExpiredMap[curIdx]) {
      stopQuestionTimer();
      return;
    }
    state.session.remainingMap[curIdx] = Math.max(0, state.session.remainingMap[curIdx] - 1);
    const pill = document.getElementById("runnerTimerPill");
    if (pill) {
      const rem = state.session.remainingMap[curIdx];
      pill.textContent = `⏱ ${rem}s`;
      pill.classList.toggle("is-urgent", rem <= 5);
    }
    if (state.session.remainingMap[curIdx] <= 0) {
      stopQuestionTimer();
      state.session.lockedExpiredMap[curIdx] = true;
      state.session.checkedMap[curIdx] = true;
      renderQuizRunnerView();
    }
  }, 1000);
}

async function startQuizSession(customItems = null) {
  const uiLang = getActiveUiLanguage();
  const lessons = customItems ? [] : await getSelectedParsedLessons();
  const items = customItems || buildQuizRoundItems(lessons, Math.max(1, Number(state.setup.questionCount) || 10));
  if (items.length === 0) {
    alert(t("library.emptyShelf", {}, uiLang));
    return;
  }

  let clincherQueue = [];
  if (state.setup.competitionEnabled && state.setup.clincherRound && lessons.length > 0) {
    const usedKeys = new Set(items.map((it) => it.statKey));
    const extras = lessons
      .flatMap((l) => l.items || [])
      .map((it) => ({ ...it, statKey: buildItemStatKey(it.lessonMeta, it.itemNumber) }))
      .filter((it) => !usedKeys.has(it.statKey));
    clincherQueue = shuffleArray(extras);
  }

  state.session = {
    sessionId: `ses-${Date.now().toString(36)}`,
    shuffleCode: generateShuffleCode(),
    items,
    currentIndex: 0,
    responses: {},
    checkedMap: {},
    lockedExpiredMap: {},
    remainingMap: {},
    timerSeconds: state.setup.competitionEnabled ? Number(state.setup.timerSeconds) || 0 : 0,
    gradingTiming: state.setup.competitionEnabled ? "end" : state.setup.gradingTiming,
    blindMode: Boolean(state.setup.competitionEnabled && state.setup.blindMode),
    competitionEnabled: Boolean(state.setup.competitionEnabled),
    runMtfAsPlainTf: Boolean(state.setup.runMtfAsPlainTf),
    caseSensitive: Boolean(state.setup.caseSensitive),
    accentTolerance: Boolean(state.setup.accentTolerance),
    wordBuildCount: Math.max(1, Number(state.setup.wordBuildCount) || 2),
    pinyinMode: state.setup.pinyinMode,
    clincherQueue,
    inClincher: false
  };

  setActiveView("runner");
  renderQuizRunnerView();
  startQuestionTimer();
}

function renderQuizRunnerView() {
  const uiLang = getActiveUiLanguage();
  const ses = state.session;
  if (!ses) return;
  const container = document.getElementById("quizRunnerView");
  const idx = ses.currentIndex;
  const item = ses.items[idx];
  const resp = ses.responses[idx] || {};
  const isLocked = Boolean(ses.lockedExpiredMap[idx] || (ses.gradingTiming === "instant" && ses.checkedMap[idx]));
  const isChecked = Boolean(ses.checkedMap[idx]);
  const isSentenceOrder = /组句|組句|连词成句|連詞成句/.test(String(item.prompt || ""));
  const showPinyinNow =
    (ses.pinyinMode === "on" && (!isSentenceOrder || isChecked)) ||
    (ses.pinyinMode === "results" && isChecked);
  const typeName = getTestTypeDisplayName(item.typeId, uiLang, state.customTypes);
  const gradedNow = isChecked
    ? gradeQuizItem(item, resp, {
        caseSensitive: ses.caseSensitive,
        accentTolerance: ses.accentTolerance,
        wordBuildCount: Math.max(1, Number(ses.wordBuildCount) || 2),
        runMtfAsPlainTf: ses.runMtfAsPlainTf
      })
    : null;

  let inputHtml = "";
  if (item.pattern === "single-choice") {
    inputHtml = `<div class="choices-grid">${(item.choices || [])
      .map((c) => {
        const selected = String(resp.value || "").toUpperCase() === c.label;
        let cls = selected ? "is-selected" : "";
        if (isChecked) {
          if (c.label === String(item.answer).toUpperCase()) cls = "is-correct";
          else if (selected) cls = "is-wrong";
        }
        return `<button type="button" class="choice-option ${cls}" data-choice-val="${escapeHtml(c.label)}" ${isLocked ? "disabled" : ""}><strong>${escapeHtml(c.label)})</strong><span>${escapeHtml(c.text)}</span></button>`;
      })
      .join("")}</div>`;
  } else if (item.pattern === "binary-choice" || item.pattern === "binary-correction") {
    const val = String(resp.value || "").toLowerCase();
    const needsCorrection = item.pattern === "binary-correction" && !ses.runMtfAsPlainTf && val === "false";
    inputHtml = `
      <div class="two-col-grid" style="margin-bottom:12px;">
        <button type="button" class="choice-option ${val === "true" ? "is-selected" : ""}" data-binary-val="true" ${isLocked ? "disabled" : ""}>${escapeHtml(formatBinaryChoiceLabel("True", item))}</button>
        <button type="button" class="choice-option ${val === "false" ? "is-selected" : ""}" data-binary-val="false" ${isLocked ? "disabled" : ""}>${escapeHtml(formatBinaryChoiceLabel("False", item))}</button>
      </div>
      ${
        needsCorrection
          ? `<div class="field"><label for="runnerReplacementInput">${escapeHtml(t("runner.replacementLabel", {}, uiLang))}</label><input type="text" id="runnerReplacementInput" value="${escapeHtml(resp.replacement || "")}" placeholder="${escapeHtml(t("runner.replacementPlaceholder", {}, uiLang))}" ${isLocked ? "disabled" : ""}></div>`
          : ""
      }
    `;
  } else if (item.pattern === "pair-matching") {
    const rightOpts = item.shuffledRight || (item.pairs || []).map((p) => p.right);
    const matches = resp.matches || {};
    const pairRowMap = new Map((gradedNow?.pairResults || []).map((pr) => [pr.left, pr]));
    const stripHint = (txt) => String(txt || "").replace(/[（(][^）)]+[）)]\s*$/, "").trim();
    inputHtml = `<p style="font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(t("runner.matchingPrompt", {}, uiLang))}</p>` +
      (item.pairs || [])
        .map((p, pIdx) => {
          const cur = matches[p.left] || "";
          const rowRes = isChecked ? pairRowMap.get(p.left) : null;
          const borderStyle = rowRes
            ? rowRes.ok
              ? "border-color:#16a34a;background:rgba(22,163,74,0.08);"
              : "border-color:#dc2626;background:rgba(220,38,38,0.08);"
            : "";
          const rowBadge = rowRes
            ? rowRes.ok
              ? `<div style="font-size:0.82rem;color:#15803d;font-weight:600;margin-top:2px;">✓ ${escapeHtml(p.right)}</div>`
              : `<div style="font-size:0.82rem;color:#b91c1c;font-weight:600;margin-top:2px;">✗ → ${escapeHtml(p.right)}</div>`
            : "";
          return `
            <div class="matching-grid" style="align-items:center;margin-bottom:8px;">
              <div><strong>${pIdx + 1}.</strong> ${escapeHtml(p.left)}</div>
              <div>
                <select data-match-left="${escapeHtml(p.left)}" style="${borderStyle}" ${isLocked ? "disabled" : ""}>
                  <option value="">${escapeHtml(t("runner.selectMatch", {}, uiLang))}</option>
                  ${rightOpts.map((opt, oIdx) => `<option value="${escapeHtml(opt)}" ${cur === opt ? "selected" : ""}>${String.fromCharCode(65 + oIdx)}) ${escapeHtml(isChecked ? opt : stripHint(opt))}</option>`).join("")}
                </select>
                ${rowBadge}
              </div>
            </div>
          `;
        })
        .join("");
  } else if (item.pattern === "open-ended") {
    inputHtml = `
      <div class="field">
        <textarea id="runnerTypedAnswer" placeholder="${escapeHtml(t("runner.typeAnswerPlaceholder", {}, uiLang))}" ${isLocked ? "disabled" : ""}>${escapeHtml(resp.value || "")}</textarea>
      </div>
    `;
  } else {
    const promptStr = String(item.prompt || "");
    const radicalBankMatch =
      /偏旁|部首/.test(promptStr) &&
      promptStr.match(/[（(]([^）)]+)[）)]/);
    const wordBankMatch = promptStr.match(
      /[（(]\s*(?:填?选(?:量)?词|選(?:量)?詞)\s*[:：]\s*([^）)]+)[）)]/
    );
    const expectedSlots = String(item.answer || "")
      .split(/[;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const isWordBuildItem = /组词|組詞|组\s*\d+\s*(?:到|-|~|至)\s*\d+\s*个词/.test(promptStr);
    const wordBuildTarget = Math.max(1, Number(ses.wordBuildCount) || 2);

    if (isWordBuildItem) {
      const curWords = String(resp.value || "").split("/");
      inputHtml =
        `<div class="two-col-grid">` +
        Array.from({ length: wordBuildTarget })
          .map(
            (_, wIdx) =>
              `<div class="field"><input type="text" data-word-build-slot="${wIdx}" data-word-build-total="${wordBuildTarget}" value="${escapeHtml(curWords[wIdx] || "")}" placeholder="${escapeHtml(t("runner.wordBuildSlotPlaceholder", { num: wIdx + 1 }, uiLang))}" ${isLocked ? "disabled" : ""}></div>`
          )
          .join("") +
        `</div>`;
    } else if (radicalBankMatch) {
      const bankChars = Array.from(
        new Set(
          radicalBankMatch[1]
            .replace(/\s+/g, "")
            .split("")
            .filter((ch) => ch && !/[，,、；;。]/.test(ch))
        )
      );
      const firstVariant = String(item.answer || "").split("/")[0] || "";
      const maxPick = Array.from(
        new Set(Array.from(firstVariant.replace(/[/／、，,;；.\s]+/g, "")))
      ).length;
      const pickedSet = new Set(
        Array.from(String(resp.value || "").replace(/[/／、，,;；.\s]+/g, ""))
      );
      const pickedLabel =
        maxPick > 0
          ? t("runner.selectedCharsLabel", { picked: pickedSet.size, max: maxPick }, uiLang)
          : t("runner.selectedCharsNoMax", { picked: pickedSet.size }, uiLang);
      inputHtml = `
        <div class="pill-list" style="margin-bottom:8px;">
          ${bankChars
            .map((ch) => {
              const active = pickedSet.has(ch) ? "is-active" : "";
              return `<button type="button" class="chip-btn ${active}" data-radical-char="${escapeHtml(ch)}" data-radical-max="${maxPick}" ${isLocked ? "disabled" : ""}>${escapeHtml(ch)}</button>`;
            })
            .join("")}
        </div>
        <div style="font-size:0.86rem;color:var(--text-muted);">${escapeHtml(pickedLabel)}: <strong>${escapeHtml(Array.from(pickedSet).join("、") || t("runner.noneSelected", {}, uiLang))}</strong></div>
      `;
    } else if (wordBankMatch && expectedSlots.length >= 2) {
      const bankWords = wordBankMatch[1]
        .split(/\s+/)
        .map((w) => w.trim())
        .filter(Boolean);
      const chosenList = String(resp.value || "")
        .split(/[;；]+/)
        .map((s) => s.trim());
      const afterBank = promptStr.replace(/^[\s\S]*?[）)]\s*[:：]?\s*/, "");
      const semiSegs = afterBank
        .split(/[;；]+/)
        .map((s) => s.trim())
        .filter((s) => s.includes("_"));
      const usePhraseLabels = semiSegs.length === expectedSlots.length;
      inputHtml = expectedSlots
        .map((_, sIdx) => {
          const curVal = chosenList[sIdx] || "";
          const rowLabel = usePhraseLabels
            ? semiSegs[sIdx]
            : t("runner.blankSlotLabel", { num: sIdx + 1 }, uiLang);
          return `
            <div class="matching-grid" style="align-items:center;margin-bottom:8px;">
              <div><strong>${escapeHtml(rowLabel)}</strong></div>
              <select data-cloze-slot="${sIdx}" data-cloze-total="${expectedSlots.length}" ${isLocked ? "disabled" : ""}>
                <option value="">${escapeHtml(t("runner.selectMatch", {}, uiLang))}</option>
                ${bankWords
                  .map(
                    (w) =>
                      `<option value="${escapeHtml(w)}" ${curVal === w ? "selected" : ""}>${escapeHtml(w)}</option>`
                  )
                  .join("")}
              </select>
            </div>
          `;
        })
        .join("");
    } else if (
      isSentenceOrder &&
      Array.from(promptStr.matchAll(/(\d+)\s*[.、．]\s*([^\d\n]+?)(?=\s+\d+\s*[.、．]|$)/g)).length >= 2
    ) {
      const chunks = Array.from(
        promptStr.matchAll(/(\d+)\s*[.、．]\s*([^\d\n]+?)(?=\s+\d+\s*[.、．]|$)/g)
      ).map((m) => ({ num: m[1], text: m[2].trim() }));
      const ansDigits = /^\d+$/.test(String(item.answer || "").split("/")[0].trim());
      const curRaw = String(resp.value || "").trim();
      const pickedTokens = ansDigits
        ? curRaw.split("").filter(Boolean)
        : curRaw.split(/[、，,\s]+/).filter(Boolean);
      inputHtml = `
        <div class="pill-list" style="margin-bottom:8px;">
          ${chunks
            .map((ck) => {
              const tokenVal = ansDigits ? ck.num : ck.text;
              const active = pickedTokens.includes(tokenVal) ? "is-active" : "";
              return `<button type="button" class="chip-btn ${active}" data-seq-token="${escapeHtml(tokenVal)}" data-seq-mode="${ansDigits ? "digits" : "words"}" ${isLocked ? "disabled" : ""}>${escapeHtml(ck.num)}. ${escapeHtml(ck.text)}</button>`;
            })
            .join("")}
        </div>
        <div style="font-size:0.86rem;color:var(--text-muted);">${escapeHtml(t("runner.orderedSeqLabel", {}, uiLang))}: <strong>${escapeHtml(curRaw || t("runner.noneSelected", {}, uiLang))}</strong></div>
      `;
    } else {
      const isZh = item.lessonMeta?.language === "zh" || item.lessonMeta?.language === "zh-en";
      inputHtml = `
        <div class="field">
          <input type="text" id="runnerTypedAnswer" value="${escapeHtml(resp.value || "")}" placeholder="${escapeHtml(t("runner.typeAnswerPlaceholder", {}, uiLang))}" ${isLocked ? "disabled" : ""}>
          ${isZh ? `<small style="color:var(--text-muted);">${escapeHtml(t("runner.chineseInputHint", {}, uiLang))}</small>` : ""}
        </div>
      `;
    }
  }

  const remaining = ses.remainingMap[idx] ?? ses.timerSeconds;
  const feedbackBanner = isChecked && gradedNow
    ? (() => {
        const bannerCls =
          gradedNow.status === "correct"
            ? "notice-success"
            : gradedNow.status === "pending"
            ? "notice-warning"
            : "notice-error";
        const headingText = ses.lockedExpiredMap[idx]
          ? t("competition.timerExpired", {}, uiLang)
          : gradedNow.status === "correct"
          ? t("runner.correctFeedback", {}, uiLang)
          : gradedNow.status === "pending"
          ? t("report.statusPending", {}, uiLang)
          : gradedNow.pairTotalCount
          ? `${t("runner.incorrectFeedback", {}, uiLang)} (${gradedNow.pairMatchedCount} / ${gradedNow.pairTotalCount})`
          : t("runner.incorrectFeedback", {}, uiLang);
        return `<div class="notice ${bannerCls}" style="margin-top:12px;">
          <strong>${escapeHtml(headingText)}</strong>
          <div>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}: <strong>${escapeHtml(localizeBinaryDisplayText(gradedNow.correctDisplay, item))}</strong></div>
          ${item.note ? `<div style="margin-top:4px;">${escapeHtml(item.note)}</div>` : ""}
        </div>`;
      })()
    : "";

  container.innerHTML = `
    <div class="card">
      <div class="quiz-header-bar">
        <div>
          <strong>${escapeHtml(item.isClincher ? t("competition.clincherHeader", {}, uiLang) : t("runner.questionProgress", { current: idx + 1, total: ses.items.length }, uiLang))}</strong>
          <span class="badge" style="margin-left:6px;">${escapeHtml(t("runner.shuffleCodeLabel", { code: ses.shuffleCode }, uiLang))}</span>
          <span class="badge" style="margin-left:6px;">${escapeHtml(typeName)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${!ses.blindMode && ses.competitionEnabled ? `<span class="badge badge-${item.difficulty}">${escapeHtml(t("competition.pointsLabel", { pts: getDifficultyPoints(item.difficulty) }, uiLang))}</span>` : ""}
          ${ses.timerSeconds > 0 ? `<span class="timer-pill ${remaining <= 5 ? "is-urgent" : ""}" id="runnerTimerPill">⏱ ${remaining}s</span>` : ""}
        </div>
      </div>

      ${!ses.blindMode && item.source ? `<div style="font-size:0.8rem;color:var(--text-muted);">${escapeHtml(t("runner.sourceTag", {}, uiLang))}: ${escapeHtml(item.source)}</div>` : ""}
      <div class="question-prompt">${formatPromptHtml(
        (() => {
          let p = String(item.prompt || "");
          const wbCount = Math.max(1, Number(ses.wordBuildCount) || 2);
          const expectedSlotCount = String(item.answer || "")
            .split(/[;；]+/)
            .map((s) => s.trim())
            .filter(Boolean).length;

          p = p.replace(/^[一二三四五六七八九十百]+、\s*/, "");

          if (/组词|組詞|组\s*\d+\s*(?:到|-|~|至)\s*\d+\s*个词/.test(p)) {
            const qChar = p.match(/[“"「『]([^”"」』]+)[”"」』]/);
            return qChar
              ? `${t("runner.wordBuildHeading", { count: wbCount }, uiLang)}：“${qChar[1]}”`
              : `${t("runner.wordBuildHeading", { count: wbCount }, uiLang)}`;
          }
          if (/完成句子/.test(p)) {
            const headM = p.match(/^(完成句子[:：]?)\s*(?:\d+[.、．]\s*)?([\s\S]*)$/);
            if (headM) {
              const secHead = headM[1].trim();
              let rest = headM[2].trim();
              let ruleLine = "";
              let exampleLine = "";
              const exM = rest.match(/([（(]\s*例\s*[:：][\s\S]*?[）)][:：]?)/);
              if (exM) {
                ruleLine = rest.slice(0, exM.index).trim();
                exampleLine = exM[1].trim();
                rest = rest.slice(exM.index + exM[0].length).trim();
              }
              rest = rest.replace(/^[（(]\s*\d+\s*[）)]\s*/, "").replace(/^\d+[.、．]\s*/, "").trim();
              const subIdx =
                ses.items
                  .slice(0, idx + 1)
                  .filter((it) => /完成句子/.test(String(it?.prompt || ""))).length || 1;
              return [secHead, ruleLine, exampleLine, `(${subIdx}) ${rest}`]
                .filter(Boolean)
                .join("\n");
            }
          }
          if (/偏旁|部首/.test(p)) {
            p = p
              .replace(/[（(][^）)]+[）)]\s*/, "\n")
              .replace(/[:：]\s*\n/, "：\n")
              .replace(/_{2,}|＿{2,}/g, "________");
          } else if (/[（(]\s*(?:填?选(?:量)?词|選(?:量)?詞)\s*[:：]\s*[^）)]+[）)]/.test(p)) {
            const isQuantifier = /量词|量詞/.test(p);
            const afterBank = p.replace(/^[\s\S]*?[）)]\s*[:：]?\s*/, "");
            const semiSegs = afterBank
              .split(/[;；]+/)
              .map((s) => s.trim())
              .filter((s) => s.includes("_"));
            if (isQuantifier && expectedSlotCount >= 2 && semiSegs.length === expectedSlotCount) {
              const titleOnly = (p.match(/^([一二三四五六七八九十]+、\s*[^（(:：\n]+)/) || ["", ""])[1].trim();
              return titleOnly || p.replace(/[（(][\s\S]*$/, "").trim();
            }
            if (expectedSlotCount <= 1) {
              p = p
                .replace(/[（(]\s*(?:填?选(?:量)?词|選(?:量)?詞)\s*[:：]\s*[^）)]+[）)]\s*[:：]?\s*/, "\n")
                .replace(/^\n?\s*\d+[.、．]\s*/, "\n")
                .replace(/_{2,}|＿{2,}/g, "________");
            } else {
              let slotIdx = 0;
              p = p
                .replace(/[（(]\s*(?:填?选(?:量)?词|選(?:量)?詞)\s*[:：]\s*[^）)]+[）)]\s*[:：]?\s*/, "\n")
                .replace(/_{2,}|＿{2,}/g, () => {
                  slotIdx += 1;
                  return ` ${slotIdx}.\u00A0________ `;
                });
            }
          } else if (
            isSentenceOrder &&
            Array.from(p.matchAll(/(\d+)\s*[.、．]\s*([^\d\n]+?)(?=\s+\d+\s*[.、．]|$)/g)).length >= 2
          ) {
            p = p
              .replace(/[（(][^）)]*[）)]/g, "")
              .replace(/\s*\d+\s*[.、．]\s*[^\d\n]+(?=\s+\d+\s*[.、．]|$)/g, "")
              .replace(/[:：]\s*$/, "");
          }
          return p.replace(
            /[（(]\s*用\s*\/\s*分隔\s*[）)]/g,
            t("runner.multiSepHint", {}, uiLang)
          );
        })()
      )
        .replace(/(\d+)\.(?:\u00A0|\s+)(_{2,})/g, '<span style="white-space:nowrap;">$1.\u00A0$2</span>')
        .replace(/\n/g, "<br>")}</div>
      ${showPinyinNow && item.pinyin ? `<div class="pinyin-text" style="margin-bottom:12px;">${escapeHtml(item.pinyin)}</div>` : ""}
      ${inputHtml}
      ${feedbackBanner}

      <div class="action-bar" style="margin-top:16px;justify-content:space-between;">
        <div class="action-bar">
          <button type="button" class="btn" id="runnerPrevBtn" ${idx === 0 ? "disabled" : ""}>${escapeHtml(t("common.previous", {}, uiLang))}</button>
          ${ses.gradingTiming === "instant" && !isChecked ? `<button type="button" class="btn btn-primary" id="runnerCheckBtn">${escapeHtml(t("runner.checkAnswer", {}, uiLang))}</button>` : ""}
          ${idx < ses.items.length - 1 ? `<button type="button" class="btn" id="runnerNextBtn">${escapeHtml(t("common.next", {}, uiLang))}</button>` : ""}
        </div>
        <div class="action-bar">
          ${ses.clincherQueue.length > 0 && idx === ses.items.length - 1 && !item.isClincher ? `<button type="button" class="btn" id="runnerStartClincherBtn">${escapeHtml(t("competition.clincherHeader", {}, uiLang))}</button>` : ""}
          <button type="button" class="btn btn-primary" id="runnerSubmitAllBtn">${escapeHtml(t("runner.submitQuiz", {}, uiLang))}</button>
        </div>
      </div>
    </div>
  `;
}

function finishQuizSession() {
  stopQuestionTimer();
  const ses = state.session;
  if (!ses) return;
  const profile = getActiveProfile();

  let correctCount = 0;
  let pointsEarned = 0;
  let totalPointsPossible = 0;

  let totalSubItems = 0;

  const rows = ses.items.map((item, idx) => {
    const resp = ses.responses[idx] || {};
    const graded = gradeQuizItem(item, resp, {
      caseSensitive: ses.caseSensitive,
        accentTolerance: ses.accentTolerance,
        wordBuildCount: Math.max(1, Number(ses.wordBuildCount) || 2),
        runMtfAsPlainTf: ses.runMtfAsPlainTf
    });
    const finalStatus = ses.lockedExpiredMap[idx] && graded.status !== "correct" ? "missed" : graded.status;
    const unitCount = graded.pairTotalCount > 0 ? graded.pairTotalCount : 1;
    const unitEarned =
      graded.pairTotalCount > 0
        ? finalStatus === "override"
          ? graded.pairTotalCount
          : graded.pairMatchedCount || 0
        : finalStatus === "correct"
        ? 1
        : 0;
    const ptsPerUnit = getDifficultyPoints(item.difficulty);

    totalSubItems += unitCount;
    correctCount += unitEarned;
    totalPointsPossible += unitCount * ptsPerUnit;
    pointsEarned += unitEarned * ptsPerUnit;

    return {
      itemIndex: idx,
      statKey: item.statKey,
      itemNumber: item.itemNumber,
      typeId: item.typeId,
      prompt: item.prompt,
      lessonMeta: item.lessonMeta,
      difficulty: item.difficulty,
      status: finalStatus,
      wasTimed: ses.timerSeconds > 0,
      studentDisplay: graded.studentDisplay,
      correctDisplay: graded.correctDisplay,
      replacementDisplay: graded.replacementDisplay,
      pairMatchedCount: graded.pairMatchedCount || 0,
      pairTotalCount: graded.pairTotalCount || 0,
      rawItem: item
    };
  });

  const totalItems = totalSubItems;
  const accuracy = totalItems > 0 ? Math.round((correctCount / totalItems) * 100) : 0;

  const report = {
    sessionId: ses.sessionId,
    profileId: profile.id,
    learnerNickname: profile.nickname,
    shuffleCode: ses.shuffleCode,
    dateIso: new Date().toISOString(),
    correctCount,
    totalItems,
    accuracy,
    competitionEnabled: ses.competitionEnabled,
    pointsEarned,
    totalPointsPossible,
    rows
  };

  recordProfileQuizResults(
    profile.id,
    {
      sessionId: report.sessionId,
      shuffleCode: report.shuffleCode,
      dateIso: report.dateIso,
      correctCount,
      totalItems,
      accuracy,
      pointsEarned,
      totalPointsPossible,
      competitionEnabled: ses.competitionEnabled
    },
    rows
  );

  state.lastReport = report;
  state.reportMissedOnly = false;
  setActiveView("report");
  renderScoreReportView();
}

/**
 * Student Page Application (Part 3 of 3: Score Report, Export Center, Modals, & Events)
 */

function renderScoreReportView() {
  const uiLang = getActiveUiLanguage();
  const report = state.lastReport;
  const container = document.getElementById("scoreReportView");
  if (!report) {
    setActiveView("setup");
    return;
  }

  const rows = state.reportMissedOnly
    ? report.rows.filter((r) => r.status === "missed" || r.status === "pending")
    : report.rows;

  const rowsHtml = rows
    .map((r, idx) => {
      const typeLabel = getTestTypeDisplayName(r.typeId, uiLang, state.customTypes);
      const pillClass =
        r.status === "correct" || r.status === "override"
          ? "status-pill-correct"
          : r.status === "pending"
          ? "status-pill-pending"
          : "status-pill-missed";
      const statusText =
        r.status === "override"
          ? t("report.statusOverride", {}, uiLang)
          : r.status === "correct"
          ? t("report.statusCorrect", {}, uiLang)
          : r.status === "pending"
          ? t("report.statusPending", {}, uiLang)
          : t("report.statusMissed", {}, uiLang);
      const isOpenEnded = r.rawItem?.pattern === "open-ended";
      const canOverride = !isOpenEnded && (r.status === "missed" || r.status === "pending");
      const splitPipeLines = (txt) =>
        String(txt || "")
          .split(/\s*\|\s*/)
          .map((seg) => seg.trim())
          .filter(Boolean);
      const stuLines = splitPipeLines(
        localizeBinaryDisplayText(r.studentDisplay, r.rawItem || r, r.lessonMeta)
      );
      const corLines = splitPipeLines(
        localizeBinaryDisplayText(r.correctDisplay, r.rawItem || r, r.lessonMeta)
      );
      const isMultiAligned = stuLines.length >= 2 || corLines.length >= 2;
      const rowCount = Math.max(stuLines.length, corLines.length);
      const renderAlignedCol = (lines, bold, fallback) => {
        if (!isMultiAligned) {
          const content = escapeHtml(lines[0] || fallback);
          return bold ? `<strong>${content}</strong>` : content;
        }
        return Array.from({ length: rowCount }, (_, i) => {
          const rawItem = lines[i] || "-";
          const withNum = /^\d+\s*[:：]/.test(rawItem) ? rawItem : `${i + 1}: ${rawItem}`;
          const val = escapeHtml(withNum);
          return `<div style="white-space:nowrap;line-height:1.6;">${bold ? `<strong>${val}</strong>` : val}</div>`;
        }).join("");
      };

      return `
        <tr>
          <td>${idx + 1}</td>
          <td>${/^[一二三四五六七八九十]+、/.test(String(r.prompt || "").trim()) ? "" : `<span class="badge">${escapeHtml(typeLabel)}</span>`}<div style="margin-top:4px;">${formatPromptHtml(r.prompt)}</div></td>
          <td style="vertical-align:top;">${renderAlignedCol(stuLines, false, t("report.noAnswerGiven", {}, uiLang))}</td>
          <td style="vertical-align:top;">
            ${renderAlignedCol(corLines, true, "")}
            ${r.replacementDisplay ? `<div style="font-size:0.82rem;color:var(--text-muted);">${escapeHtml(t("report.colReplacement", {}, uiLang))}: <strong>${escapeHtml(r.replacementDisplay)}</strong></div>` : ""}
          </td>
          <td style="vertical-align:top;">
            <span class="${pillClass}">${escapeHtml(r.pairTotalCount > 0 && r.status !== "override" ? `${statusText} (${r.pairMatchedCount}/${r.pairTotalCount})` : statusText)}</span>
            ${
              isOpenEnded
                ? `<div class="action-bar" style="margin-top:6px;gap:6px;">
                    <button type="button" class="btn btn-sm ${r.status === "correct" ? "btn-success" : ""}" data-report-essay-idx="${r.itemIndex}" data-report-essay-verdict="correct">${escapeHtml(t("runner.markSelfCorrect", {}, uiLang))}</button>
                    <button type="button" class="btn btn-sm ${r.status === "missed" ? "btn-danger" : ""}" data-report-essay-idx="${r.itemIndex}" data-report-essay-verdict="missed">${escapeHtml(t("runner.markSelfMissed", {}, uiLang))}</button>
                  </div>`
                : canOverride
                ? `<div style="margin-top:6px;"><button type="button" class="btn btn-sm" data-override-idx="${r.itemIndex}">${escapeHtml(t("report.parentOverrideBtn", {}, uiLang))}</button></div>`
                : ""
            }
          </td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t("report.title", {}, uiLang))}</h2>
          <div style="font-size:0.88rem;color:var(--text-muted);">
            <strong>${escapeHtml(t("report.learnerLabel", {}, uiLang))}:</strong> ${escapeHtml(report.learnerNickname)}
            · <strong>Set #${escapeHtml(report.shuffleCode)}</strong>
          </div>
        </div>
        <div class="action-bar">
          <button type="button" class="btn btn-sm ${!state.reportMissedOnly ? "btn-primary" : ""}" id="reportFilterAllBtn">${escapeHtml(t("report.filterAll", {}, uiLang))}</button>
          <button type="button" class="btn btn-sm ${state.reportMissedOnly ? "btn-primary" : ""}" id="reportFilterMissedBtn">${escapeHtml(t("report.filterMissedOnly", {}, uiLang))}</button>
        </div>
      </div>

      <div class="report-summary-strip">
        <div class="stat-box"><div class="stat-box-label">${escapeHtml(t("report.learnerLabel", {}, uiLang))}</div><div class="stat-box-value">${escapeHtml(report.learnerNickname)}</div></div>
        <div class="stat-box"><div class="stat-box-label">${escapeHtml(t("report.setCodeLabel", {}, uiLang))}</div><div class="stat-box-value">#${escapeHtml(report.shuffleCode)}</div></div>
        <div class="stat-box"><div class="stat-box-label">${escapeHtml(t("report.scoreLabel", {}, uiLang))}</div><div class="stat-box-value">${report.correctCount} / ${report.totalItems}</div></div>
        <div class="stat-box"><div class="stat-box-label">${escapeHtml(t("report.accuracyLabel", {}, uiLang))}</div><div class="stat-box-value">${report.accuracy}%</div></div>
        ${report.competitionEnabled ? `<div class="stat-box"><div class="stat-box-label">${escapeHtml(t("report.pointsScoreLabel", {}, uiLang))}</div><div class="stat-box-value">${report.pointsEarned} / ${report.totalPointsPossible}</div></div>` : ""}
      </div>

      <div class="report-table-wrap">
        <table class="report-table">
          <thead>
            <tr>
              <th>${escapeHtml(t("report.colItem", {}, uiLang))}</th>
              <th>${escapeHtml(t("report.colQuestion", {}, uiLang))}</th>
              <th>${escapeHtml(t("report.colStudentAnswer", {}, uiLang))}</th>
              <th>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}</th>
              <th>${escapeHtml(t("report.colStatus", {}, uiLang))}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <div class="action-bar" style="margin-top:16px;">
        <button type="button" class="btn btn-primary" id="reportNewRoundBtn">${escapeHtml(t("report.newRound", {}, uiLang))}</button>
        <button type="button" class="btn" id="reportRetakeMissedBtn">${escapeHtml(t("report.retakeMissed", {}, uiLang))}</button>
        <button type="button" class="btn" id="reportExportBtn">${escapeHtml(t("quizSetup.generateExports", {}, uiLang))}</button>
      </div>
    </div>
  `;
}

async function getExportPayloadForDocType(docType) {
  if (docType === "score-report") {
    return state.lastReport || { learnerNickname: getActiveProfile().nickname, shuffleCode: "0000", correctCount: 0, totalItems: 0, accuracy: 0, rows: [] };
  }
  if (docType === "blank-quiz" || docType === "matching-answer-key") {
    if (state.session && state.session.items.length > 0) {
      const sortedSessionItems = sortItemsBySectionAndOrder(state.session.items);
      return { shuffleCode: state.session.shuffleCode, learnerName: getActiveProfile().nickname, items: sortedSessionItems };
    }
    const lessons = await getSelectedParsedLessons();
    const rawItems = buildQuizRoundItems(lessons, Math.max(1, Number(state.setup.questionCount) || 10));
    const sortedItems = sortItemsBySectionAndOrder(rawItems, lessons);
    return { shuffleCode: generateShuffleCode(), learnerName: getActiveProfile().nickname, items: sortedItems };
  }
  return getSelectedParsedLessons();
}

async function renderExportCenterView() {
  const uiLang = getActiveUiLanguage();
  const prefs = getDevicePreferences();
  const container = document.getElementById("exportCenterView");
  const cfg = state.exportCfg;
  const keyLocked = cfg.docType === "matching-answer-key" && !isParentPinUnlocked();

  let previewHtml = "";
  if (keyLocked) {
    previewHtml = `
      <div class="notice notice-warning">
        <p style="margin:0 0 8px;">${escapeHtml(t("exports.answerKeyLockedNotice", {}, uiLang))}</p>
        <button type="button" class="btn btn-sm btn-primary" id="exportUnlockPinBtn">${escapeHtml(t("pin.unlock", {}, uiLang))}</button>
      </div>
    `;
  } else {
    const payload = await getExportPayloadForDocType(cfg.docType);
    const exportOptions = {
      uiLang,
      appMeta: state.appMeta,
      customTypes: state.customTypes,
      pinyinMode: state.setup.pinyinMode,
      exportPinyinMode: cfg.exportPinyinMode || "off",
      customDocTitle: String(cfg.customDocTitle || "").trim(),
      wordBuildCount: Math.max(1, Number(state.setup.wordBuildCount) || 2),
      tianZiGeOnPrint: state.setup.tianZiGeOnPrint,
      includeFullReading: Boolean(cfg.includeFullReading),
      includeEnTranslation: Boolean(cfg.includeFullReading && cfg.includeEnTranslation),
      ...prefs
    };

    if (cfg.format === "png") {
      try {
        cfg.pngCards = await renderPaginatedPngCards(cfg.docType, payload, exportOptions);
        cfg.selectedPngPages = cfg.pngCards.map((c) => c.pageNumber);
      } catch (pngErr) {
        cfg.pngCards = [];
        cfg.selectedPngPages = [];
        previewHtml = `<div class="notice notice-error">${escapeHtml(pngErr?.message || String(pngErr))}</div>`;
      }
      if (cfg.pngCards.length > 0) {
        previewHtml = `
          <div class="png-cards-grid">
            ${cfg.pngCards
              .map(
                (c) => `
                <div class="png-card-frame">
                  <img src="${c.dataUrl}" alt="${escapeHtml(c.filename)}">
                  <div style="text-align:center;font-size:0.82rem;margin-top:6px;color:var(--text-muted);">${escapeHtml(t("exports.pngCardProgress", { current: c.pageNumber, total: c.totalPages }, uiLang))}</div>
                </div>`
              )
              .join("")}
          </div>
        `;
      }
    } else {
      const sheetHtml = generatePrintableHtmlDocument(cfg.docType, payload, exportOptions);
      previewHtml = `<div class="export-preview-stage" id="exportPrintStage">${sheetHtml}</div>`;
    }
  }

  container.innerHTML = `
    <div class="card no-print" style="margin-bottom:14px;">
      <div class="card-header">
        <h2 class="card-title">${escapeHtml(t("exports.title", {}, uiLang))}</h2>
        <button type="button" class="btn btn-sm" id="exportBackBtn">← ${escapeHtml(t("common.back", {}, uiLang))}</button>
      </div>

      <div class="three-col-grid">
        <div class="field">
          <label for="expDocType">${escapeHtml(t("exports.docType", {}, uiLang))}</label>
          <select id="expDocType">
            <option value="study-guide-single" ${cfg.docType === "study-guide-single" ? "selected" : ""}>${escapeHtml(t("exports.studyGuideSingle", {}, uiLang))}</option>
            <option value="study-guide-packet" ${cfg.docType === "study-guide-packet" ? "selected" : ""}>${escapeHtml(t("exports.studyGuidePacket", {}, uiLang))}</option>
            <option value="textbook-qa-key" ${cfg.docType === "textbook-qa-key" ? "selected" : ""}>${escapeHtml(t("exports.textbookQaKey", {}, uiLang))}</option>
            <option value="blank-quiz" ${cfg.docType === "blank-quiz" ? "selected" : ""}>${escapeHtml(t("exports.blankQuizSheet", {}, uiLang))}</option>
            <option value="matching-answer-key" ${cfg.docType === "matching-answer-key" ? "selected" : ""}>${escapeHtml(t("exports.matchingAnswerKey", {}, uiLang))}</option>
            <option value="score-report" ${cfg.docType === "score-report" ? "selected" : ""} ${!state.lastReport ? "disabled" : ""}>${escapeHtml(t("exports.scoreReportDoc", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="expFormat">${escapeHtml(t("exports.outputFormat", {}, uiLang))}</label>
          <select id="expFormat">
            <option value="pdf" ${cfg.format === "pdf" ? "selected" : ""}>${escapeHtml(t("exports.formatPdf", {}, uiLang))}</option>
            <option value="docx" ${cfg.format === "docx" ? "selected" : ""}>${escapeHtml(t("exports.formatDocx", {}, uiLang))}</option>
            <option value="png" ${cfg.format === "png" ? "selected" : ""}>${escapeHtml(t("exports.formatPngCards", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="expPaper">${escapeHtml(t("exports.paperSize", {}, uiLang))}</label>
          <select id="expPaper">
            <option value="folio" ${prefs.paperSize === "folio" ? "selected" : ""}>${escapeHtml(t("exports.paperFolio", {}, uiLang))}</option>
            <option value="a4" ${prefs.paperSize === "a4" ? "selected" : ""}>${escapeHtml(t("exports.paperA4", {}, uiLang))}</option>
            <option value="letter" ${prefs.paperSize === "letter" ? "selected" : ""}>${escapeHtml(t("exports.paperLetter", {}, uiLang))}</option>
            <option value="custom" ${prefs.paperSize === "custom" ? "selected" : ""}>${escapeHtml(t("exports.paperCustom", {}, uiLang))}</option>
          </select>
        </div>
      </div>

      ${
        prefs.paperSize === "custom"
          ? `<div class="two-col-grid">
              <div class="field"><label for="expCustomW">${escapeHtml(t("exports.customWidthMm", {}, uiLang))}</label><input type="number" id="expCustomW" value="${prefs.customWidthMm}"></div>
              <div class="field"><label for="expCustomH">${escapeHtml(t("exports.customHeightMm", {}, uiLang))}</label><input type="number" id="expCustomH" value="${prefs.customHeightMm}"></div>
            </div>`
          : ""
      }

      <div class="two-col-grid">
        <div class="field">
          <label for="expOrientation">${escapeHtml(t("exports.orientation", {}, uiLang))}</label>
          <select id="expOrientation">
            <option value="portrait" ${prefs.orientation === "portrait" ? "selected" : ""}>${escapeHtml(t("exports.portrait", {}, uiLang))}</option>
            <option value="landscape" ${prefs.orientation === "landscape" ? "selected" : ""}>${escapeHtml(t("exports.landscape", {}, uiLang))}</option>
          </select>
        </div>

        <div class="field">
          <label for="expMargins">${escapeHtml(t("exports.margins", {}, uiLang))}</label>
          <select id="expMargins">
            <option value="moderate" ${prefs.marginPreset === "moderate" ? "selected" : ""}>${escapeHtml(t("exports.marginModerate", {}, uiLang))}</option>
            <option value="normal" ${prefs.marginPreset === "normal" ? "selected" : ""}>${escapeHtml(t("exports.marginNormal", {}, uiLang))}</option>
            <option value="narrow" ${prefs.marginPreset === "narrow" ? "selected" : ""}>${escapeHtml(t("exports.marginNarrow", {}, uiLang))}</option>
          </select>
        </div>
      </div>

      <div class="two-col-grid">
        <div class="field">
          <label for="expCustomTitle">${escapeHtml(t("exports.customDocTitleLabel", {}, uiLang))}</label>
          <input type="text" id="expCustomTitle" value="${escapeHtml(cfg.customDocTitle || "")}" placeholder="${escapeHtml(t("exports.customDocTitlePlaceholder", {}, uiLang))}">
        </div>
        <div class="field">
          <label for="expPinyinMode">${escapeHtml(t("exports.exportPinyinLabel", {}, uiLang))}</label>
          <select id="expPinyinMode">
            <option value="off" ${(cfg.exportPinyinMode || "off") === "off" ? "selected" : ""}>${escapeHtml(t("exports.exportPinyinOff", {}, uiLang))}</option>
            <option value="on" ${cfg.exportPinyinMode === "on" ? "selected" : ""}>${escapeHtml(t("exports.exportPinyinOn", {}, uiLang))}</option>
            <option value="key-only" ${cfg.exportPinyinMode === "key-only" ? "selected" : ""}>${escapeHtml(t("exports.exportPinyinKeyOnly", {}, uiLang))}</option>
          </select>
        </div>
      </div>

      ${
        cfg.docType === "study-guide-single" || cfg.docType === "study-guide-packet"
          ? `<label class="checkbox-row" style="margin-bottom:8px;">
              <input type="checkbox" id="expIncludeFullReading" ${cfg.includeFullReading ? "checked" : ""}>
              <span>${escapeHtml(t("exports.includeFullReading", {}, uiLang))}</span>
            </label>
            ${
              cfg.includeFullReading
                ? `<label class="checkbox-row" style="margin:0 0 8px 20px;">
                    <input type="checkbox" id="expIncludeEnTranslation" ${cfg.includeEnTranslation ? "checked" : ""}>
                    <span>${escapeHtml(t("exports.includeEnTranslation", {}, uiLang))}</span>
                  </label>`
                : ""
            }`
          : ""
      }

      <label class="checkbox-row" style="margin-bottom:12px;">
        <input type="checkbox" id="expIncludeFooter" ${prefs.includeExportFooter ? "checked" : ""}>
        <span>${escapeHtml(t("exports.includeFooter", {}, uiLang))}</span>
      </label>

      <div class="action-bar">
        ${!keyLocked && cfg.format === "pdf" ? `<button type="button" class="btn btn-primary" id="expRunPrintBtn">${escapeHtml(t("exports.openPrintDialog", {}, uiLang))}</button>` : ""}
        ${!keyLocked && cfg.format === "docx" ? `<button type="button" class="btn btn-primary" id="expRunDocxBtn">${escapeHtml(t("exports.downloadDocx", {}, uiLang))}</button>` : ""}
        ${
          !keyLocked && cfg.format === "png" && cfg.pngCards.length > 0
            ? `<div class="png-page-picker" id="pngPagePicker" style="width:100%;">
                <button type="button" class="png-page-chip is-active" data-png-page="all">All (${cfg.pngCards.length})</button>
                ${cfg.pngCards
                  .map(
                    (c) => `<button type="button" class="png-page-chip is-active" data-png-page="${c.pageNumber}">Card ${c.pageNumber}</button>`
                  )
                  .join("")}
              </div>
              <button type="button" class="btn btn-primary" id="expSharePngBtn">${escapeHtml(t("exports.sharePngCards", {}, uiLang))}</button>
              <button type="button" class="btn" id="expDownloadPngBtn">${escapeHtml(t("exports.downloadPngCards", {}, uiLang))}</button>`
            : ""
        }
      </div>
    </div>
    <div id="exportPreviewOutput">${previewHtml}</div>
  `;
  setActiveView("export");
}

function openModal(innerHtml, wide = false) {
  const root = document.getElementById("modalRoot");
  const card = document.getElementById("modalCard");
  card.classList.toggle("modal-wide", wide);
  card.innerHTML = innerHtml;
  root.classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modalRoot").classList.add("hidden");
  document.getElementById("modalCard").innerHTML = "";
}

function requireParentPinThen(onSuccess) {
  if (isParentPinUnlocked()) {
    onSuccess();
    return;
  }
  const uiLang = getActiveUiLanguage();
  const configured = hasParentPinConfigured();

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${escapeHtml(t(configured ? "pin.title" : "pin.setupTitle", {}, uiLang))}</h3>
      <button type="button" class="btn btn-sm btn-ghost" data-close-modal>✕</button>
    </div>
    <p>${escapeHtml(t(configured ? "pin.enterPrompt" : "pin.setupPrompt", {}, uiLang))}</p>
    <div class="field">
      <input type="password" inputmode="numeric" maxlength="4" id="pinModalInput1" placeholder="${escapeHtml(t("pin.placeholder", {}, uiLang))}">
    </div>
    ${
      !configured
        ? `<div class="field"><label>${escapeHtml(t("pin.confirmPrompt", {}, uiLang))}</label><input type="password" inputmode="numeric" maxlength="4" id="pinModalInput2" placeholder="${escapeHtml(t("pin.placeholder", {}, uiLang))}"></div>`
        : ""
    }
    <div id="pinModalError" class="notice notice-error hidden"></div>
    <div class="action-bar" style="justify-content:flex-end;">
      <button type="button" class="btn" data-close-modal>${escapeHtml(t("common.cancel", {}, uiLang))}</button>
      <button type="button" class="btn btn-primary" id="pinModalSubmitBtn">${escapeHtml(t(configured ? "pin.unlock" : "pin.setPin", {}, uiLang))}</button>
    </div>
  `);

  document.getElementById("pinModalSubmitBtn").addEventListener("click", async () => {
    const p1 = document.getElementById("pinModalInput1").value.trim();
    const errEl = document.getElementById("pinModalError");
    if (!/^\d{4}$/.test(p1)) {
      errEl.textContent = t("pin.invalidFormat", {}, uiLang);
      errEl.classList.remove("hidden");
      return;
    }
    if (!configured) {
      const p2 = document.getElementById("pinModalInput2").value.trim();
      if (p1 !== p2) {
        errEl.textContent = t("pin.mismatch", {}, uiLang);
        errEl.classList.remove("hidden");
        return;
      }
      await setParentPin(p1);
    } else {
      const ok = await verifyParentPin(p1);
      if (!ok) {
        errEl.textContent = t("pin.incorrect", {}, uiLang);
        errEl.classList.remove("hidden");
        return;
      }
    }
    renderTopbarControls();
    closeModal();
    onSuccess();
  });
}

function openProfilesModal(manageUnlocked = false) {
  const uiLang = getActiveUiLanguage();
  const profiles = listProfiles();
  const active = getActiveProfile();
  const levels = state.catalog.levels || [];
  const summary = manageUnlocked ? buildProfileSummary(active) : null;

  openModal(
    `
    <div class="modal-header">
      <h3 class="modal-title">${escapeHtml(t("profiles.title", {}, uiLang))}</h3>
      <button type="button" class="btn btn-sm btn-ghost" data-close-modal>✕</button>
    </div>

    <div class="pill-list" style="margin-bottom:14px;">
      ${profiles
        .map(
          (p) => `
          <button type="button" class="chip-btn ${p.id === active.id ? "is-active" : ""}" data-switch-profile="${escapeHtml(p.id)}">
            <span class="profile-dot" style="background:${escapeHtml(p.color)};"></span>
            <span>${escapeHtml(p.icon)}</span>
            <span>${escapeHtml(p.nickname)}</span>
          </button>`
        )
        .join("")}
    </div>

    ${
      !manageUnlocked
        ? `<div class="action-bar">
            <button type="button" class="btn btn-primary" id="unlockProfileManagerBtn">${escapeHtml(t("profiles.manageBtn", {}, uiLang))}</button>
          </div>`
        : `
          <div class="two-col-grid" style="border-top:1px solid var(--border-subtle);padding-top:12px;">
            <div>
              <h4 style="margin:0 0 8px;">${escapeHtml(t("profiles.createBtn", {}, uiLang))}</h4>
              <div class="field"><input type="text" id="newProfName" placeholder="${escapeHtml(t("profiles.nicknamePlaceholder", {}, uiLang))}"></div>
              <div class="two-col-grid">
                <div class="field">
                  <label>${escapeHtml(t("profiles.colorDot", {}, uiLang))}</label>
                  <select id="newProfColor">${PROFILE_COLORS.map((c) => `<option value="${c}">${c}</option>`).join("")}</select>
                </div>
                <div class="field">
                  <label>${escapeHtml(t("profiles.icon", {}, uiLang))}</label>
                  <select id="newProfIcon">${PROFILE_ICONS.map((ic) => `<option value="${ic}">${ic}</option>`).join("")}</select>
                </div>
              </div>
              <div class="field">
                <label>${escapeHtml(t("profiles.defaultLevel", {}, uiLang))}</label>
                <select id="newProfLevel">
                  <option value="">${escapeHtml(t("common.none", {}, uiLang))}</option>
                  ${levels.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join("")}
                </select>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="createProfSubmitBtn">${escapeHtml(t("common.add", {}, uiLang))}</button>
            </div>

            <div>
              <h4 style="margin:0 0 8px;">${escapeHtml(active.nickname)} — ${escapeHtml(t("common.edit", {}, uiLang))}</h4>
              <div class="field"><input type="text" id="editProfName" value="${escapeHtml(active.nickname)}"></div>
              <div class="action-bar" style="margin-bottom:10px;">
                <button type="button" class="btn btn-sm" id="renameProfBtn">${escapeHtml(t("common.rename", {}, uiLang))}</button>
                <button type="button" class="btn btn-sm" id="resetProfHistBtn">${escapeHtml(t("profiles.resetHistory", {}, uiLang))}</button>
                <button type="button" class="btn btn-sm btn-danger" id="deleteProfBtn">${escapeHtml(t("common.delete", {}, uiLang))}</button>
              </div>
              <div class="action-bar">
                <button type="button" class="btn btn-sm" id="exportOneProfBtn">${escapeHtml(t("profiles.exportOne", {}, uiLang))}</button>
                <button type="button" class="btn btn-sm" id="exportAllProfBtn">${escapeHtml(t("profiles.exportAll", {}, uiLang))}</button>
                <input type="file" id="importProfFileInput" accept=".json,application/json" class="hidden">
                <button type="button" class="btn btn-sm" id="importProfBtn">${escapeHtml(t("profiles.importProfiles", {}, uiLang))}</button>
              </div>
            </div>
          </div>

          <div style="border-top:1px solid var(--border-subtle);margin-top:14px;padding-top:12px;">
            <h4 style="margin:0 0 8px;">${escapeHtml(t("profiles.summaryTitle", {}, uiLang))}</h4>
            ${
              summary.recentSessions.length === 0
                ? `<p style="color:var(--text-muted);">${escapeHtml(t("profiles.noSessionsYet", {}, uiLang))}</p>`
                : `
                  <div class="two-col-grid">
                    <div>
                      <strong>${escapeHtml(t("profiles.recentSessions", {}, uiLang))}</strong>
                      <ul>${summary.recentSessions.map((s) => `<li>Set #${escapeHtml(s.shuffleCode)} — ${s.correctCount}/${s.totalItems} (${s.accuracy}%)</li>`).join("")}</ul>
                    </div>
                    <div>
                      <strong>${escapeHtml(t("profiles.accuracyBySubject", {}, uiLang))}</strong>
                      <ul>${summary.accuracyBySubject.map((a) => `<li>${escapeHtml(a.label)}: ${a.accuracy}% (${a.attempts})</li>`).join("")}</ul>
                    </div>
                  </div>
                  ${summary.topMissedTopics.length > 0 ? `<strong>${escapeHtml(t("profiles.topMissedTopics", {}, uiLang))}</strong><ul>${summary.topMissedTopics.map((m) => `<li>${escapeHtml(m.topic)} (${m.missedCount})</li>`).join("")}</ul>` : ""}
                `
            }
          </div>
        `
    }
  `,
    manageUnlocked
  );
}

function openAboutModal() {
  const uiLang = getActiveUiLanguage();
  const identity = getAppIdentity(state.appMeta);
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${escapeHtml(t("about.title", {}, uiLang))}</h3>
      <button type="button" class="btn btn-sm btn-ghost" data-close-modal>✕</button>
    </div>
    <p><strong>${escapeHtml(formatAppTitleWithVersion(identity))}</strong></p>
    <p>${escapeHtml(formatIdentityFooter(uiLang, identity))}</p>
    <p>${escapeHtml(t("about.description", {}, uiLang))}</p>
    <p style="font-size:0.86rem;color:var(--text-muted);">${escapeHtml(t("about.deviceStorageNote", {}, uiLang))}</p>
  `);
}

const libraryWideMedia = window.matchMedia("(min-width: 680px)");
let isLibraryOpen = libraryWideMedia.matches;
let lastLibraryWideState = libraryWideMedia.matches;

function injectLibraryCollapseStyles() {
  if (document.getElementById("studyLibraryResponsiveStyles")) return;
  const style = document.createElement("style");
  style.id = "studyLibraryResponsiveStyles";
  style.textContent = `
    .study-two-col-shell {
      display: flex;
      align-items: flex-start;
      gap: 16px;
    }

    .study-two-col-main {
      flex: 1;
      min-width: 0;
    }

    #libraryPanel {
      box-sizing: border-box;
      flex: 0 0 300px;
      width: 300px;
    }

    @media (min-width: 1024px) {
      #libraryPanel {
        flex: 0 0 320px;
        width: 320px;
      }
    }

    @media (min-width: 680px) {
      body.library-collapsed #libraryPanel {
        display: none;
      }
    }

    @media (max-width: 679.98px) {
      body.library-collapsed #libraryPanel {
        display: none;
      }

      body:not(.library-collapsed) #libraryPanel {
        position: fixed;
        inset: 12px auto 12px 12px;
        width: min(88vw, 340px);
        max-height: calc(100dvh - 24px);
        overflow-y: auto;
        z-index: 40;
        margin: 0;
      }
    }

    #libraryDrawerBackdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.45);
      z-index: 35;
    }

    #libraryDrawerBackdrop.hidden {
      display: none;
    }

    .library-collapse-btn {
      min-width: 36px;
      min-height: 36px;
      padding: 0 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .library-reopen-btn {
      min-height: 36px;
      padding: 0 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      white-space: nowrap;
    }

    body:not(.library-collapsed) .library-reopen-btn,
    body:not(.library-collapsed) #libraryGlobalReopenBar {
      display: none;
    }

    @media screen {
      #exportPrintStage.export-preview-stage {
        display: block !important;
        text-align: left !important;
        overflow-x: auto !important;
        -webkit-overflow-scrolling: touch;
      }

      #exportPrintStage .export-sheet[data-export-surface="true"] {
        margin-left: 0 !important;
        margin-right: auto !important;
      }
    }

    .png-page-picker {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin: 0 0 10px;
    }

    .png-page-chip {
      min-height: 36px;
      padding: 4px 12px;
      border-radius: 999px;
      border: 1px solid var(--border-subtle, #cbd5e1);
      background: var(--surface-card, #ffffff);
      color: var(--text-primary, #1e293b);
      font-size: 0.85rem;
      cursor: pointer;
    }

    .png-page-chip.is-active {
      background: #1d4ed8;
      border-color: #1d4ed8;
      color: #ffffff;
      font-weight: 600;
    }
  `;
  document.head.appendChild(style);
}

function ensureLibraryShellControls() {
  const panel = document.getElementById("libraryPanel");
  const stage = document.getElementById("workspaceStage");
  if (!panel || !stage) return;

  if (panel.parentElement && panel.parentElement === stage.parentElement) {
    panel.parentElement.classList.add("study-two-col-shell");
  }
  stage.classList.add("study-two-col-main");

  if (!document.getElementById("libraryGlobalReopenBar")) {
    const reopenBar = document.createElement("div");
    reopenBar.id = "libraryGlobalReopenBar";
    reopenBar.className = "action-bar no-print";
    reopenBar.style.marginBottom = "10px";

    const reopenBtn = document.createElement("button");
    reopenBtn.type = "button";
    reopenBtn.id = "reopenLibraryGlobalBtn";
    reopenBtn.className = "btn library-reopen-btn";
    reopenBtn.setAttribute("data-reopen-library", "");
    reopenBtn.setAttribute("aria-controls", "libraryPanel");
    reopenBtn.setAttribute("aria-expanded", String(Boolean(isLibraryOpen)));
    reopenBtn.textContent = "» Library";
    reopenBtn.addEventListener("click", () => {
      setLibraryPanelOpen(true);
    });

    reopenBar.appendChild(reopenBtn);
    stage.insertBefore(reopenBar, stage.firstChild);
  }

  if (!document.getElementById("libraryCollapseBtn")) {
    const titleEl = document.getElementById("libraryPanelTitle");
    const archivedToggle = document.getElementById("showArchivedToggle");
    const archivedWrap = archivedToggle ? archivedToggle.closest("label") || archivedToggle : null;
    const headerRow =
      (titleEl && titleEl.parentElement) ||
      (archivedWrap && archivedWrap.parentElement) ||
      panel;

    headerRow.style.display = "flex";
    headerRow.style.alignItems = "center";
    headerRow.style.justifyContent = "space-between";
    headerRow.style.gap = "8px";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "libraryCollapseBtn";
    btn.className = "btn btn-sm library-collapse-btn";
    btn.textContent = "«";
    btn.title = "Collapse Study Library";
    btn.setAttribute("aria-label", "Collapse Study Library");
    btn.setAttribute("aria-controls", "libraryPanel");
    btn.addEventListener("click", () => {
      setLibraryPanelOpen(false);
    });

    const rightControls = document.createElement("div");
    rightControls.style.display = "inline-flex";
    rightControls.style.alignItems = "center";
    rightControls.style.gap = "8px";
    rightControls.style.marginLeft = "auto";

    if (archivedWrap && archivedWrap.parentElement === headerRow) {
      rightControls.appendChild(archivedWrap);
    }
    rightControls.appendChild(btn);
    headerRow.appendChild(rightControls);
  }

  if (!document.getElementById("libraryDrawerBackdrop")) {
    const backdrop = document.createElement("div");
    backdrop.id = "libraryDrawerBackdrop";
    backdrop.className = "hidden";
    backdrop.addEventListener("click", () => {
      setLibraryPanelOpen(false);
    });
    document.body.appendChild(backdrop);
  }
}

function syncLibraryToggleUi() {
  const isWide = libraryWideMedia.matches;
  document.body.classList.toggle("library-collapsed", !isLibraryOpen);

  const backdrop = document.getElementById("libraryDrawerBackdrop");
  if (backdrop) {
    backdrop.classList.toggle("hidden", isWide || !isLibraryOpen);
  }

  const expandedValue = String(Boolean(isLibraryOpen));
  const collapseBtn = document.getElementById("libraryCollapseBtn");
  if (collapseBtn) {
    collapseBtn.setAttribute("aria-expanded", expandedValue);
    collapseBtn.setAttribute("aria-controls", "libraryPanel");
  }

  document.querySelectorAll("[data-reopen-library]").forEach((btn) => {
    btn.setAttribute("aria-expanded", expandedValue);
    btn.setAttribute("aria-controls", "libraryPanel");
  });
}

function setLibraryPanelOpen(open) {
  isLibraryOpen = Boolean(open);
  syncLibraryToggleUi();
}

function initResponsiveLibraryLayout() {
  injectLibraryCollapseStyles();
  ensureLibraryShellControls();
  syncLibraryToggleUi();

  libraryWideMedia.addEventListener("change", (e) => {
    if (e.matches !== lastLibraryWideState) {
      lastLibraryWideState = e.matches;
      isLibraryOpen = e.matches;
      syncLibraryToggleUi();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !libraryWideMedia.matches && isLibraryOpen) {
      setLibraryPanelOpen(false);
    }
  });
}

function bindStudentEvents() {
  document.getElementById("themeSelect").addEventListener("change", (e) => {
    const prefs = updateDevicePreferences({ theme: e.target.value });
    applyThemePreference(prefs.theme);
  });

  document.getElementById("uiLangSelect").addEventListener("change", () => {
    setUiLanguagePreference(document.getElementById("uiLangSelect").value);
    renderTopbarControls();
    renderLibrarySidebar();
    if (state.activeView === "setup") renderSetupView();
    else if (state.activeView === "runner") renderQuizRunnerView();
    else if (state.activeView === "report") renderScoreReportView();
    else if (state.activeView === "export") renderExportCenterView();
  });

  document.getElementById("pinStatusBtn").addEventListener("click", () => {
    if (isParentPinUnlocked()) {
      lockParentPinSession();
      renderTopbarControls();
    } else {
      requireParentPinThen(() => {
        if (state.activeView === "export") renderExportCenterView();
      });
    }
  });

  document.getElementById("aboutBtn").addEventListener("click", openAboutModal);
  document.getElementById("profileSwitcherBtn").addEventListener("click", () => openProfilesModal(isParentPinUnlocked()));

  document.getElementById("showArchivedToggle").addEventListener("change", (e) => {
    state.showArchived = e.target.checked;
    renderLibrarySidebar();
  });
  document.getElementById("librarySearchInput").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderLibrarySidebar();
  });
  document.getElementById("selectAllLessonsBtn").addEventListener("click", () => {
    getFilteredLessonsByHierarchy().forEach((l) => state.selectedLessonIds.add(l.id));
    renderLibrarySidebar();
    if (state.activeView === "setup") renderSetupView();
  });
  document.getElementById("clearLessonsBtn").addEventListener("click", () => {
    state.selectedLessonIds.clear();
    renderLibrarySidebar();
    if (state.activeView === "setup") renderSetupView();
  });

  document.getElementById("loadLocalMdBtn").addEventListener("click", () => {
    document.getElementById("localMdInput").click();
  });
  document.getElementById("localMdInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseLessonMarkdown(text, state.customTypes, {
      title: file.name.replace(/\.md$/i, ""),
      readingConfig: state.appMeta
    });
    const id = `local-${Date.now().toString(36)}`;
    parsed.meta.lessonId = id;
    const catalogEntry = {
      id,
      title: `${parsed.meta.lessonTitle} (Local)`,
      levelId: parsed.meta.levelId || "local",
      level: parsed.meta.level || "Local",
      subjectId: parsed.meta.subjectId || "local",
      subject: parsed.meta.subject || "Local",
      bookId: parsed.meta.bookId || "local",
      book: parsed.meta.book || "On-Device",
      term: parsed.meta.term || "",
      language: parsed.meta.language || "en",
      archived: false,
      isLocal: true,
      parsed
    };
    state.localLessons.unshift({ catalogEntry });
    state.selectedLessonIds.add(id);
    const notice = document.getElementById("localMdNotice");
    notice.textContent = t("library.localMdNotice", {}, getActiveUiLanguage());
    notice.classList.remove("hidden");
    renderLibrarySidebar();
    if (state.activeView === "setup") renderSetupView();
    e.target.value = "";
  });

  document.getElementById("libraryPanel").addEventListener("click", (e) => {
    const lvBtn = e.target.closest("[data-level-id]");
    if (lvBtn) {
      const id = lvBtn.dataset.levelId;
      if (state.selectedLevelIds.has(id)) state.selectedLevelIds.delete(id);
      else state.selectedLevelIds.add(id);
      renderLibrarySidebar();
      if (state.activeView === "setup") renderSetupView();
      return;
    }
    const subBtn = e.target.closest("[data-subject-id]");
    if (subBtn) {
      const id = subBtn.dataset.subjectId;
      if (state.selectedSubjectIds.has(id)) state.selectedSubjectIds.delete(id);
      else state.selectedSubjectIds.add(id);
      renderLibrarySidebar();
      if (state.activeView === "setup") renderSetupView();
      return;
    }
    const bkBtn = e.target.closest("[data-book-id]");
    if (bkBtn) {
      const id = bkBtn.dataset.bookId;
      if (state.selectedBookIds.has(id)) state.selectedBookIds.delete(id);
      else state.selectedBookIds.add(id);
      renderLibrarySidebar();
      if (state.activeView === "setup") renderSetupView();
    }
  });

  document.getElementById("libraryPanel").addEventListener("change", (e) => {
    const chk = e.target.closest("[data-lesson-check]");
    if (chk) {
      const id = chk.dataset.lessonCheck;
      if (chk.checked) state.selectedLessonIds.add(id);
      else state.selectedLessonIds.delete(id);
      renderLibrarySidebar();
      if (state.activeView === "setup") renderSetupView();
    }
  });

  const stage = document.getElementById("workspaceStage");
  stage.addEventListener("change", async (e) => {
    const id = e.target.id;
    if (id === "setupMixMode") state.setup.mixMode = e.target.value;
    else if (id === "setupWordBuildCount") state.setup.wordBuildCount = Math.max(1, Number(e.target.value) || 2);
    else if (id === "setupItemPool") state.setup.itemPool = e.target.value;
    else if (id === "setupCount") state.setup.questionCount = Math.max(1, Number(e.target.value) || 10);
    else if (id === "setupGradingTiming") state.setup.gradingTiming = e.target.value;
    else if (id === "setupPinyinMode") state.setup.pinyinMode = e.target.value;
    else if (id === "setupCaseSensitive") state.setup.caseSensitive = e.target.checked;
    else if (id === "setupMtfPlain") state.setup.runMtfAsPlainTf = e.target.checked;
    else if (id === "setupAccentTol") state.setup.accentTolerance = e.target.checked;
    else if (id === "setupTianZiGePrint") state.setup.tianZiGeOnPrint = e.target.checked;
    else if (id === "setupCompetitionToggle") {
      state.setup.competitionEnabled = e.target.checked;
      renderSetupView();
    } else if (id === "setupTimerSeconds") state.setup.timerSeconds = Math.max(0, Number(e.target.value) || 0);
    else if (id === "setupBlindMode") state.setup.blindMode = e.target.checked;
    else if (id === "setupClincherRound") state.setup.clincherRound = e.target.checked;
    else if (e.target.dataset.matchLeft && state.session) {
      const idx = state.session.currentIndex;
      const prev = state.session.responses[idx] || {};
      state.session.responses[idx] = {
        ...prev,
        matches: { ...(prev.matches || {}), [e.target.dataset.matchLeft]: e.target.value }
      };
    } else if (e.target.dataset.clozeSlot !== undefined && state.session) {
      const idx = state.session.currentIndex;
      const total = Number(e.target.dataset.clozeTotal) || 0;
      const slotIdx = Number(e.target.dataset.clozeSlot);
      const prev = state.session.responses[idx] || {};
      const parts = String(prev.value || "").split("；");
      while (parts.length < total) parts.push("");
      parts[slotIdx] = e.target.value;
      state.session.responses[idx] = { ...prev, value: parts.join("；") };
    } else if (id === "expDocType") {
      state.exportCfg.docType = e.target.value;
      await renderExportCenterView();
    } else if (id === "expFormat") {
      state.exportCfg.format = e.target.value;
      await renderExportCenterView();
    } else if (id === "expPaper") {
      updateDevicePreferences({ paperSize: e.target.value });
      await renderExportCenterView();
    } else if (id === "expCustomW") {
      updateDevicePreferences({ customWidthMm: Number(e.target.value) || 215.9 });
      await renderExportCenterView();
    } else if (id === "expCustomH") {
      updateDevicePreferences({ customHeightMm: Number(e.target.value) || 330.2 });
      await renderExportCenterView();
    } else if (id === "expOrientation") {
      updateDevicePreferences({ orientation: e.target.value });
      await renderExportCenterView();
    } else if (id === "expMargins") {
      updateDevicePreferences({ marginPreset: e.target.value });
      await renderExportCenterView();
    } else if (id === "studyShowEnTranslation") {
      state.showReadingTranslation = e.target.checked;
      await renderStudyGuideView();
    } else if (id === "expPinyinMode") {
      state.exportCfg.exportPinyinMode = e.target.value;
      await renderExportCenterView();
    } else if (id === "expCustomTitle") {
      state.exportCfg.customDocTitle = e.target.value;
      await renderExportCenterView();
    } else if (id === "expIncludeFullReading") {
      state.exportCfg.includeFullReading = e.target.checked;
      if (!e.target.checked) state.exportCfg.includeEnTranslation = false;
      await renderExportCenterView();
    } else if (id === "expIncludeEnTranslation") {
      state.exportCfg.includeEnTranslation = e.target.checked;
      await renderExportCenterView();
    } else if (id === "expIncludeFooter") {
      updateDevicePreferences({ includeExportFooter: e.target.checked });
      await renderExportCenterView();
    }
  });

  stage.addEventListener("input", (e) => {
    if (!state.session) return;
    const idx = state.session.currentIndex;
    const prev = state.session.responses[idx] || {};
    if (e.target.id === "runnerTypedAnswer") {
      state.session.responses[idx] = { ...prev, value: e.target.value };
    } else if (e.target.id === "runnerReplacementInput") {
      state.session.responses[idx] = { ...prev, replacement: e.target.value };
    } else if (e.target.dataset.wordBuildSlot !== undefined) {
      const total = Math.max(1, Number(e.target.dataset.wordBuildTotal) || 2);
      const slotIdx = Number(e.target.dataset.wordBuildSlot);
      const arr = String(prev.value || "").split("/");
      while (arr.length < total) arr.push("");
      arr[slotIdx] = e.target.value.replace(/\//g, "").trim();
      state.session.responses[idx] = {
        ...prev,
        value: arr.slice(0, total).join("/")
      };
    }
  });

  stage.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const id = btn.id;

    try {
      if (btn.hasAttribute("data-reopen-library")) {
        setLibraryPanelOpen(true);
      } else if (btn.dataset.setupType) {
        const tp = btn.dataset.setupType;
        if (state.setup.selectedTestTypes.has(tp)) state.setup.selectedTestTypes.delete(tp);
        else state.setup.selectedTestTypes.add(tp);
        renderSetupView();
      } else if (btn.dataset.compDiff) {
        const df = btn.dataset.compDiff;
        if (state.setup.selectedDifficulties.has(df)) state.setup.selectedDifficulties.delete(df);
        else state.setup.selectedDifficulties.add(df);
        renderSetupView();
      } else if (id === "startQuizBtn") {
        await startQuizSession();
      } else if (btn.dataset.studyTab) {
        state.studyGuideTab = btn.dataset.studyTab;
        await renderStudyGuideView();
      } else if (id === "openStudyGuideBtn") {
        state.studyGuideTab = "guide";
        await renderStudyGuideView();
      } else if (id === "openExportsBtn" || id === "exportFromStudyBtn") {
        state.exportCfg.docType = state.selectedLessonIds.size > 1 ? "study-guide-packet" : "study-guide-single";
        await renderExportCenterView();
      } else if (id === "backFromStudyBtn" || id === "exportBackBtn" || id === "reportNewRoundBtn") {
        setActiveView("setup");
        renderSetupView();
      } else if (btn.dataset.choiceVal && state.session) {
        const idx = state.session.currentIndex;
        state.session.responses[idx] = { value: btn.dataset.choiceVal };
        renderQuizRunnerView();
      } else if (btn.dataset.radicalChar && state.session) {
        const idx = state.session.currentIndex;
        const prev = state.session.responses[idx] || {};
        const picked = new Set(
          Array.from(String(prev.value || "").replace(/[/／、，,;；.\s]+/g, ""))
        );
        const ch = btn.dataset.radicalChar;
        const maxPick = Number(btn.dataset.radicalMax) || 0;
        if (picked.has(ch)) {
          picked.delete(ch);
        } else if (maxPick <= 0 || picked.size < maxPick) {
          picked.add(ch);
        }
        state.session.responses[idx] = { ...prev, value: Array.from(picked).join("、") };
        renderQuizRunnerView();
      } else if (btn.dataset.seqToken && state.session) {
        const idx = state.session.currentIndex;
        const prev = state.session.responses[idx] || {};
        const isDigits = btn.dataset.seqMode === "digits";
        const curRaw = String(prev.value || "").trim();
        const arr = isDigits
          ? curRaw.split("").filter(Boolean)
          : curRaw.split(/[、，,\s]+/).filter(Boolean);
        const tok = btn.dataset.seqToken;
        const pos = arr.indexOf(tok);
        if (pos >= 0) arr.splice(pos, 1);
        else arr.push(tok);
        state.session.responses[idx] = {
          ...prev,
          value: isDigits ? arr.join("") : arr.join(" ")
        };
        renderQuizRunnerView();
      } else if (btn.dataset.binaryVal && state.session) {
        const idx = state.session.currentIndex;
        const prev = state.session.responses[idx] || {};
        state.session.responses[idx] = { ...prev, value: btn.dataset.binaryVal };
        renderQuizRunnerView();
      } else if (btn.dataset.essayVerdict && state.session) {
        const idx = state.session.currentIndex;
        const prev = state.session.responses[idx] || {};
        state.session.responses[idx] = { ...prev, parentVerdict: btn.dataset.essayVerdict };
        renderQuizRunnerView();
      } else if (id === "runnerCheckBtn" && state.session) {
        stopQuestionTimer();
        state.session.checkedMap[state.session.currentIndex] = true;
        renderQuizRunnerView();
      } else if (id === "runnerPrevBtn" && state.session && state.session.currentIndex > 0) {
        state.session.currentIndex -= 1;
        renderQuizRunnerView();
        startQuestionTimer();
      } else if (id === "runnerNextBtn" && state.session && state.session.currentIndex < state.session.items.length - 1) {
        state.session.currentIndex += 1;
        renderQuizRunnerView();
        startQuestionTimer();
      } else if (id === "runnerStartClincherBtn" && state.session && state.session.clincherQueue.length > 0) {
        const nextClincher = state.session.clincherQueue.shift();
        state.session.items.push({ ...nextClincher, isClincher: true });
        state.session.currentIndex = state.session.items.length - 1;
        renderQuizRunnerView();
        startQuestionTimer();
      } else if (id === "runnerSubmitAllBtn") {
        finishQuizSession();
      } else if (id === "reportFilterAllBtn") {
        state.reportMissedOnly = false;
        renderScoreReportView();
      } else if (id === "reportFilterMissedBtn") {
        state.reportMissedOnly = true;
        renderScoreReportView();
      } else if (btn.dataset.reportEssayIdx !== undefined && state.lastReport) {
        const rIdx = Number(btn.dataset.reportEssayIdx);
        const verdict = btn.dataset.reportEssayVerdict;
        const rep = state.lastReport;
        const target = rep.rows.find((r) => r.itemIndex === rIdx);
        if (target && (verdict === "correct" || verdict === "missed")) {
          target.status = verdict;
          if (state.session?.responses?.[rIdx]) {
            state.session.responses[rIdx].parentVerdict = verdict;
          }
          rep.correctCount = rep.rows.reduce((sum, r) => {
            if (r.pairTotalCount > 0) {
              return sum + (r.status === "override" ? r.pairTotalCount : r.pairMatchedCount || 0);
            }
            return sum + (r.status === "correct" || r.status === "override" ? 1 : 0);
          }, 0);
          rep.accuracy = rep.totalItems > 0 ? Math.round((rep.correctCount / rep.totalItems) * 100) : 0;
          rep.pointsEarned = rep.rows.reduce((sum, r) => {
            const pts = getDifficultyPoints(r.difficulty);
            if (r.pairTotalCount > 0) {
              return sum + (r.status === "override" ? r.pairTotalCount : r.pairMatchedCount || 0) * pts;
            }
            return sum + (r.status === "correct" || r.status === "override" ? pts : 0);
          }, 0);
          renderScoreReportView();
        }
      } else if (btn.dataset.overrideIdx !== undefined) {
        const rIdx = Number(btn.dataset.overrideIdx);
        requireParentPinThen(() => {
          const rep = state.lastReport;
          const target = rep.rows.find((r) => r.itemIndex === rIdx);
          if (target && target.status !== "correct" && target.status !== "override") {
            target.status = "override";
            rep.correctCount = rep.rows.reduce((sum, r) => {
              if (r.pairTotalCount > 0) {
                return sum + (r.status === "override" ? r.pairTotalCount : r.pairMatchedCount || 0);
              }
              return sum + (r.status === "correct" || r.status === "override" ? 1 : 0);
            }, 0);
            rep.accuracy = rep.totalItems > 0 ? Math.round((rep.correctCount / rep.totalItems) * 100) : 0;
            applyParentOverrideToProfile(rep.profileId, rep.sessionId, target.statKey);
            renderScoreReportView();
          }
        });
      } else if (id === "reportRetakeMissedBtn" && state.lastReport) {
        const missedItems = state.lastReport.rows.filter((r) => r.status === "missed").map((r) => r.rawItem);
        if (missedItems.length > 0) await startQuizSession(missedItems);
      } else if (id === "reportExportBtn") {
        state.exportCfg.docType = "score-report";
        await renderExportCenterView();
      } else if (id === "exportUnlockPinBtn") {
        requireParentPinThen(() => renderExportCenterView());
      } else if (id === "expRunPrintBtn") {
        const payload = await getExportPayloadForDocType(state.exportCfg.docType);
        triggerPrintExport({
          ...getDevicePreferences(),
          uiLang: getActiveUiLanguage(),
          docType: state.exportCfg.docType,
          payload,
          customDocTitle: String(state.exportCfg.customDocTitle || "").trim(),
          shuffleCode: payload?.shuffleCode || ""
        });
      } else if (btn.dataset.pngPage !== undefined) {
        const cards = state.exportCfg.pngCards || [];
        const picked = new Set(state.exportCfg.selectedPngPages || []);
        if (btn.dataset.pngPage === "all") {
          cards.forEach((c) => picked.add(c.pageNumber));
        } else {
          const num = Number(btn.dataset.pngPage);
          if (picked.has(num) && picked.size > 1) picked.delete(num);
          else picked.add(num);
        }
        state.exportCfg.selectedPngPages = cards
          .map((c) => c.pageNumber)
          .filter((n) => picked.has(n));
        const allOn = state.exportCfg.selectedPngPages.length === cards.length;
        document.querySelectorAll("#pngPagePicker [data-png-page]").forEach((chip) => {
          const val = chip.dataset.pngPage;
          chip.classList.toggle("is-active", val === "all" ? allOn : picked.has(Number(val)));
        });
      } else if (id === "expRunDocxBtn") {
        const payload = await getExportPayloadForDocType(state.exportCfg.docType);
        const exportOpts = {
          uiLang: getActiveUiLanguage(),
          appMeta: state.appMeta,
          customTypes: state.customTypes,
          pinyinMode: state.setup.pinyinMode,
          exportPinyinMode: state.exportCfg.exportPinyinMode || "off",
          customDocTitle: String(state.exportCfg.customDocTitle || "").trim(),
          wordBuildCount: Math.max(1, Number(state.setup.wordBuildCount) || 2),
          tianZiGeOnPrint: state.setup.tianZiGeOnPrint,
          includeFullReading: Boolean(state.exportCfg.includeFullReading),
          includeEnTranslation: Boolean(
            state.exportCfg.includeFullReading && state.exportCfg.includeEnTranslation
          ),
          ...getDevicePreferences()
        };
        const blob = exportToDocxBlob(state.exportCfg.docType, payload, exportOpts);
        downloadBlob(blob, buildExportFilename(state.exportCfg.docType, payload, "docx", exportOpts));
      } else if (id === "expSharePngBtn") {
        const chosen = new Set(state.exportCfg.selectedPngPages || []);
        const targetCards = state.exportCfg.pngCards.filter((c) => chosen.has(c.pageNumber));
        await shareOrDownloadPngCards(targetCards.length ? targetCards : state.exportCfg.pngCards, "Study Hub");
      } else if (id === "expDownloadPngBtn") {
        const chosen = new Set(state.exportCfg.selectedPngPages || []);
        const targetCards = state.exportCfg.pngCards.filter((c) => chosen.has(c.pageNumber));
        (targetCards.length ? targetCards : state.exportCfg.pngCards).forEach((c) => downloadBlob(c.blob, c.filename));
      }
    } catch (err) {
      alert(err?.message || String(err));
    }
  });

  document.getElementById("modalRoot").addEventListener("click", async (e) => {
    if (e.target.id === "modalRoot" || e.target.closest("[data-close-modal]")) {
      closeModal();
      return;
    }
    const switchBtn = e.target.closest("[data-switch-profile]");
    if (switchBtn) {
      const prof = switchActiveProfile(switchBtn.dataset.switchProfile);
      renderTopbarControls();
      if (prof.defaultLevelId) {
        state.selectedLevelIds = new Set([prof.defaultLevelId]);
        renderLibrarySidebar();
      }
      openProfilesModal(isParentPinUnlocked());
      return;
    }
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.id === "unlockProfileManagerBtn") {
      requireParentPinThen(() => openProfilesModal(true));
    } else if (btn.id === "createProfSubmitBtn") {
      const name = document.getElementById("newProfName").value.trim();
      if (!name) return;
      createProfile({
        nickname: name,
        color: document.getElementById("newProfColor").value,
        icon: document.getElementById("newProfIcon").value,
        defaultLevelId: document.getElementById("newProfLevel").value
      });
      renderTopbarControls();
      openProfilesModal(true);
    } else if (btn.id === "renameProfBtn") {
      const name = document.getElementById("editProfName").value.trim();
      if (name) updateProfile(getActiveProfile().id, { nickname: name });
      renderTopbarControls();
      openProfilesModal(true);
    } else if (btn.id === "resetProfHistBtn") {
      if (confirm(t("profiles.resetConfirm", {}, getActiveUiLanguage()))) {
        resetProfileHistory(getActiveProfile().id);
        openProfilesModal(true);
      }
    } else if (btn.id === "deleteProfBtn") {
      if (confirm(t("profiles.deleteConfirm", {}, getActiveUiLanguage()))) {
        try {
          deleteProfile(getActiveProfile().id);
          renderTopbarControls();
          openProfilesModal(true);
        } catch (err) {
          alert(err.message);
        }
      }
    } else if (btn.id === "exportOneProfBtn") {
      const prof = getActiveProfile();
      downloadBlob(new Blob([exportProfilesPayload(prof.id)], { type: "application/json" }), `studyhub-profile-${prof.nickname}.json`);
    } else if (btn.id === "exportAllProfBtn") {
      downloadBlob(new Blob([exportProfilesPayload(null)], { type: "application/json" }), "studyhub-all-profiles.json");
    } else if (btn.id === "importProfBtn") {
      document.getElementById("importProfFileInput").click();
    }
  });

  document.getElementById("modalRoot").addEventListener("change", async (e) => {
    if (e.target.id === "importProfFileInput") {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        importProfilesPayload(await file.text());
        alert(t("profiles.importSuccess", {}, getActiveUiLanguage()));
        renderTopbarControls();
        openProfilesModal(true);
      } catch {
        alert(t("profiles.importError", {}, getActiveUiLanguage()));
      }
    }
  });
}

async function initStudentApp() {
  try {
    const [metaRes, typesRes, catRes] = await Promise.all([
      fetch("./library/app-meta.json", { cache: "no-cache" }).catch(() => null),
      fetch("./library/custom-types.json", { cache: "no-cache" }).catch(() => null),
      fetch("./library/catalog.json", { cache: "no-cache" }).catch(() => null)
    ]);
    if (metaRes && metaRes.ok) {
      const rawMeta = await metaRes.json();
      cacheAppIdentity(rawMeta);
      state.appMeta = rawMeta;
    }
    if (typesRes && typesRes.ok) {
      const td = await typesRes.json();
      state.customTypes = Array.isArray(td?.types) ? td.types : [];
    }
    if (catRes && catRes.ok) {
      state.catalog = await catRes.json();
    }
  } catch {
    // Offline fallback uses Service Worker cached JSON
  }

  const activeProf = getActiveProfile();
  if (activeProf.defaultLevelId) {
    state.selectedLevelIds.add(activeProf.defaultLevelId);
  }

  applyDynamicPrintPageRule(resolveExportPageSpec(getDevicePreferences()));
  renderTopbarControls();
  renderLibrarySidebar();
  renderSetupView();
  bindStudentEvents();
  initResponsiveLibraryLayout();
}

initStudentApp();
