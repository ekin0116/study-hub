/**
 * Study Hub v0.5.0 — Private Parent / Admin Console (Part 1 of 2)
 * Includes zero-padded filename/ID suggester and frontmatter auto-fill.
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
import { validateLessonMarkdown } from "../core/markdown-parser.js";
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
  return n < 10 ? `0${Math.floor(n)}` : String(Math.floor(n));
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

  return `${subCode}${bookCode}${levelCode}`.replace(/[^a-z0-9]/g, "") || "lesson";
}

function parseZhOrArabicNum(token) {
  if (!token) return null;
  if (/^\d+$/.test(token)) return Number(token);
  if (CHINESE_NUM_MAP[token]) return CHINESE_NUM_MAP[token];
  return null;
}

function buildLessonTopicPart(title) {
  let text = String(title || "").trim();
  if (!text) return "new-lesson";

  const tags = [];

  const unitMatch = text.match(/\b(?:unit|yunit|module|mod|quarter|q)\s*(\d+)\b/i);
  if (unitMatch) {
    const label = unitMatch[0].toLowerCase().startsWith("m")
      ? "m"
      : unitMatch[0].toLowerCase().startsWith("q")
      ? "q"
      : "u";
    tags.push(`${label}${pad2(Number(unitMatch[1]))}`);
  }

  const chMatch = text.match(/\b(?:chapter|ch|kabanata)\s*(\d+)\b/i);
  if (chMatch) {
    tags.push(`ch${pad2(Number(chMatch[1]))}`);
  }

  const lsArabic = text.match(/\b(?:lesson|l|aralin)\s*(\d+)\b/i);
  const lsZh = text.match(/第\s*([0-9一二三四五六七八九十]+)\s*[课課]/);
  if (lsArabic) {
    tags.push(`l${pad2(Number(lsArabic[1]))}`);
  } else if (lsZh) {
    const num = parseZhOrArabicNum(lsZh[1]);
    if (num !== null) tags.push(`l${pad2(num)}`);
  }

  // Prefer the specific topic after "Lesson X:" or "Aralin X:" if present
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
  return `${prefix}-${topicPart}`;
}

export function buildSuggestedRepoPath(draft) {
  const folder = slugify(draft.levelId) || "general";
  const filenameSlug = buildSuggestedLessonSlug(draft);
  return `library/lessons/${folder}/${filenameSlug}.md`;
}

const adminState = {
  activeTab: "github",
  catalog: { schemaVersion: 1, levels: [], lessons: [] },
  customTypes: [],
  appMeta: null,
  statusMsg: "",
  statusKind: "info",
  uploadDraft: {
    levelId: "grade-5",
    subject: "Science",
    book: "Science A Closer Look 5",
    term: "Quarter 2",
    title: "",
    language: "en",
    path: "library/lessons/grade-5/sciacl05-new-lesson.md",
    pathManuallyEdited: false,
    markdown: "",
    validation: null
  }
};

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

async function githubGetFile(repoPath) {
  const cfg = getAdminGithubConfig();
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    throw new Error("GitHub repository owner, name, and token are required.");
  }
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeRepoPath(repoPath)}?ref=${encodeURIComponent(cfg.branch)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json"
    }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub GET ${res.status}: ${errText}`);
  }
  const data = await res.json();
  return {
    sha: data.sha,
    content: data.content ? base64ToUtf8(data.content) : ""
  };
}

async function githubPutFile(repoPath, textContent, commitMessage) {
  const cfg = getAdminGithubConfig();
  if (!cfg.owner || !cfg.repo || !cfg.token) {
    throw new Error("GitHub repository owner, name, and token are required.");
  }
  const existing = await githubGetFile(repoPath);
  const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeRepoPath(repoPath)}`;
  const payload = {
    message: commitMessage,
    content: utf8ToBase64(textContent),
    branch: cfg.branch
  };
  if (existing?.sha) {
    payload.sha = existing.sha;
  }
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub PUT ${res.status}: ${errText}`);
  }
  return res.json();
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
        adminState.appMeta = cacheAppIdentity(JSON.parse(metaFile.content));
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
    if (metaRes?.ok) adminState.appMeta = cacheAppIdentity(await metaRes.json());
  } catch {
    // Ignore offline fallback error
  }
}

/**
 * Private Parent / Admin Console (Part 2 of 2)
 */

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
  if (meta.lessonTitle && meta.lessonTitle !== "Untitled Lesson") {
    d.title = meta.lessonTitle;
  }
  if (meta.language) {
    const langLow = String(meta.language).toLowerCase();
    const cleanLang = langLow === "ap" ? "fil" : langLow;
    if (["en", "fil", "en-fil", "zh", "zh-en"].includes(cleanLang)) {
      d.language = cleanLang;
    }
  }
  if (!d.pathManuallyEdited) {
    d.path = buildSuggestedRepoPath(d);
  }
}

function renderAdminTopbar() {
  const uiLang = getActiveUiLanguage();
  const prefs = getDevicePreferences();
  const identity = getAppIdentity(adminState.appMeta);

  applyDocumentLangAttribute(uiLang);
  applyThemePreference(prefs.theme);

  document.getElementById("adminAppTitle").textContent = formatAppTitleWithVersion(identity);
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
  return `
    <h2 class="card-title" style="margin-bottom:12px;">${escapeHtml(t("admin.githubSectionTitle", {}, uiLang))}</h2>
    <div class="three-col-grid">
      <div class="field">
        <label for="ghOwner">${escapeHtml(t("admin.repoOwner", {}, uiLang))}</label>
        <input type="text" id="ghOwner" value="${escapeHtml(cfg.owner)}" placeholder="e.g., family-owner">
      </div>
      <div class="field">
        <label for="ghRepo">${escapeHtml(t("admin.repoName", {}, uiLang))}</label>
        <input type="text" id="ghRepo" value="${escapeHtml(cfg.repo)}" placeholder="study-hub">
      </div>
      <div class="field">
        <label for="ghBranch">${escapeHtml(t("admin.repoBranch", {}, uiLang))}</label>
        <input type="text" id="ghBranch" value="${escapeHtml(cfg.branch || "main")}" placeholder="main">
      </div>
    </div>
    <div class="field">
      <label for="ghToken">${escapeHtml(t("admin.patLabel", {}, uiLang))}</label>
      <input type="password" id="ghToken" value="${escapeHtml(cfg.token)}" placeholder="${escapeHtml(t("admin.patPlaceholder", {}, uiLang))}">
    </div>
    <div class="action-bar">
      <button type="button" class="btn btn-primary" id="ghSaveBtn">${escapeHtml(t("admin.saveConnection", {}, uiLang))}</button>
      <button type="button" class="btn" id="ghTestBtn">${escapeHtml(t("admin.testConnection", {}, uiLang))}</button>
      <button type="button" class="btn btn-danger" id="ghClearTokenBtn">${escapeHtml(t("admin.clearToken", {}, uiLang))}</button>
    </div>
    <div id="ghFeedbackBox" class="notice ${noticeCls} ${adminState.statusMsg ? "" : "hidden"}" style="margin-top:12px;">${escapeHtml(adminState.statusMsg)}</div>
  `;
}

function renderUploadTab() {
  const uiLang = getActiveUiLanguage();
  const d = adminState.uploadDraft;
  const levels = adminState.catalog.levels || [];
  const val = d.validation;

  let valBox = "";
  if (val) {
    if (val.valid) {
      valBox = `<div class="notice notice-success">${escapeHtml(t("admin.validationPassed", { count: val.itemCount }, uiLang))}</div>`;
    } else {
      valBox = `
        <div class="notice notice-error">
          <strong>${escapeHtml(t("admin.validationFailed", { count: val.issues.length }, uiLang))}</strong>
          <ul style="margin:6px 0 0;padding-left:18px;">${val.issues.map((iss) => `<li>${escapeHtml(iss)}</li>`).join("")}</ul>
        </div>
      `;
    }
  }

  return `
    <h2 class="card-title" style="margin-bottom:12px;">${escapeHtml(t("admin.uploadSectionTitle", {}, uiLang))}</h2>
    <div class="three-col-grid">
      <div class="field">
        <label for="upLevel">${escapeHtml(t("admin.targetLevel", {}, uiLang))}</label>
        <select id="upLevel">
          ${levels.map((l) => `<option value="${escapeHtml(l.id)}" ${d.levelId === l.id ? "selected" : ""}>${escapeHtml(l.name)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="upSubject">${escapeHtml(t("admin.targetSubject", {}, uiLang))}</label>
        <input type="text" id="upSubject" value="${escapeHtml(d.subject)}">
      </div>
      <div class="field">
        <label for="upBook">${escapeHtml(t("admin.targetBook", {}, uiLang))}</label>
        <input type="text" id="upBook" value="${escapeHtml(d.book)}">
      </div>
      <div class="field">
        <label for="upTerm">${escapeHtml(t("admin.targetTerm", {}, uiLang))}</label>
        <input type="text" id="upTerm" value="${escapeHtml(d.term)}" placeholder="Quarter 1 / Term 1">
      </div>
      <div class="field">
        <label for="upTitle">${escapeHtml(t("admin.lessonTitle", {}, uiLang))}</label>
        <input type="text" id="upTitle" value="${escapeHtml(d.title)}" placeholder="Chapter 8, Lesson 1: Earth's Landforms">
      </div>
      <div class="field">
        <label for="upLang">${escapeHtml(t("admin.lessonLanguage", {}, uiLang))}</label>
        <select id="upLang">
          ${["en", "fil", "en-fil", "zh", "zh-en"]
            .map((code) => `<option value="${code}" ${d.language === code ? "selected" : ""}>${escapeHtml(t(`lessonLanguages.${code}`, {}, uiLang))}</option>`)
            .join("")}
        </select>
      </div>
    </div>

    <div class="field">
      <label for="upPath">${escapeHtml(t("admin.filePath", {}, uiLang))}</label>
      <div style="display:flex;gap:8px;align-items:center;">
        <input type="text" id="upPath" class="mono" value="${escapeHtml(d.path)}">
        <button type="button" class="btn btn-sm" id="upRegenPathBtn" style="white-space:nowrap;">↻ Auto</button>
      </div>
    </div>

    <div class="action-bar" style="margin-bottom:10px;">
      <input type="file" id="upFileInput" accept=".md,.markdown,text/markdown,text/plain" class="hidden">
      <button type="button" class="btn btn-sm" id="upChooseFileBtn">${escapeHtml(t("admin.chooseMdFile", {}, uiLang))}</button>
    </div>

    <div class="field">
      <label for="upMarkdown">${escapeHtml(t("admin.pasteOrEditMd", {}, uiLang))}</label>
      <textarea id="upMarkdown" class="mono" style="min-height:220px;">${escapeHtml(d.markdown)}</textarea>
    </div>

    ${valBox}

    <div class="action-bar">
      <button type="button" class="btn" id="upValidateBtn">${escapeHtml(t("admin.validateBtn", {}, uiLang))}</button>
      <button type="button" class="btn btn-primary" id="upCommitBtn" ${!val?.valid ? "disabled" : ""}>${escapeHtml(t("admin.uploadCommitBtn", {}, uiLang))}</button>
    </div>
  `;
}

function renderTaxonomyTab() {
  const uiLang = getActiveUiLanguage();
  const levels = adminState.catalog.levels || [];
  const lessons = adminState.catalog.lessons || [];

  return `
    <h2 class="card-title" style="margin-bottom:12px;">${escapeHtml(t("admin.navTaxonomy", {}, uiLang))}</h2>

    <div class="two-col-grid" style="align-items:end;margin-bottom:16px;">
      <div class="field" style="margin-bottom:0;">
        <label for="taxNewLevelName">${escapeHtml(t("library.levels", {}, uiLang))}</label>
        <input type="text" id="taxNewLevelName" placeholder="${escapeHtml(t("admin.addLevelPlaceholder", {}, uiLang))}">
      </div>
      <div>
        <button type="button" class="btn btn-primary" id="taxAddLevelBtn">${escapeHtml(t("admin.addLevelBtn", {}, uiLang))}</button>
      </div>
    </div>

    <h3 style="margin:12px 0 8px;">${escapeHtml(t("library.levels", {}, uiLang))}</h3>
    <div class="pill-list" style="margin-bottom:16px;">
      ${levels
        .map(
          (lv) => `
          <div class="chip-btn ${lv.archived ? "" : "is-active"}" style="gap:8px;">
            <span>${escapeHtml(lv.name)}</span>
            <button type="button" class="btn btn-sm" data-toggle-level-archive="${escapeHtml(lv.id)}">
              ${escapeHtml(t(lv.archived ? "common.unarchive" : "common.archive", {}, uiLang))}
            </button>
          </div>`
        )
        .join("")}
    </div>

    <h3 style="margin:12px 0 8px;">${escapeHtml(t("library.lessons", {}, uiLang))}</h3>
    <div class="report-table-wrap">
      <table class="report-table">
        <thead>
          <tr>
            <th>${escapeHtml(t("admin.lessonTitle", {}, uiLang))}</th>
            <th>${escapeHtml(t("library.levels", {}, uiLang))}</th>
            <th>${escapeHtml(t("library.subjects", {}, uiLang))}</th>
            <th>${escapeHtml(t("library.termTag", {}, uiLang))}</th>
            <th>${escapeHtml(t("common.archive", {}, uiLang))}</th>
          </tr>
        </thead>
        <tbody>
          ${lessons
            .map(
              (les) => `
              <tr>
                <td><strong>${escapeHtml(les.title)}</strong><br><small class="mono">${escapeHtml(les.path)}</small></td>
                <td>${escapeHtml(les.level)}</td>
                <td>${escapeHtml(les.subject)} · ${escapeHtml(les.book)}</td>
                <td><input type="text" data-lesson-term-id="${escapeHtml(les.id)}" value="${escapeHtml(les.term || "")}" style="min-width:110px;"></td>
                <td>
                  <button type="button" class="btn btn-sm" data-toggle-lesson-archive="${escapeHtml(les.id)}">
                    ${escapeHtml(t(les.archived ? "common.unarchive" : "common.archive", {}, uiLang))}
                  </button>
                </td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>

    <div class="action-bar" style="margin-top:14px;">
      <button type="button" class="btn btn-primary" id="taxSaveCatalogBtn">${escapeHtml(t("common.save", {}, uiLang))} (catalog.json → GitHub)</button>
    </div>
  `;
}

function renderCustomTypesTab() {
  const uiLang = getActiveUiLanguage();
  const types = adminState.customTypes || [];

  return `
    <h2 class="card-title" style="margin-bottom:12px;">${escapeHtml(t("admin.customTypesTitle", {}, uiLang))}</h2>

    <div class="three-col-grid">
      <div class="field">
        <label for="ctSlug">${escapeHtml(t("admin.customTypeKey", {}, uiLang))}</label>
        <input type="text" id="ctSlug" placeholder="e.g., error-spotting">
      </div>
      <div class="field">
        <label for="ctEn">${escapeHtml(t("admin.customTypeEn", {}, uiLang))}</label>
        <input type="text" id="ctEn" placeholder="e.g., Error Spotting">
      </div>
      <div class="field">
        <label for="ctZhHans">${escapeHtml(t("admin.customTypeZhHans", {}, uiLang))}</label>
        <input type="text" id="ctZhHans" placeholder="例如：病句改错">
      </div>
      <div class="field">
        <label for="ctZhHant">${escapeHtml(t("admin.customTypeZhHant", {}, uiLang))}</label>
        <input type="text" id="ctZhHant" placeholder="例如：病句改錯">
      </div>
      <div class="field">
        <label for="ctPattern">${escapeHtml(t("admin.customTypePattern", {}, uiLang))}</label>
        <select id="ctPattern">
          ${VALID_ANSWER_PATTERNS.map((p) => `<option value="${p}">${escapeHtml(t(`admin.patterns.${p}`, {}, uiLang))}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="ctLayout">${escapeHtml(t("admin.customTypePrintLayout", {}, uiLang))}</label>
        <select id="ctLayout">
          ${VALID_PRINT_LAYOUTS.map((ly) => `<option value="${ly}">${escapeHtml(t(`admin.printLayouts.${ly}`, {}, uiLang))}</option>`).join("")}
        </select>
      </div>
    </div>

    <div class="action-bar" style="margin-bottom:16px;">
      <button type="button" class="btn btn-primary" id="ctAddBtn">${escapeHtml(t("common.add", {}, uiLang))}</button>
      <button type="button" class="btn" id="ctSaveGithubBtn">${escapeHtml(t("common.save", {}, uiLang))} (custom-types.json → GitHub)</button>
    </div>

    <div class="report-table-wrap">
      <table class="report-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>${escapeHtml(t("admin.customTypeEn", {}, uiLang))}</th>
            <th>${escapeHtml(t("admin.customTypePattern", {}, uiLang))}</th>
            <th>${escapeHtml(t("admin.customTypePrintLayout", {}, uiLang))}</th>
            <th>${escapeHtml(t("common.archive", {}, uiLang))}</th>
          </tr>
        </thead>
        <tbody>
          ${types
            .map(
              (ct) => `
              <tr>
                <td class="mono">${escapeHtml(ct.id)}</td>
                <td>${escapeHtml(ct.labels?.en || ct.id)}</td>
                <td>${escapeHtml(t(`admin.patterns.${ct.pattern}`, {}, uiLang))}</td>
                <td>${escapeHtml(t(`admin.printLayouts.${ct.printLayout}`, {}, uiLang))}</td>
                <td>
                  <button type="button" class="btn btn-sm" data-toggle-ct-archive="${escapeHtml(ct.id)}">
                    ${escapeHtml(t(ct.archived ? "common.unarchive" : "common.archive", {}, uiLang))}
                  </button>
                </td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderIdentityTab() {
  const uiLang = getActiveUiLanguage();
  const idObj = getAppIdentity(adminState.appMeta);

  return `
    <h2 class="card-title" style="margin-bottom:12px;">${escapeHtml(t("admin.identitySectionTitle", {}, uiLang))}</h2>
    <div class="two-col-grid">
      <div class="field">
        <label for="idAuthor">${escapeHtml(t("admin.authorField", {}, uiLang))}</label>
        <input type="text" id="idAuthor" value="${escapeHtml(idObj.authorName)}">
      </div>
      <div class="field">
        <label for="idVersion">${escapeHtml(t("admin.versionField", {}, uiLang))}</label>
        <input type="text" id="idVersion" value="${escapeHtml(idObj.version)}">
      </div>
    </div>
    <p style="font-size:0.88rem;color:var(--text-muted);">${escapeHtml(formatIdentityFooter(uiLang, idObj))}</p>
    <button type="button" class="btn btn-primary" id="idSaveBtn">${escapeHtml(t("admin.saveIdentityToRepo", {}, uiLang))}</button>
  `;
}

function renderAdminActiveTab() {
  const stage = document.getElementById("adminTabStage");
  if (adminState.activeTab === "github") stage.innerHTML = renderGithubTab();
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
  card.innerHTML = `
    <div class="modal-header">
      <h3 class="modal-title">${escapeHtml(t("about.title", {}, uiLang))}</h3>
      <button type="button" class="btn btn-sm btn-ghost" id="closeAdminModalBtn">✕</button>
    </div>
    <p><strong>${escapeHtml(formatAppTitleWithVersion(identity))}</strong></p>
    <p>${escapeHtml(formatIdentityFooter(uiLang, identity))}</p>
    <p>${escapeHtml(t("about.description", {}, uiLang))}</p>
  `;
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
      const target = (adminState.catalog.lessons || []).find((l) => l.id === e.target.dataset.lessonTermId);
      if (target) target.term = e.target.value;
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
      d.validation = validateLessonMarkdown(d.markdown, adminState.customTypes);
      if (d.validation.parsed?.meta) {
        applyFrontmatterToDraft(d.validation.parsed.meta);
      }
      if (!d.title) {
        d.title = file.name.replace(/\.md$/i, "");
        d.path = buildSuggestedRepoPath(d);
      }
      renderAdminActiveTab();
    }
  });

  stage.addEventListener("click", async (e) => {
    const uiLang = getActiveUiLanguage();
    const btn = e.target.closest("button");
    if (!btn) return;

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
        setAdminStatus(`${t("admin.connectionFail", {}, uiLang)} (${err.message})`, "error");
      }
      renderAdminActiveTab();
    } else if (btn.id === "upRegenPathBtn") {
      adminState.uploadDraft.pathManuallyEdited = false;
      adminState.uploadDraft.path = buildSuggestedRepoPath(adminState.uploadDraft);
      renderAdminActiveTab();
    } else if (btn.id === "upChooseFileBtn") {
      document.getElementById("upFileInput").click();
    } else if (btn.id === "upValidateBtn") {
      const d = adminState.uploadDraft;
      d.validation = validateLessonMarkdown(d.markdown, adminState.customTypes);
      if (d.validation.parsed?.meta) {
        applyFrontmatterToDraft(d.validation.parsed.meta);
      }
      renderAdminActiveTab();
    } else if (btn.id === "upCommitBtn") {
      try {
        const d = adminState.uploadDraft;
        const val = validateLessonMarkdown(d.markdown, adminState.customTypes);
        if (!val.valid) {
          d.validation = val;
          renderAdminActiveTab();
          return;
        }
        const levelObj = (adminState.catalog.levels || []).find((l) => l.id === d.levelId);
        const hasExplicitId = /^id:\s*\S+/m.test(d.markdown);
        const lessonId = hasExplicitId ? val.parsed.meta.lessonId : buildSuggestedLessonSlug(d);
        const cleanTitle = d.title.trim() || val.parsed.meta.lessonTitle;

        await githubPutFile(d.path.trim(), d.markdown, `Upload lesson: ${cleanTitle}`);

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

        await githubPutFile("library/catalog.json", JSON.stringify(adminState.catalog, null, 2), `Update catalog for ${cleanTitle}`);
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
      const lv = (adminState.catalog.levels || []).find((l) => l.id === btn.dataset.toggleLevelArchive);
      if (lv) lv.archived = !lv.archived;
      renderAdminActiveTab();
    } else if (btn.dataset.toggleLessonArchive) {
      const les = (adminState.catalog.lessons || []).find((l) => l.id === btn.dataset.toggleLessonArchive);
      if (les) les.archived = !les.archived;
      renderAdminActiveTab();
    } else if (btn.id === "taxSaveCatalogBtn") {
      try {
        await githubPutFile("library/catalog.json", JSON.stringify(adminState.catalog, null, 2), "Update library catalog taxonomy");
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
    } else if (btn.dataset.toggleCtArchive) {
      const target = adminState.customTypes.find((c) => c.id === btn.dataset.toggleCtArchive);
      if (target) target.archived = !target.archived;
      renderAdminActiveTab();
    } else if (btn.id === "ctSaveGithubBtn") {
      try {
        await githubPutFile("library/custom-types.json", JSON.stringify({ types: adminState.customTypes }, null, 2), "Update custom test types");
        setAdminStatus("custom-types.json saved to GitHub.", "success");
        alert("custom-types.json saved to GitHub.");
      } catch (err) {
        alert(err.message);
      }
    } else if (btn.id === "idSaveBtn") {
      try {
        const meta = {
          appName: "Study Hub",
          authorName: sanitizeIdentityValue(document.getElementById("idAuthor").value) || "Jayson Chua",
          version: sanitizeIdentityValue(document.getElementById("idVersion").value) || "0.5.0"
        };
        adminState.appMeta = cacheAppIdentity(meta);
        await githubPutFile("library/app-meta.json", JSON.stringify(meta, null, 2), "Update app identity metadata");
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
