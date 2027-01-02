/**
 * Core Print & Export Engine (Part 1 of 2)
 * - Paper Sizes: Folio / Long Bond (8.5 x 13 in default), A4, Letter, Custom (Portrait & Landscape)
 * - Margin Presets: Moderate (default), Normal, Narrow
 * - Crisp dark text on white paper even in Dark or Warm Paper UI mode
 * - Document HTML Builders: Study Guide (Single / Combined Packet with Page 1 Contents),
 *   Textbook Q&A Key, Blank Quiz Sheet, Matching Shuffled Answer Key, Graded Score Report
 */

import { getAppIdentity, formatIdentityFooter } from "../ui/app-identity.js";
import { t, getActiveUiLanguage } from "../ui/i18n/index.js";
import { getTestTypeDisplayName } from "./test-types.js";
import { getDevicePreferences } from "./storage.js";

export const PAPER_DIMENSIONS_MM = Object.freeze({
  folio: { widthMm: 215.9, heightMm: 330.2, cssW: "8.5in", cssH: "13in" },
  a4: { widthMm: 210, heightMm: 297, cssW: "210mm", cssH: "297mm" },
  letter: { widthMm: 215.9, heightMm: 279.4, cssW: "8.5in", cssH: "11in" }
});

export const MARGIN_PRESETS_IN = Object.freeze({
  moderate: { top: "1in", bottom: "1in", left: "0.75in", right: "0.75in" },
  normal: { top: "1in", bottom: "1in", left: "1in", right: "1in" },
  narrow: { top: "0.5in", bottom: "0.5in", left: "0.5in", right: "0.5in" }
});

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ZH_BINARY_SUBJECTS = new Set([
  "chinese",
  "chinese-speaking",
  "chinese-values",
  "chinese-math"
]);

export function formatBinaryChoiceLabel(value, item = {}, lesson = null) {
  const raw = String(value ?? "").trim();
  const low = raw.toLowerCase();
  const isTrue = low === "true" || low === "t";
  const isFalse = low === "false" || low === "f";
  if (!isTrue && !isFalse) return raw;

  const typeId = String(item?.typeId || "").trim().toLowerCase();
  if (typeId === "tama-o-mali" || typeId === "binagong-tama-o-mali") {
    return isTrue ? "Tama" : "Mali";
  }

  const meta = lesson || item?.lessonMeta || {};
  const lang = String(meta.language || "").trim();
  const subId = String(meta.subjectId || "").trim().toLowerCase();
  const isZhLesson =
    lang === "zh" ||
    lang === "zh-en" ||
    lang === "zh-Hans" ||
    lang === "zh-Hant" ||
    ZH_BINARY_SUBJECTS.has(subId);
  if (isZhLesson) {
    return isTrue ? "是" : "非";
  }

  return isTrue ? "True" : "False";
}

export function localizeBinaryDisplayText(text, item = {}, lesson = null) {
  const raw = String(text ?? "");
  const isBinaryItem =
    item?.pattern === "binary-choice" ||
    item?.pattern === "binary-correction" ||
    item?.typeId === "true-false" ||
    item?.typeId === "modified-true-false" ||
    item?.typeId === "tama-o-mali" ||
    item?.typeId === "binagong-tama-o-mali";
  if (!isBinaryItem) return raw;
  return raw.replace(/\b(True|False)\b/gi, (m) => formatBinaryChoiceLabel(m, item, lesson));
}

export function resolveExportPageSpec(overrides = {}) {
  const prefs = getDevicePreferences();
  const paperSize = overrides.paperSize || prefs.paperSize || "folio";
  const orientation = overrides.orientation || prefs.orientation || "portrait";
  const marginPreset = overrides.marginPreset || prefs.marginPreset || "moderate";
  const includeFooter =
    overrides.includeExportFooter !== undefined
      ? Boolean(overrides.includeExportFooter)
      : Boolean(prefs.includeExportFooter);

  let widthMm = Number(overrides.customWidthMm || prefs.customWidthMm || 215.9);
  let heightMm = Number(overrides.customHeightMm || prefs.customHeightMm || 330.2);
  let cssW = `${widthMm}mm`;
  let cssH = `${heightMm}mm`;

  if (paperSize !== "custom" && PAPER_DIMENSIONS_MM[paperSize]) {
    const base = PAPER_DIMENSIONS_MM[paperSize];
    widthMm = base.widthMm;
    heightMm = base.heightMm;
    cssW = base.cssW;
    cssH = base.cssH;
  }

  if (orientation === "landscape") {
    const tmpMm = widthMm;
    widthMm = heightMm;
    heightMm = tmpMm;
    const tmpCss = cssW;
    cssW = cssH;
    cssH = tmpCss;
  }

  const margins = MARGIN_PRESETS_IN[marginPreset] || MARGIN_PRESETS_IN.moderate;

  return {
    paperSize,
    orientation,
    marginPreset,
    widthMm,
    heightMm,
    cssW,
    cssH,
    margins,
    includeFooter
  };
}

export function applyDynamicPrintPageRule(spec = resolveExportPageSpec()) {
  if (typeof document === "undefined") return;
  let styleEl = document.getElementById("studyhub-dynamic-page-rule");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "studyhub-dynamic-page-rule";
    document.head.appendChild(styleEl);
  }
  const { cssW, cssH, margins } = spec;
  styleEl.textContent = `
    @page {
      size: ${cssW} ${cssH};
      margin: ${margins.top} ${margins.right} ${margins.bottom} ${margins.left};
    }
  `;
}

function buildExportFooterHtml(options = {}) {
  const spec = resolveExportPageSpec(options);
  if (!spec.includeFooter) return "";
  const uiLang = options.uiLang || getActiveUiLanguage();
  const identity = getAppIdentity(options.appMeta || null);
  const text = formatIdentityFooter(uiLang, identity);
  return `
    <footer class="export-doc-footer">
      <span>${escapeHtml(text)}</span>
      <span>${escapeHtml(new Date().toLocaleDateString())}</span>
    </footer>
  `;
}

function buildTianZiGeHtml(charCount = 6, prefilledChars = "") {
  const chars = Array.from(String(prefilledChars || "").replace(/\s+/g, ""));
  const count = Math.max(charCount, chars.length, 4);
  let cells = "";
  for (let i = 0; i < count; i += 1) {
    const ch = chars[i] ? escapeHtml(chars[i]) : "";
    cells += `<span class="tian-zi-ge-cell">${ch}</span>`;
  }
  return `<div class="tian-zi-ge-row">${cells}</div>`;
}

function renderHtmlTable(tableObj) {
  if (!tableObj) return "";
  const hasHeaders =
    Array.isArray(tableObj.headers) &&
    tableObj.headers.some((h) => String(h || "").trim() !== "");
  const headHtml = hasHeaders
    ? `<thead><tr>${tableObj.headers.map((h) => `<th>${formatInlineExportHtml(h)}</th>`).join("")}</tr></thead>`
    : "";
  const trs = (tableObj.rows || [])
    .map((row) => `<tr>${row.map((c) => `<td>${formatInlineExportHtml(c)}</td>`).join("")}</tr>`)
    .join("");
  return `
    <table class="export-table">
      ${headHtml}
      <tbody>${trs}</tbody>
    </table>
  `;
}

function stripPairBracketHint(text) {
  return String(text ?? "")
    .replace(/[（(][^）)]+[）)]\s*$/, "")
    .trim();
}

function isSentenceOrderingItem(item) {
  return /组句|組句|连词成句|連詞成句/.test(String(item?.prompt || ""));
}

function shouldShowExportPinyin(item, options = {}, isKey = false) {
  if (!item?.pinyin) return false;
  const mode = options.exportPinyinMode || options.pinyinMode || "off";
  if (mode === "off") return false;
  if (mode === "key-only") return Boolean(isKey);
  if (!isKey && isSentenceOrderingItem(item)) return false;
  return true;
}

function resolveDocHeading(defaultTitle, options = {}) {
  const custom = String(options.customDocTitle || "").trim();
  return custom || defaultTitle;
}

const ZH_SECTION_NUMS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四", "十五"];

function renumberSectionTitle(title, index) {
  const clean = String(title || "").replace(/^[一二三四五六七八九十百]+、\s*/, "").trim();
  const numLabel = ZH_SECTION_NUMS[index] || String(index + 1);
  return `${numLabel}、${clean}`;
}

function splitItemSectionPrefix(item, options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const raw = String(item?.prompt || "").trim();
  const isWordBuild = /组词|組詞|组\s*\d+\s*(?:到|-|~|至)\s*\d+\s*个词/.test(raw);
  const isRadical = /偏旁|部首/.test(raw);
  const wordCount = Math.max(1, Number(options.wordBuildCount) || 2);

  const numPrefixMatch = raw.match(/^([一二三四五六七八九十]+、)\s*/);
  const zhNumPrefix = numPrefixMatch ? numPrefixMatch[1] : "";

  if (isWordBuild) {
    const quotedChar = raw.match(/[“"「『]([^”"」』]+)[”"」』]/);
    const shortBody = quotedChar
      ? quotedChar[1].trim()
      : raw
          .replace(/^[一二三四五六七八九十]+、\s*[^:：\n]+[:：]\s*/, "")
          .replace(/[（(][^）)]*[）)]/g, "")
          .trim();
    return {
      kind: "word-build",
      hasSectionTitle: true,
      sectionTitle: `${zhNumPrefix}${t("runner.wordBuildHeading", { count: wordCount }, uiLang)}`,
      sharedBank: "",
      body: shortBody
    };
  }

  if (isRadical) {
    const titleMatch = raw.match(/^([一二三四五六七八九十]+、\s*[^（(:：\n]+)\s*[:：]?\s*[（(]([^）)]+)[）)]\s*(?:\d+[.、．]\s*)?([\s\S]*)$/);
    if (titleMatch) {
      const cleanBody = titleMatch[3].trim().replace(/[:：_＿\s]+$/, "");
      return {
        kind: "radical",
        hasSectionTitle: true,
        sectionTitle: titleMatch[1].trim(),
        sharedBank: `（${titleMatch[2].trim()}）`,
        body: cleanBody
      };
    }
  }

  const clozeMatch = raw.match(/^([一二三四五六七八九十]+、\s*[^（(:：\n]+)\s*([（(]\s*(?:填?选(?:量)?词|選(?:量)?詞)\s*[:：]\s*[^）)]+[）)])\s*[:：]?\s*([\s\S]*)$/);
  if (clozeMatch) {
    return {
      kind: "cloze",
      hasSectionTitle: true,
      sectionTitle: clozeMatch[1].trim(),
      sharedBank: clozeMatch[2].trim(),
      body: clozeMatch[3].trim()
    };
  }

  const genericMatch = raw.match(/^([一二三四五六七八九十]+、\s*[^:：\n]+)\s*[:：]\s*([\s\S]*)$/);
  if (genericMatch) {
    const cleanTitle = genericMatch[1]
      .replace(/[（(][^）)]*[）)]/g, "")
      .trim();
    return {
      kind: "generic",
      hasSectionTitle: true,
      sectionTitle: cleanTitle,
      sharedBank: "",
      body: genericMatch[2].trim()
    };
  }

  return {
    kind: "plain",
    hasSectionTitle: false,
    sectionTitle: "",
    sharedBank: "",
    body: raw
  };
}

function buildDynamicBlankUnderscores(answerList = [], minUnits = 8) {
  const list = Array.isArray(answerList) ? answerList : [answerList];
  let maxUnits = minUnits;
  for (const raw of list) {
    const firstVariant = String(raw || "").split("/")[0].trim();
    if (!firstVariant) continue;
    maxUnits = Math.max(maxUnits, measureVisualUnits(firstVariant) + 4);
  }
  return "_".repeat(Math.min(24, maxUnits));
}

function computeBalancedGridDims(itemCount, maxCols = 4) {
  const n = Math.max(0, Number(itemCount) || 0);
  if (n <= 0) return { rows: 0, cols: 0 };
  const rows = Math.ceil(n / maxCols);
  const cols = Math.ceil(n / rows);
  return { rows, cols };
}

function formatNumberedClozePassage(bodyText, answerText = "", fallbackSlotCount = 0, sharedAnswers = null) {
  const cleanBody = String(bodyText || "").replace(/^\s*\d+[.、．]\s*/, "");
  const slotAnswers =
    Array.isArray(sharedAnswers) && sharedAnswers.length
      ? sharedAnswers
      : String(answerText || "")
          .split(/[;；]+/)
          .map((s) => s.trim())
          .filter(Boolean);
  const unifiedLine = buildDynamicBlankUnderscores(slotAnswers, 8);
  const blankMatches = cleanBody.match(/_{2,}|＿{2,}/g) || [];
  const totalSlots = blankMatches.length > 0 ? blankMatches.length : Math.max(0, Number(fallbackSlotCount) || 0);
  const isSingleBlank = totalSlots <= 1;
  let slotNum = 0;
  const replaced = cleanBody.replace(/_{2,}|＿{2,}/g, () => {
    slotNum += 1;
    return isSingleBlank ? `\u00A0${unifiedLine}\u00A0` : ` ${slotNum}.\u00A0${unifiedLine} `;
  });
  return {
    passage: replaced.replace(/[ ]{2,}/g, " ").trim(),
    totalSlots
  };
}

function parseQuantifierSegments(bodyText) {
  const segs = String(bodyText || "")
    .split(/[;；]+/)
    .map((s) => s.replace(/^\s*\d+[.、．]\s*/, "").trim())
    .filter(Boolean);
  if (segs.length >= 2 && segs.every((s) => /_{2,}|＿{2,}/.test(s))) {
    return segs;
  }
  return [];
}

function groupExportBlankItems(items, options = {}) {
  const groups = [];
  const byKey = new Map();
  for (const item of items) {
    const sec = splitItemSectionPrefix(item, options);
    const cleanTitle = sec.sectionTitle
      .replace(/^[一二三四五六七八九十百]+、\s*/, "")
      .replace(/下面/g, "")
      .replace(/[，,、。．.；;：:！!？?\s]+/g, "")
      .trim();
    const mergeKey = sec.hasSectionTitle ? `${sec.kind}::${cleanTitle}` : "";
    if (mergeKey && byKey.has(mergeKey)) {
      byKey.get(mergeKey).entries.push({ item, sec });
    } else {
      const grp = {
        kind: sec.kind,
        hasSectionTitle: sec.hasSectionTitle,
        sectionTitle: sec.sectionTitle,
        sharedBank: sec.sharedBank,
        entries: [{ item, sec }]
      };
      groups.push(grp);
      if (mergeKey) byKey.set(mergeKey, grp);
    }
  }
  return groups;
}

function buildWordBuildLinesHtml(count = 2) {
  const n = Math.max(1, Number(count) || 2);
  return Array.from({ length: n })
    .map(() => '<span class="export-answer-line" style="display:inline-block;min-width:74px;margin-left:10px;"></span>')
    .join("");
}

function countItemSubUnits(item, options = {}) {
  const raw = String(item?.prompt || "").trim();
  if (/组词|組詞|组\s*\d+\s*(?:到|-|~|至)\s*\d+\s*个词/.test(raw)) {
    return Math.max(1, Number(options.wordBuildCount) || 2);
  }
  if (item?.pattern === "pair-matching" && Array.isArray(item.pairs) && item.pairs.length > 0) {
    return item.pairs.length;
  }
  if (/偏旁|部首/.test(raw)) {
    const firstVar = String(item?.answer || "").split("/")[0] || "";
    const chars = Array.from(new Set(Array.from(firstVar.replace(/[/／、，,;；.\s]+/g, ""))));
    if (chars.length > 0) return chars.length;
  }
  const slots = String(item?.answer || "")
    .split(/[;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (slots.length >= 2) return slots.length;
  return 1;
}

function formatPromptForPrint(item) {
  return escapeHtml(item.prompt)
    .replace(/==([^=]+)==/g, "<u><strong>$1</strong></u>")
    .replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, "<u><strong>$1</strong></u>");
}

function parseInlineRuns(text) {
  const src = String(text ?? "");
  const runs = [];
  const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let lastIdx = 0;
  let match;
  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIdx) {
      runs.push({ text: src.slice(lastIdx, match.index), bold: false });
    }
    runs.push({ text: match[1] ?? match[2] ?? "", bold: true });
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < src.length) {
    runs.push({ text: src.slice(lastIdx), bold: false });
  }
  return runs.length ? runs : [{ text: "", bold: false }];
}

function formatInlineExportHtml(text) {
  return parseInlineRuns(text)
    .map((r) => (r.bold ? `<strong>${escapeHtml(r.text)}</strong>` : escapeHtml(r.text)))
    .join("");
}

function parseStudyProseLines(prose) {
  const items = [];
  for (const raw of String(prose ?? "").split("\n")) {
    const expanded = raw.replace(/\u00a0/g, " ").replace(/\t/g, "  ");
    const indent = (expanded.match(/^( *)/) || ["", ""])[1].length;
    const line = expanded.trim();
    if (!line) continue;

    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      items.push({ kind: "subheading", text: h3[1].trim(), indentPx: 0 });
      continue;
    }
    const ul = line.match(/^[-*•◦▪]\s+(.+)$/);
    if (ul) {
      const level = indent >= 1 ? Math.max(1, Math.ceil(indent / 2)) : 0;
      const marker = level === 0 ? "•" : level === 1 ? "◦" : "▪";
      items.push({ kind: "bullet", text: `${marker} ${ul[1].trim()}`, indentPx: level * 18 });
      continue;
    }
    const ol = line.match(/^(\d+[.)])\s+(.+)$/);
    if (ol) {
      const level = indent >= 1 ? Math.max(1, Math.ceil(indent / 2)) : 0;
      items.push({ kind: "numbered", text: `${ol[1]} ${ol[2].trim()}`, indentPx: level * 18 });
      continue;
    }
    items.push({ kind: "text", text: line, indentPx: 0 });
  }
  return items;
}

function formatStudyNotesExportHtml(prose) {
  return parseStudyProseLines(prose)
    .map((entry) => {
      if (entry.kind === "subheading") {
        return `<div style="font-weight:700;margin:10px 0 4px;">${formatInlineExportHtml(entry.text)}</div>`;
      }
      const leftPad = entry.kind === "text" ? 0 : 14 + entry.indentPx;
      return `<p style="margin:3px 0 3px ${leftPad}px;">${formatInlineExportHtml(entry.text)}</p>`;
    })
    .join("");
}

function filterReadingTranslationText(rawText, includeEn = false) {
  const out = [];
  for (const raw of String(rawText || "").split("\n")) {
    const trMatch = raw.trim().match(/^>\s*EN:\s*(.+)$/i);
    if (trMatch) {
      if (includeEn) {
        out.push("EN: " + trMatch[1].trim());
      }
      continue;
    }
    out.push(raw);
  }
  return out.join("\n").trim();
}

function parseInlineExportTable(lines) {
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

function splitReadingIntoSegments(text) {
  const segs = [];
  let textBuf = [];
  let tableBuf = [];

  const flushText = () => {
    const joined = textBuf.join("\n").trim();
    if (joined) segs.push({ kind: "text", text: joined });
    textBuf = [];
  };
  const flushTable = () => {
    if (!tableBuf.length) return;
    const tbl = parseInlineExportTable(tableBuf);
    if (tbl) segs.push({ kind: "table", table: tbl });
    else textBuf.push(...tableBuf);
    tableBuf = [];
  };

  for (const raw of String(text || "").split("\n")) {
    if (raw.trim().startsWith("|")) {
      flushText();
      tableBuf.push(raw.trim());
    } else {
      flushTable();
      textBuf.push(raw);
    }
  }
  flushTable();
  flushText();
  return segs;
}

function buildLessonStudySectionHtml(lesson, options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const showPinyin = options.pinyinMode !== "off";
  const meta = lesson.meta || {};
  const guides = lesson.studyGuides || {};

  let html = `
    <div class="export-doc-header">
      <div>
        <h2 class="export-doc-title">${escapeHtml(meta.lessonTitle || "Study Guide")}</h2>
        <p class="export-doc-subtitle">${escapeHtml(
          [meta.level, meta.subject, meta.book, meta.term].filter(Boolean).join(" · ")
        )}</p>
      </div>
      <span class="badge">${escapeHtml(t(`lessonLanguages.${meta.language || "en"}`, {}, uiLang))}</span>
    </div>
  `;

  if (options.includeFullReading && lesson.fullReadingText) {
    const readingLabel = lesson.readingTabLabel || meta.readingTabLabel || "Full Text";
    const filteredReading = filterReadingTranslationText(
      lesson.fullReadingText,
      Boolean(options.includeEnTranslation)
    );
    html += `<div class="export-section-title">${escapeHtml(readingLabel)}</div>`;
    for (const seg of splitReadingIntoSegments(filteredReading)) {
      if (seg.kind === "table") html += renderHtmlTable(seg.table);
      else html += formatStudyNotesExportHtml(seg.text);
    }
  }

  if (guides.summary) {
    html += `<div class="export-section-title">${escapeHtml(t("runner.storySummary", {}, uiLang))}</div>`;
    html += `<p>${formatInlineExportHtml(guides.summary).replace(/\n/g, "<br>")}</p>`;
  }

  for (const note of guides.notes || []) {
    html += `<div class="export-section-title">${escapeHtml(note.title)}</div>`;
    if (note.prose) html += formatStudyNotesExportHtml(note.prose);
    if (note.table) html += renderHtmlTable(note.table);
  }

  for (const tbl of guides.affixTables || []) {
    html += `<div class="export-section-title">${escapeHtml(tbl.title || t("runner.affixTable", {}, uiLang))}</div>`;
    html += renderHtmlTable(tbl);
  }

  for (const tbl of guides.timelines || []) {
    html += `<div class="export-section-title">${escapeHtml(tbl.title || t("runner.timelineTable", {}, uiLang))}</div>`;
    html += renderHtmlTable(tbl);
  }

  for (const tbl of guides.comparisonTables || []) {
    html += `<div class="export-section-title">${escapeHtml(tbl.title || t("runner.comparisonTable", {}, uiLang))}</div>`;
    html += renderHtmlTable(tbl);
  }

  for (const tbl of guides.mapClueTables || []) {
    html += `<div class="export-section-title">${escapeHtml(tbl.title || t("runner.mapClueTable", {}, uiLang))}</div>`;
    html += renderHtmlTable(tbl);
  }

  if (Array.isArray(lesson.items) && lesson.items.length > 0) {
    html += `<div class="export-section-title">${escapeHtml(t("exports.textbookQaKey", {}, uiLang))}</div>`;
    html += lesson.items
      .map((item, idx) => {
        const answerText =
          item.pattern === "pair-matching"
            ? (item.pairs || []).map((p) => `${p.left} → ${p.right}`).join("; ")
            : item.pattern === "binary-correction" && item.replacement
            ? `${item.answer} (${item.replacement})`
            : item.answer || item.sampleAnswer || "";
        return `
          <div class="export-item">
            <p class="export-item-prompt">${idx + 1}. ${formatPromptForPrint(item)}</p>
            ${showPinyin && item.pinyin ? `<div class="pinyin-text">${escapeHtml(item.pinyin)}</div>` : ""}
            <div><strong>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}:</strong> ${escapeHtml(answerText)}</div>
            ${item.note ? `<div style="font-size:9pt;color:#4b5563;">${escapeHtml(item.note)}</div>` : ""}
          </div>
        `;
      })
      .join("");
  }

  return html;
}

export function buildStudyGuideHtml(lessons, options = {}) {
  const list = Array.isArray(lessons) ? lessons : [lessons];
  const isPacket = list.length > 1 || options.docType === "study-guide-packet";
  const uiLang = options.uiLang || getActiveUiLanguage();

  let inner = "";
  if (isPacket) {
    const tocItems = list
      .map((les, idx) => {
        const meta = les.meta || {};
        return `
          <li class="export-toc-item">
            <span><strong>${idx + 1}. ${escapeHtml(meta.lessonTitle || "Lesson")}</strong></span>
          </li>
        `;
      })
      .join("");

    inner += `
      <div class="export-doc-header" style="justify-content:center;text-align:center;">
        <div style="width:100%;text-align:center;">
          <h1 class="export-doc-title" style="text-align:center;">${escapeHtml(resolveDocHeading(t("exports.studyGuidePacket", {}, uiLang), options))}</h1>
          <p class="export-doc-subtitle" style="text-align:center;">${escapeHtml(t("exports.contentsPageTitle", {}, uiLang))}</p>
        </div>
      </div>
      <ul class="export-toc-list">${tocItems}</ul>
      <div class="page-break-after"></div>
    `;
  }

  inner += list
    .map((les, idx) => {
      const section = buildLessonStudySectionHtml(les, options);
      return idx < list.length - 1 ? `${section}<div class="page-break-after"></div>` : section;
    })
    .join("");

  return `${inner}${buildExportFooterHtml(options)}`;
}

export function buildTextbookQaKeyHtml(lessons, options = {}) {
  const list = Array.isArray(lessons) ? lessons : [lessons];
  const uiLang = options.uiLang || getActiveUiLanguage();

  let rowsHtml = "";
  let globalNum = 1;
  for (const les of list) {
    const lessonName = les.meta?.lessonTitle || "Lesson";
    for (const item of les.items || []) {
      const ans =
        item.pattern === "pair-matching"
          ? (item.pairs || []).map((p) => `${p.left} → ${p.right}`).join("; ")
          : item.pattern === "binary-correction" && item.replacement
          ? `${item.answer} (${item.replacement})`
          : item.answer || item.sampleAnswer || "";
      rowsHtml += `
        <tr>
          <td>${globalNum}</td>
          <td>${escapeHtml(lessonName)}</td>
          <td>${formatPromptForPrint(item)}</td>
          <td><strong>${escapeHtml(ans)}</strong>${item.note ? `<br><small>${escapeHtml(item.note)}</small>` : ""}</td>
        </tr>
      `;
      globalNum += 1;
    }
  }

  return `
    <div class="export-doc-header">
      <div>
        <h1 class="export-doc-title">${escapeHtml(t("exports.textbookQaKey", {}, uiLang))}</h1>
        <p class="export-doc-subtitle">${escapeHtml(list.map((l) => l.meta?.lessonTitle).filter(Boolean).join(" · "))}</p>
      </div>
    </div>
    <table class="export-table">
      <thead>
        <tr>
          <th style="width:36px;">#</th>
          <th>${escapeHtml(t("library.lessons", {}, uiLang))}</th>
          <th>${escapeHtml(t("report.colQuestion", {}, uiLang))}</th>
          <th>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    ${buildExportFooterHtml(options)}
  `;
}

export function buildBlankQuizAndAnswerKeyHtml(quizSet, mode = "blank", options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const isKey = mode === "answer-key";
  const items = Array.isArray(quizSet?.items) ? quizSet.items : [];
  const shuffleCode = quizSet?.shuffleCode || "0000";
  const learnerName = quizSet?.learnerName || "";
  const customTypes = options.customTypes || [];
  const showTianZiGe = Boolean(options.tianZiGeOnPrint);
  const docTitle = resolveDocHeading(
    isKey
      ? t("exports.matchingAnswerKey", {}, uiLang)
      : t("exports.blankQuizSheet", {}, uiLang),
    options
  );

  let bodyHtml = `
    <div class="export-doc-header" style="justify-content:center;text-align:center;">
      <div style="width:100%;text-align:center;">
        <h1 class="export-doc-title" style="text-align:center;">${escapeHtml(docTitle)}</h1>
        <p class="export-doc-subtitle" style="text-align:center;">${escapeHtml(t("runner.shuffleCodeLabel", { code: shuffleCode }, uiLang))}</p>
      </div>
    </div>
    <div class="export-meta-box">
      <div><strong>${escapeHtml(t("report.learnerLabel", {}, uiLang))}:</strong> ${
        !isKey || !learnerName ? '<span class="export-answer-line" style="min-width:120px;"></span>' : escapeHtml(learnerName)
      }</div>
      <div><strong>${escapeHtml(t("report.dateLabel", {}, uiLang))}:</strong> <span class="export-answer-line" style="min-width:95px;"></span></div>
      <div><strong>${escapeHtml(t("report.scoreLabel", {}, uiLang))}:</strong> ______ / ${items.reduce((sum, it) => sum + countItemSubUnits(it, options), 0)}</div>
    </div>
  `;

  if (isKey) {
    const keyRows = items
      .map((item, idx) => {
        const typeLabel = getTestTypeDisplayName(item.typeId, uiLang, customTypes);
        const ans =
          item.pattern === "pair-matching"
            ? (item.pairs || []).map((p) => `${p.left} → ${p.right}`).join("; ")
            : item.pattern === "binary-correction" && item.replacement
            ? `${formatBinaryChoiceLabel(item.answer, item)} → ${item.replacement}`
            : localizeBinaryDisplayText(item.answer || item.sampleAnswer || "", item);
        return `
          <tr>
            <td>${idx + 1}</td>
            <td>${escapeHtml(typeLabel)}</td>
            <td>${formatPromptForPrint(item)}</td>
            <td><strong>${escapeHtml(ans)}</strong>${item.note ? `<br><small>${escapeHtml(item.note)}</small>` : ""}</td>
          </tr>
        `;
      })
      .join("");

    const typeColTitle = uiLang === "zh-Hant" ? "題型" : uiLang === "zh-Hans" ? "题型" : "Type";
    bodyHtml += `
      <table class="export-table" style="table-layout:fixed;width:100%;">
        <colgroup>
          <col style="width:5.5%;">
          <col style="width:14.5%;">
          <col style="width:44%;">
          <col style="width:36%;">
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            <th>${escapeHtml(typeColTitle)}</th>
            <th>${escapeHtml(t("report.colQuestion", {}, uiLang))}</th>
            <th>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}</th>
          </tr>
        </thead>
        <tbody>${keyRows}</tbody>
      </table>
    `;
  } else {
    const wordBuildCount = Math.max(1, Number(options.wordBuildCount) || 2);
    const groups = groupExportBlankItems(items, options);

    let htmlSecIdx = 0;
    bodyHtml += groups
      .map((grp) => {
        const headerHtml = grp.hasSectionTitle
          ? `<div class="export-section-title" style="margin-top:12px;break-after:avoid;page-break-after:avoid;">${escapeHtml(renumberSectionTitle(grp.sectionTitle, htmlSecIdx++))}</div>`
          : "";

        if (grp.kind === "word-build") {
          const cards = grp.entries
            .map(
              ({ sec }, i) =>
                `<div style="break-inside:avoid;page-break-inside:avoid;padding:4px 0;"><strong>${i + 1}.</strong> ${escapeHtml(sec.body)}${buildWordBuildLinesHtml(wordBuildCount)}</div>`
            )
            .join("");
          return `${headerHtml}<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 24px;break-inside:avoid;page-break-inside:avoid;">${cards}</div>`;
        }

        if (grp.kind === "radical") {
          const subBanks = [];
          for (const entry of grp.entries) {
            const last = subBanks[subBanks.length - 1];
            if (last && last.bank === entry.sec.sharedBank) last.list.push(entry);
            else subBanks.push({ bank: entry.sec.sharedBank, list: [entry] });
          }
          let radNum = 1;
          const radBlocks = subBanks
            .map((sb) => {
              const bankLine = sb.bank
                ? `<div style="margin:2px 0 6px;font-size:0.95rem;break-after:avoid;page-break-after:avoid;">${escapeHtml(sb.bank)}</div>`
                : "";
              const cards = sb.list
                .map(
                  ({ sec }) =>
                    `<div style="break-inside:avoid;page-break-inside:avoid;padding:4px 0;"><strong>${radNum++}.</strong> ${escapeHtml(sec.body)}：<span class="export-answer-line" style="display:inline-block;min-width:120px;"></span></div>`
                )
                .join("");
              return `${bankLine}<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 24px;break-inside:avoid;page-break-inside:avoid;margin-bottom:6px;">${cards}</div>`;
            })
            .join("");
          return `${headerHtml}${radBlocks}`;
        }

        const seenBanks = new Set();
        let lastSentenceRule = "";
        let sentenceSubIdx = 0;
        const inner = grp.entries
          .map(({ item, sec }, i) => {
            const subNum = i + 1;
            const typeLabel = getTestTypeDisplayName(item.typeId, uiLang, customTypes);
            const typeTagHtml = grp.hasSectionTitle
              ? ""
              : `<small style="font-weight:400;color:#4b5563;">[${escapeHtml(typeLabel)}]</small> `;

            if (sec.kind === "cloze") {
              const bankLine =
                sec.sharedBank && !seenBanks.has(sec.sharedBank)
                  ? `<div style="margin:2px 0 6px;font-weight:600;break-after:avoid;page-break-after:avoid;">${escapeHtml(sec.sharedBank)}</div>`
                  : "";
              if (sec.sharedBank) seenBanks.add(sec.sharedBank);

              const groupSlotAnswers = grp.entries.flatMap(({ item: gItem }) =>
                String(gItem.answer || "")
                  .split(/[;；]+/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              );
              const quantSegs = /量词|量詞/.test(grp.sectionTitle) ? parseQuantifierSegments(sec.body) : [];
              if (quantSegs.length >= 2) {
                const unifiedQuantLine = buildDynamicBlankUnderscores(groupSlotAnswers, 6);
                const { cols } = computeBalancedGridDims(quantSegs.length, 4);
                const cells = quantSegs
                  .map((seg, qIdx) => {
                    const boundSeg = seg.replace(/_{2,}|＿{2,}/g, `\u00A0${unifiedQuantLine}\u00A0`);
                    return `<div style="white-space:nowrap;padding:4px 0;">${qIdx + 1}.\u00A0${escapeHtml(boundSeg)}</div>`;
                  })
                  .join("");
                return `${bankLine}<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:8px 16px;break-inside:avoid;page-break-inside:avoid;margin-bottom:8px;">${cells}</div>`;
              }

              const fallbackCount = String(item.answer || "")
                .split(/[;；]+/)
                .filter((s) => s.trim()).length;
              const formatted = formatNumberedClozePassage(sec.body, item.answer, fallbackCount, groupSlotAnswers);
              const boundHtml = escapeHtml(formatted.passage).replace(
                /(\d+)\.(?:\u00A0|\s+)(_{2,})/g,
                '<span style="white-space:nowrap;">$1.\u00A0$2</span>'
              );
              return `
                ${bankLine}
                <div class="export-item" style="break-inside:avoid;page-break-inside:avoid;">
                  <p class="export-item-prompt" style="line-height:1.85;">${subNum}. ${boundHtml}</p>
                  ${shouldShowExportPinyin(item, options, isKey) ? `<div class="pinyin-text">${escapeHtml(item.pinyin)}</div>` : ""}
                </div>
              `;
            }

            if (/完成句子/.test(grp.sectionTitle)) {
              let rest = String(sec.body || "").trim();
              let ruleText = "";
              let exText = "";
              const exM = rest.match(/([（(]\s*例\s*[:：][\s\S]*?[）)][:：]?)/);
              if (exM) {
                const beforeEx = rest.slice(0, exM.index).trim();
                exText = exM[1].trim();
                rest = rest.slice(exM.index + exM[0].length).trim();
                ruleText = beforeEx;
              }
              rest = rest.replace(/^[（(]\s*\d+\s*[）)]\s*/, "").trim();
              let ruleHeader = "";
              if (ruleText && ruleText !== lastSentenceRule) {
                lastSentenceRule = ruleText;
                sentenceSubIdx = 0;
                ruleHeader = `<div style="font-weight:600;margin-top:6px;break-after:avoid;page-break-after:avoid;">${escapeHtml(ruleText)}</div>${
                  exText ? `<div style="color:#374151;margin:2px 0 4px;break-after:avoid;page-break-after:avoid;">${escapeHtml(exText)}</div>` : ""
                }`;
              }
              sentenceSubIdx += 1;
              const sentenceLine = buildDynamicBlankUnderscores(
                grp.entries.map(({ item: gItem }) => gItem.sampleAnswer || gItem.answer || ""),
                14
              );
              const widenedRest = rest.replace(/_{2,}|＿{2,}/g, sentenceLine);
              return `
                ${ruleHeader}
                <div class="export-item" style="break-inside:avoid;page-break-inside:avoid;margin-left:10px;">
                  <p class="export-item-prompt">(${sentenceSubIdx}) ${formatPromptForPrint({ ...item, prompt: widenedRest })}</p>
                </div>
              `;
            }

            const cleanBody = String(sec.body || "").replace(/^\d+[.、．]\s*/, (m) =>
              /组句|組句|连词成句|連詞成句/.test(String(item.prompt || "")) ? m : ""
            );
            const displayItem = { ...item, prompt: cleanBody };
            let answerArea = "";
            if (item.pattern === "single-choice" && Array.isArray(item.choices)) {
              answerArea = `<ul class="export-choices-list">${item.choices
                .map((c) => `<li>${escapeHtml(c.label)}) ${escapeHtml(c.text)}</li>`)
                .join("")}</ul>`;
            } else if (item.pattern === "pair-matching" && Array.isArray(item.pairs)) {
              const leftCol = item.pairs
                .map((p, pIdx) => `<div>${pIdx + 1}.\u00A0_____ ${escapeHtml(p.left)}</div>`)
                .join("");
              const rightItems = item.shuffledRight || item.pairs.map((p) => p.right);
              const rightCol = rightItems
                .map((r, rIdx) => `<div>${String.fromCharCode(65 + rIdx)}. ${escapeHtml(stripPairBracketHint(r))}</div>`)
                .join("");
              answerArea = `<div style="display:grid;grid-template-columns:max-content max-content;gap:3px 36px;margin-top:4px;break-inside:avoid;page-break-inside:avoid;"><div>${leftCol}</div><div>${rightCol}</div></div>`;
            } else if (item.pattern === "open-ended" || item.printLayout === "boxed-writing") {
              answerArea = `<div class="export-writing-box"></div>`;
            } else if (
              (showTianZiGe && (item.lessonMeta?.language === "zh" || item.lessonMeta?.language === "zh-en")) ||
              item.tianZiGe ||
              item.printLayout === "tian-zi-ge"
            ) {
              answerArea = buildTianZiGeHtml(Math.max(4, String(item.answer || "").length));
            } else if (item.pattern === "binary-choice") {
              const trueLbl = escapeHtml(formatBinaryChoiceLabel("True", item));
              const falseLbl = escapeHtml(formatBinaryChoiceLabel("False", item));
              answerArea = `<div style="margin-top:4px;">[ &nbsp; ] ${trueLbl} &nbsp;&nbsp;&nbsp; [ &nbsp; ] ${falseLbl}</div>`;
            } else if (item.pattern === "binary-correction") {
              const trueLbl = escapeHtml(formatBinaryChoiceLabel("True", item));
              const falseLbl = escapeHtml(formatBinaryChoiceLabel("False", item));
              answerArea = `<div style="margin-top:4px;">[ &nbsp; ] ${trueLbl} &nbsp;&nbsp;&nbsp; [ &nbsp; ] ${falseLbl} &nbsp;&nbsp;|&nbsp;&nbsp; ${escapeHtml(
                t("report.colReplacement", {}, uiLang)
              )}: <span class="export-answer-line"></span></div>`;
            } else {
              answerArea = `<div style="margin-top:6px;"><span class="export-answer-line" style="min-width:260px;"></span></div>`;
            }

            const gapAfterNum = /^\d+[.、．]/.test(String(displayItem.prompt || "").trim())
              ? "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"
              : " ";
            return `
              <div class="export-item" style="break-inside:avoid;page-break-inside:avoid;">
                <p class="export-item-prompt">${subNum}.${gapAfterNum}${typeTagHtml}${formatPromptForPrint(displayItem)}</p>
                ${shouldShowExportPinyin(item, options, isKey) ? `<div class="pinyin-text">${escapeHtml(item.pinyin)}</div>` : ""}
                ${answerArea}
              </div>
            `;
          })
          .join("");
        const allPairGroup =
          grp.entries.length >= 2 &&
          grp.entries.every(({ item }) => item.pattern === "pair-matching" && Array.isArray(item.pairs));
        if (allPairGroup) {
          return `${headerHtml}<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;align-items:start;">${inner}</div>`;
        }
        return `${headerHtml}${inner}`;
      })
      .join("");
  }

  return `${bodyHtml}${buildExportFooterHtml(options)}`;
}

export function buildScoreReportHtml(report, options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const customTypes = options.customTypes || [];
  const rows = Array.isArray(report?.rows) ? report.rows : [];

  const tableRows = rows
    .map((r, idx) => {
      const typeLabel = getTestTypeDisplayName(r.typeId, uiLang, customTypes);
      const statusText =
        r.status === "override"
          ? t("report.statusOverride", {}, uiLang)
          : r.status === "correct"
          ? t("report.statusCorrect", {}, uiLang)
          : r.status === "pending"
          ? t("report.statusPending", {}, uiLang)
          : t("report.statusMissed", {}, uiLang);

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><small>${escapeHtml(typeLabel)}</small><br>${formatPromptForPrint(r)}</td>
          <td>${escapeHtml(
            r.studentDisplay
              ? localizeBinaryDisplayText(r.studentDisplay, r.rawItem || r, r.lessonMeta)
              : t("report.noAnswerGiven", {}, uiLang)
          )}</td>
          <td><strong>${escapeHtml(
            localizeBinaryDisplayText(r.correctDisplay, r.rawItem || r, r.lessonMeta)
          )}</strong>${
            r.replacementDisplay ? `<br><small>${escapeHtml(t("report.colReplacement", {}, uiLang))}: ${escapeHtml(r.replacementDisplay)}</small>` : ""
          }</td>
          <td>${escapeHtml(r.pairTotalCount > 0 && r.status !== "override" ? `${statusText} (${r.pairMatchedCount}/${r.pairTotalCount})` : statusText)}</td>
        </tr>
      `;
    })
    .join("");

  return `
    <div class="export-doc-header">
      <div>
        <h1 class="export-doc-title">${escapeHtml(t("report.title", {}, uiLang))}</h1>
        <p class="export-doc-subtitle">${escapeHtml(report?.learnerNickname || "Learner")} · ${escapeHtml(
          t("runner.shuffleCodeLabel", { code: report?.shuffleCode || "0000" }, uiLang)
        )}</p>
      </div>
      <div><strong>${escapeHtml(report?.accuracy ?? 0)}%</strong></div>
    </div>
    <div class="export-meta-box">
      <div><strong>${escapeHtml(t("report.learnerLabel", {}, uiLang))}:</strong> ${escapeHtml(report?.learnerNickname || "Learner")}</div>
      <div><strong>${escapeHtml(t("report.setCodeLabel", {}, uiLang))}:</strong> Set #${escapeHtml(report?.shuffleCode || "0000")}</div>
      <div><strong>${escapeHtml(t("report.scoreLabel", {}, uiLang))}:</strong> ${escapeHtml(report?.correctCount ?? 0)} / ${escapeHtml(report?.totalItems ?? 0)}</div>
    </div>
    <table class="export-table">
      <thead>
        <tr>
          <th style="width:32px;">#</th>
          <th>${escapeHtml(t("report.colQuestion", {}, uiLang))}</th>
          <th>${escapeHtml(t("report.colStudentAnswer", {}, uiLang))}</th>
          <th>${escapeHtml(t("report.colCorrectAnswer", {}, uiLang))}</th>
          <th>${escapeHtml(t("report.colStatus", {}, uiLang))}</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>
    ${buildExportFooterHtml(options)}
  `;
}

export function generatePrintableHtmlDocument(docType, payload, options = {}) {
  const spec = resolveExportPageSpec(options);
  let innerHtml = "";

  if (docType === "study-guide-single" || docType === "study-guide-packet") {
    innerHtml = buildStudyGuideHtml(payload, { ...options, docType });
  } else if (docType === "textbook-qa-key") {
    innerHtml = buildTextbookQaKeyHtml(payload, options);
  } else if (docType === "blank-quiz") {
    innerHtml = buildBlankQuizAndAnswerKeyHtml(payload, "blank", options);
  } else if (docType === "matching-answer-key") {
    innerHtml = buildBlankQuizAndAnswerKeyHtml(payload, "answer-key", options);
  } else if (docType === "score-report") {
    innerHtml = buildScoreReportHtml(payload, options);
  }

  const customStyle =
    spec.paperSize === "custom"
      ? `style="--export-paper-w:${spec.cssW};--export-paper-h:${spec.cssH};"`
      : "";

  return `
    <div
      class="export-sheet export-surface"
      data-export-surface="true"
      data-paper="${escapeHtml(spec.paperSize)}"
      data-orientation="${escapeHtml(spec.orientation)}"
      data-margin="${escapeHtml(spec.marginPreset)}"
      ${customStyle}
    >
      ${innerHtml}
    </div>
  `;
}

/**
 * Core Print & Export Engine (Part 2A: Pure-JS ZIP Packer & XML Helpers)
 */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const crc = computeCrc32(dataBytes);

    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(localHeader, 30).set(nameBytes);

    localParts.push(new Uint8Array(localHeader), dataBytes);

    const centralHeader = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(centralHeader, 46).set(nameBytes);

    centralParts.push(new Uint8Array(centralHeader));
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalBytes = offset + cdSize + 22;
  const output = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const p of [...localParts, ...centralParts, new Uint8Array(eocd)]) {
    output.set(p, cursor);
    cursor += p.length;
  }
  return output;
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlTag(name, attrs = {}, inner = null) {
  const attrStr = Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");
  if (inner === null) return `<${name}${attrStr}/>`;
  return `<${name}${attrStr}>${inner}</${name}>`;
}

/**
 * Core Print & Export Engine (Part 2B: Document Block Model & Word .docx Generator)
 */

function stripHighlightMarkup(text) {
  return String(text ?? "")
    .replace(/==([^=]+)==/g, "[$1]")
    .replace(/<\/?u>/gi, "")
    .trim();
}

function buildLessonGuideBlocks(lesson, options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const showPinyin = options.pinyinMode !== "off";
  const meta = lesson.meta || {};
  const guides = lesson.studyGuides || {};
  const blocks = [];

  blocks.push({ kind: "title", text: meta.lessonTitle || "Study Guide" });
  const sub = [meta.level, meta.subject, meta.book, meta.term].filter(Boolean).join(" · ");
  if (sub) blocks.push({ kind: "subtitle", text: sub });

  if (options.includeFullReading && lesson.fullReadingText) {
    const readingLabel = lesson.readingTabLabel || meta.readingTabLabel || "Full Text";
    const filteredReading = filterReadingTranslationText(
      lesson.fullReadingText,
      Boolean(options.includeEnTranslation)
    );
    blocks.push({ kind: "heading", text: readingLabel });
    for (const seg of splitReadingIntoSegments(filteredReading)) {
      if (seg.kind === "table") {
        blocks.push({ kind: "table", headers: seg.table.headers, rows: seg.table.rows });
        continue;
      }
      for (const entry of parseStudyProseLines(seg.text)) {
        if (entry.kind === "subheading") {
          blocks.push({ kind: "subheading", bold: true, text: entry.text });
        } else {
          blocks.push({
            kind: "paragraph",
            text: entry.text,
            indentPx: entry.kind === "text" ? 0 : 12 + entry.indentPx
          });
        }
      }
    }
  }

  if (guides.summary) {
    blocks.push({ kind: "heading", text: t("runner.storySummary", {}, uiLang) });
    blocks.push({ kind: "paragraph", text: guides.summary });
  }
  for (const note of guides.notes || []) {
    blocks.push({ kind: "heading", text: note.title });
    if (note.prose) {
      for (const entry of parseStudyProseLines(note.prose)) {
        if (entry.kind === "subheading") {
          blocks.push({ kind: "subheading", bold: true, text: entry.text });
        } else {
          blocks.push({
            kind: "paragraph",
            text: entry.text,
            indentPx: entry.kind === "text" ? 0 : 12 + entry.indentPx
          });
        }
      }
    }
    if (note.table) blocks.push({ kind: "table", headers: note.table.headers, rows: note.table.rows });
  }
  const tableGroups = [
    [guides.affixTables, t("runner.affixTable", {}, uiLang)],
    [guides.timelines, t("runner.timelineTable", {}, uiLang)],
    [guides.comparisonTables, t("runner.comparisonTable", {}, uiLang)],
    [guides.mapClueTables, t("runner.mapClueTable", {}, uiLang)]
  ];
  for (const [group, fallbackLabel] of tableGroups) {
    for (const tbl of group || []) {
      blocks.push({ kind: "heading", text: tbl.title || fallbackLabel });
      blocks.push({ kind: "table", headers: tbl.headers, rows: tbl.rows });
    }
  }
  if (Array.isArray(lesson.items) && lesson.items.length > 0) {
    blocks.push({ kind: "heading", text: t("exports.textbookQaKey", {}, uiLang) });
    lesson.items.forEach((item, idx) => {
      const ans =
        item.pattern === "pair-matching"
          ? (item.pairs || []).map((p) => `${p.left} -> ${p.right}`).join("; ")
          : item.pattern === "binary-correction" && item.replacement
          ? `${item.answer} (${item.replacement})`
          : item.answer || item.sampleAnswer || "";
      blocks.push({ kind: "paragraph", bold: true, text: `${idx + 1}. ${stripHighlightMarkup(item.prompt)}` });
      if (showPinyin && item.pinyin) blocks.push({ kind: "paragraph", text: `Pinyin: ${item.pinyin}` });
      blocks.push({ kind: "paragraph", text: `${t("report.colCorrectAnswer", {}, uiLang)}: ${ans}` });
      if (item.note) blocks.push({ kind: "paragraph", text: item.note });
    });
  }
  return blocks;
}

export function buildExportDocumentBlocks(docType, payload, options = {}) {
  const uiLang = options.uiLang || getActiveUiLanguage();
  const customTypes = options.customTypes || [];
  const spec = resolveExportPageSpec(options);
  const blocks = [];

  if (docType === "study-guide-single" || docType === "study-guide-packet") {
    const list = Array.isArray(payload) ? payload : [payload];
    if (list.length > 1 || docType === "study-guide-packet") {
      blocks.push({
        kind: "title",
        text: resolveDocHeading(t("exports.studyGuidePacket", {}, uiLang), options)
      });
      blocks.push({ kind: "heading", text: t("exports.contentsPageTitle", {}, uiLang) });
      list.forEach((les, idx) => {
        const m = les.meta || {};
        const sub = [m.level, m.subject, m.book].filter(Boolean).join(" · ");
        blocks.push({ kind: "paragraph", text: `${idx + 1}. ${m.lessonTitle || "Lesson"}${sub ? ` — ${sub}` : ""}` });
      });
      blocks.push({ kind: "pageBreak" });
    }
    list.forEach((les, idx) => {
      blocks.push(...buildLessonGuideBlocks(les, options));
      if (idx < list.length - 1) blocks.push({ kind: "pageBreak" });
    });
  } else if (docType === "textbook-qa-key") {
    const list = Array.isArray(payload) ? payload : [payload];
    blocks.push({ kind: "title", text: t("exports.textbookQaKey", {}, uiLang) });
    const rows = [];
    let num = 1;
    for (const les of list) {
      for (const item of les.items || []) {
        const ans =
          item.pattern === "pair-matching"
            ? (item.pairs || []).map((p) => `${p.left} -> ${p.right}`).join("; ")
            : item.pattern === "binary-correction" && item.replacement
            ? `${formatBinaryChoiceLabel(item.answer, item)} -> ${item.replacement}`
            : localizeBinaryDisplayText(item.answer || item.sampleAnswer || "", item);
        rows.push([String(num), les.meta?.lessonTitle || "", stripHighlightMarkup(item.prompt), ans]);
        num += 1;
      }
    }
    blocks.push({
      kind: "table",
      headers: ["#", t("library.lessons", {}, uiLang), t("report.colQuestion", {}, uiLang), t("report.colCorrectAnswer", {}, uiLang)],
      rows
    });
  } else if (docType === "blank-quiz" || docType === "matching-answer-key") {
    const isKey = docType === "matching-answer-key";
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const code = payload?.shuffleCode || "0000";
    blocks.push({
      kind: "title",
      text: resolveDocHeading(
        t(isKey ? "exports.matchingAnswerKey" : "exports.blankQuizSheet", {}, uiLang),
        options
      )
    });
    const totalSubUnits = items.reduce((sum, it) => sum + countItemSubUnits(it, options), 0);
    blocks.push({
      kind: "subtitle",
      text: `${t("runner.shuffleCodeLabel", { code }, uiLang)}${isKey && payload?.learnerName ? ` · ${payload.learnerName}` : ""}`
    });
    if (!isKey) {
      blocks.push({
        kind: "subtitle",
        text: `${t("report.learnerLabel", {}, uiLang)}: ____________   ${t("report.dateLabel", {}, uiLang)}: ____________   ${t("report.scoreLabel", {}, uiLang)}: ______ / ${totalSubUnits}`
      });
    }
    if (isKey) {
      const rows = items.map((item, idx) => {
        const ans =
          item.pattern === "pair-matching"
            ? (item.pairs || []).map((p) => `${p.left} -> ${p.right}`).join("; ")
            : item.pattern === "binary-correction" && item.replacement
            ? `${item.answer} -> ${item.replacement}`
            : item.answer || item.sampleAnswer || "";
        return [String(idx + 1), getTestTypeDisplayName(item.typeId, uiLang, customTypes), stripHighlightMarkup(item.prompt), ans];
      });
      const typeColTitle = uiLang === "zh-Hant" ? "題型" : uiLang === "zh-Hans" ? "题型" : "Type";
      blocks.push({
        kind: "table",
        headers: ["#", typeColTitle, t("report.colQuestion", {}, uiLang), t("report.colCorrectAnswer", {}, uiLang)],
        rows
      });
    } else {
      const wordBuildCount = Math.max(1, Number(options.wordBuildCount) || 2);
      const wordLine = Array.from({ length: wordBuildCount }).map(() => "________").join("   ");
      const groups = groupExportBlankItems(items, options);

      let blockSecIdx = 0;
      for (const grp of groups) {
        if (grp.hasSectionTitle) {
          blocks.push({ kind: "heading", text: renumberSectionTitle(grp.sectionTitle, blockSecIdx++) });
        }

        if (grp.kind === "word-build") {
          const rows = [];
          for (let i = 0; i < grp.entries.length; i += 2) {
            const left = `${i + 1}. ${grp.entries[i].sec.body}  ${wordLine}`;
            const right = grp.entries[i + 1]
              ? `${i + 2}. ${grp.entries[i + 1].sec.body}  ${wordLine}`
              : "";
            rows.push([left, right]);
          }
          blocks.push({ kind: "table", headers: [], rows, keepTogether: true });
          continue;
        }

        if (grp.kind === "radical") {
          const subBanks = [];
          for (const entry of grp.entries) {
            const last = subBanks[subBanks.length - 1];
            if (last && last.bank === entry.sec.sharedBank) last.list.push(entry);
            else subBanks.push({ bank: entry.sec.sharedBank, list: [entry] });
          }
          let radNum = 1;
          for (const sb of subBanks) {
            if (sb.bank) {
              blocks.push({ kind: "subheading", bold: false, text: sb.bank });
            }
            const rows = [];
            for (let i = 0; i < sb.list.length; i += 2) {
              const left = `${radNum++}. ${sb.list[i].sec.body}：____________`;
              const right = sb.list[i + 1]
                ? `${radNum++}. ${sb.list[i + 1].sec.body}：____________`
                : "";
              rows.push([left, right]);
            }
            blocks.push({ kind: "table", headers: [], rows, keepTogether: true });
          }
          continue;
        }

        const allPairGroup =
          grp.entries.length >= 2 &&
          grp.entries.every(({ item }) => item.pattern === "pair-matching" && Array.isArray(item.pairs));
        if (allPairGroup) {
          for (let g = 0; g < grp.entries.length; g += 2) {
            const leftEntry = grp.entries[g];
            const rightEntry = grp.entries[g + 1] || null;
            const leftPairs = leftEntry.item.pairs || [];
            const leftRight = leftEntry.item.shuffledRight || leftPairs.map((p) => p.right);
            const rightPairs = rightEntry ? rightEntry.item.pairs || [] : [];
            const rightRight = rightEntry
              ? rightEntry.item.shuffledRight || rightPairs.map((p) => p.right)
              : [];

            const titleRow = [
              `${g + 1}. ${stripHighlightMarkup(leftEntry.sec.body)}`,
              "",
              rightEntry ? `${g + 2}. ${stripHighlightMarkup(rightEntry.sec.body)}` : "",
              ""
            ];
            const maxLen = Math.max(leftPairs.length, rightPairs.length);
            const mergedRows = [titleRow];
            for (let r = 0; r < maxLen; r += 1) {
              mergedRows.push([
                leftPairs[r] ? `${r + 1}.\u00A0____ ${leftPairs[r].left}` : "",
                leftPairs[r] ? `${String.fromCharCode(65 + r)}. ${stripPairBracketHint(leftRight[r] || "")}` : "",
                rightPairs[r] ? `${r + 1}.\u00A0____ ${rightPairs[r].left}` : "",
                rightPairs[r] ? `${String.fromCharCode(65 + r)}. ${stripPairBracketHint(rightRight[r] || "")}` : ""
              ]);
            }
            blocks.push({ kind: "table", headers: [], rows: mergedRows, keepTogether: true });
          }
          continue;
        }

        const seenBanks = new Set();
        let lastSentenceRule = "";
        let sentenceSubIdx = 0;
        grp.entries.forEach(({ item, sec }, i) => {
          const subNum = i + 1;
          const typeLabel = getTestTypeDisplayName(item.typeId, uiLang, customTypes);

          if (sec.kind === "cloze") {
            if (sec.sharedBank && !seenBanks.has(sec.sharedBank)) {
              seenBanks.add(sec.sharedBank);
              blocks.push({ kind: "subheading", bold: true, text: sec.sharedBank });
            }
            const groupSlotAnswers = grp.entries.flatMap(({ item: gItem }) =>
              String(gItem.answer || "")
                .split(/[;；]+/)
                .map((s) => s.trim())
                .filter(Boolean)
            );
            const quantSegs = /量词|量詞/.test(grp.sectionTitle) ? parseQuantifierSegments(sec.body) : [];
            if (quantSegs.length >= 2) {
              const unifiedQuantLine = buildDynamicBlankUnderscores(groupSlotAnswers, 6);
              const { rows: gridRows, cols } = computeBalancedGridDims(quantSegs.length, 4);
              const tableRows = [];
              for (let r = 0; r < gridRows; r += 1) {
                tableRows.push(
                  Array.from({ length: cols }, (_, c) => {
                    const qIdx = r * cols + c;
                    if (qIdx >= quantSegs.length) return "";
                    const bound = quantSegs[qIdx].replace(/_{2,}|＿{2,}/g, `\u00A0${unifiedQuantLine}\u00A0`);
                    return `${qIdx + 1}.\u00A0${bound}`;
                  })
                );
              }
              blocks.push({ kind: "table", headers: [], rows: tableRows, keepTogether: true });
              return;
            }
            const fallbackCount = String(item.answer || "")
              .split(/[;；]+/)
              .filter((s) => s.trim()).length;
            const formatted = formatNumberedClozePassage(sec.body, item.answer, fallbackCount, groupSlotAnswers);
            blocks.push({ kind: "paragraph", text: `${subNum}. ${formatted.passage}` });
            if (shouldShowExportPinyin(item, options, isKey)) blocks.push({ kind: "paragraph", text: item.pinyin });
            return;
          }

          if (/完成句子/.test(grp.sectionTitle)) {
            let rest = String(sec.body || "").trim();
            let ruleText = "";
            let exText = "";
            const exM = rest.match(/([（(]\s*例\s*[:：][\s\S]*?[）)][:：]?)/);
            if (exM) {
              ruleText = rest.slice(0, exM.index).trim();
              exText = exM[1].trim();
              rest = rest.slice(exM.index + exM[0].length).trim();
            }
            rest = rest.replace(/^[（(]\s*\d+\s*[）)]\s*/, "").trim();
            if (ruleText && ruleText !== lastSentenceRule) {
              lastSentenceRule = ruleText;
              sentenceSubIdx = 0;
              blocks.push({ kind: "subheading", bold: true, text: ruleText });
              if (exText) blocks.push({ kind: "subheading", bold: false, text: exText });
            }
            sentenceSubIdx += 1;
            const sentenceLine = buildDynamicBlankUnderscores(
              grp.entries.map(({ item: gItem }) => gItem.sampleAnswer || gItem.answer || ""),
              14
            );
            const widenedRest = rest.replace(/_{2,}|＿{2,}/g, sentenceLine);
            blocks.push({
              kind: "paragraph",
              indentPx: 10,
              text: `(${sentenceSubIdx}) ${stripHighlightMarkup(widenedRest)}`
            });
            return;
          }

          const cleanBody = stripHighlightMarkup(sec.body).replace(/^\d+[.、．]\s*/, (m) =>
            /组句|組句|连词成句|連詞成句/.test(String(item.prompt || "")) ? m : ""
          );
          const gap = /^\d+[.、．]/.test(cleanBody) ? "     " : " ";
          const prefix = grp.hasSectionTitle ? `${subNum}.${gap}` : `${subNum}. [${typeLabel}]${gap}`;

          blocks.push({ kind: "paragraph", bold: true, text: `${prefix}${cleanBody}` });
          if (shouldShowExportPinyin(item, options, isKey)) blocks.push({ kind: "paragraph", text: item.pinyin });
          if (item.pattern === "single-choice" && Array.isArray(item.choices)) {
            blocks.push({ kind: "paragraph", text: item.choices.map((c) => `${c.label}) ${c.text}`).join("   ") });
          } else if (item.pattern === "pair-matching" && Array.isArray(item.pairs)) {
            const right = item.shuffledRight || item.pairs.map((p) => p.right);
            const pairRows = item.pairs.map((p, pIdx) => [
              `${pIdx + 1}.\u00A0____ ${p.left}`,
              `${String.fromCharCode(65 + pIdx)}. ${stripPairBracketHint(right[pIdx] || "")}`
            ]);
            blocks.push({ kind: "table", headers: [], rows: pairRows, keepTogether: true });
          } else if (item.pattern === "binary-choice") {
            const trueLbl = formatBinaryChoiceLabel("True", item);
            const falseLbl = formatBinaryChoiceLabel("False", item);
            blocks.push({ kind: "paragraph", text: `[ ] ${trueLbl}   [ ] ${falseLbl}` });
          } else if (item.pattern === "binary-correction") {
            const trueLbl = formatBinaryChoiceLabel("True", item);
            const falseLbl = formatBinaryChoiceLabel("False", item);
            blocks.push({ kind: "paragraph", text: `[ ] ${trueLbl}   [ ] ${falseLbl}   ${t("report.colReplacement", {}, uiLang)}: __________________` });
          } else {
            blocks.push({
              kind: "answerBlank",
              lineCount: item.pattern === "open-ended" || item.printLayout === "boxed-writing" ? 3 : 1,
              tianZiGe: Boolean(options.tianZiGeOnPrint && (item.lessonMeta?.language === "zh" || item.lessonMeta?.language === "zh-en")) || Boolean(item.tianZiGe),
              charCount: Math.max(4, String(item.answer || "").length)
            });
          }
        });
      }
    }
  } else if (docType === "score-report") {
    blocks.push({ kind: "title", text: t("report.title", {}, uiLang) });
    blocks.push({
      kind: "subtitle",
      text: `${t("report.learnerLabel", {}, uiLang)}: ${payload?.learnerNickname || "Learner"} · Set #${payload?.shuffleCode || "0000"} · ${payload?.correctCount ?? 0}/${payload?.totalItems ?? 0} (${payload?.accuracy ?? 0}%)`
    });
    const rows = (payload?.rows || []).map((r, idx) => [
      String(idx + 1),
      stripHighlightMarkup(r.prompt),
      r.studentDisplay
        ? localizeBinaryDisplayText(r.studentDisplay, r.rawItem || r, r.lessonMeta)
        : t("report.noAnswerGiven", {}, uiLang),
      (() => {
        const cor = localizeBinaryDisplayText(r.correctDisplay, r.rawItem || r, r.lessonMeta);
        return r.replacementDisplay ? `${cor} (${r.replacementDisplay})` : cor;
      })(),
      (() => {
        const base =
          r.status === "override"
            ? t("report.statusOverride", {}, uiLang)
            : r.status === "correct"
            ? t("report.statusCorrect", {}, uiLang)
            : r.status === "pending"
            ? t("report.statusPending", {}, uiLang)
            : t("report.statusMissed", {}, uiLang);
        return r.pairTotalCount > 0 && r.status !== "override"
          ? `${base} (${r.pairMatchedCount}/${r.pairTotalCount})`
          : base;
      })()
    ]);
    blocks.push({
      kind: "table",
      headers: ["#", t("report.colQuestion", {}, uiLang), t("report.colStudentAnswer", {}, uiLang), t("report.colCorrectAnswer", {}, uiLang), t("report.colStatus", {}, uiLang)],
      rows
    });
  }

  if (spec.includeFooter) {
    blocks.push({ kind: "footer", text: formatIdentityFooter(uiLang, getAppIdentity(options.appMeta || null)) });
  }
  return blocks;
}

function buildDocxParagraph(
  text,
  { bold = false, sizeHalfPt = 21, after = 100, indentPx = 0, align = "", keepNext = false, keepLines = false } = {}
) {
  const spacing = xmlTag("w:spacing", { "w:after": after });
  const ind = indentPx > 0 ? xmlTag("w:ind", { "w:left": Math.round(indentPx * 15) }) : "";
  const jc = align ? xmlTag("w:jc", { "w:val": align }) : "";
  const kn = keepNext ? xmlTag("w:keepNext") : "";
  const kl = keepLines ? xmlTag("w:keepLines") : "";
  const pPr = xmlTag("w:pPr", {}, spacing + ind + jc + kn + kl);
  const rFonts = xmlTag("w:rFonts", {
    "w:ascii": "Noto Sans",
    "w:hAnsi": "Noto Sans",
    "w:eastAsia": "Microsoft YaHei"
  });
  const runs = parseInlineRuns(text)
    .map((part) => {
      const rPr = xmlTag(
        "w:rPr",
        {},
        rFonts +
          (bold || part.bold ? xmlTag("w:b") : "") +
          xmlTag("w:sz", { "w:val": sizeHalfPt }) +
          xmlTag("w:szCs", { "w:val": sizeHalfPt })
      );
      return xmlTag("w:r", {}, rPr + xmlTag("w:t", { "xml:space": "preserve" }, escapeXml(part.text)));
    })
    .join("");
  return xmlTag("w:p", {}, pPr + runs);
}

function measureVisualUnits(text) {
  const plain = parseInlineRuns(text).map((r) => r.text).join("");
  let units = 0;
  for (const ch of Array.from(plain)) {
    units += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return units;
}

function computeTableColumnWidths(headers = [], rows = [], totalWidth = 9360, unitSize = 115, padSize = 260) {
  const hasHead = Array.isArray(headers) && headers.some((h) => String(h || "").trim() !== "");
  const colCount = Math.max(
    1,
    hasHead ? headers.length : 0,
    ...rows.map((r) => (Array.isArray(r) ? r.length : 1))
  );
  if (colCount === 1) return [totalWidth];

  if (!hasHead) {
    const base = Math.floor(totalWidth / colCount);
    return Array.from({ length: colCount }, (_, idx) =>
      idx === colCount - 1 ? totalWidth - base * (colCount - 1) : base
    );
  }

  const allRows = [headers, ...rows];
  const minLastWidth = Math.round(totalWidth * (colCount === 4 ? 0.35 : 0.3));
  const leadingWidths = [];
  for (let c = 0; c < colCount - 1; c += 1) {
    let maxUnits = c === 0 ? 3 : 4;
    for (const row of allRows) {
      const cell = Array.isArray(row) ? row[c] : c === 0 ? row : "";
      maxUnits = Math.max(maxUnits, measureVisualUnits(cell));
    }
    let colW = Math.max(Math.round(padSize * 2.2), Math.round(maxUnits * unitSize + padSize));
    if (c === 0) {
      colW = Math.max(colW, Math.round(totalWidth * 0.055));
      colW = Math.min(colW, Math.round(totalWidth * 0.08));
    } else if (colCount === 4 && c === 1) {
      colW = Math.max(colW, Math.round(totalWidth * 0.135));
      colW = Math.min(colW, Math.round(totalWidth * 0.165));
    } else if (colCount === 4 && c === 2) {
      colW = Math.min(colW, Math.round(totalWidth * 0.44));
    }
    leadingWidths.push(colW);
  }

  const maxLeadingSum = Math.max(0, totalWidth - minLastWidth);
  const leadingSum = leadingWidths.reduce((sum, w) => sum + w, 0);
  if (leadingSum > maxLeadingSum && leadingSum > 0) {
    const fixedFirst = leadingWidths[0];
    const restSum = leadingSum - fixedFirst;
    const availRest = Math.max(0, maxLeadingSum - fixedFirst);
    if (restSum > 0) {
      const scale = availRest / restSum;
      for (let i = 1; i < leadingWidths.length; i += 1) {
        leadingWidths[i] = Math.round(leadingWidths[i] * scale);
      }
    }
  }

  const used = leadingWidths.reduce((sum, w) => sum + w, 0);
  return [...leadingWidths, Math.max(minLastWidth, totalWidth - used)];
}

function buildDocxTable(headers = [], rows = [], usableWidthTwips = 9360) {
  const hasHead = Array.isArray(headers) && headers.some((h) => String(h || "").trim() !== "");
  const colWidths = computeTableColumnWidths(headers, rows, usableWidthTwips, 115, 260);
  const colCount = colWidths.length;

  const borderVal = hasHead ? "single" : "none";
  const borderDef = (tag) =>
    xmlTag(tag, {
      "w:val": borderVal,
      "w:sz": hasHead ? 4 : 0,
      "w:space": 0,
      "w:color": hasHead ? "9CA3AF" : "auto"
    });
  const tblPr = xmlTag(
    "w:tblPr",
    {},
    xmlTag("w:tblW", { "w:w": usableWidthTwips, "w:type": "dxa" }) +
      xmlTag("w:tblLayout", { "w:type": "fixed" }) +
      xmlTag(
        "w:tblBorders",
        {},
        ["w:top", "w:left", "w:bottom", "w:right", "w:insideH", "w:insideV"].map(borderDef).join("")
      )
  );
  const tblGrid = xmlTag(
    "w:tblGrid",
    {},
    colWidths.map((w) => xmlTag("w:gridCol", { "w:w": w })).join("")
  );
  const makeRow = (cells, isHead) => {
    const tcNodes = [];
    for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
      const cellText = cells[cIdx] !== undefined ? String(cells[cIdx] ?? "") : "";
      let span = 1;
      let spanW = colWidths[cIdx];
      if (!hasHead && !isHead && cellText.trim() !== "") {
        while (
          cIdx + span < colCount &&
          String(cells[cIdx + span] ?? "").trim() === ""
        ) {
          spanW += colWidths[cIdx + span];
          span += 1;
        }
      }
      const gridSpanTag = span > 1 ? xmlTag("w:gridSpan", { "w:val": span }) : "";
      const tcPr = xmlTag(
        "w:tcPr",
        {},
        gridSpanTag + xmlTag("w:tcW", { "w:w": spanW, "w:type": "dxa" })
      );
      tcNodes.push(
        xmlTag(
          "w:tc",
          {},
          tcPr + buildDocxParagraph(cellText, { bold: isHead, sizeHalfPt: 19, after: 40, keepLines: true })
        )
      );
      cIdx += span - 1;
    }
    return xmlTag("w:tr", {}, xmlTag("w:trPr", {}, xmlTag("w:cantSplit")) + tcNodes.join(""));
  };

  return xmlTag(
    "w:tbl",
    {},
    tblPr + tblGrid + (hasHead ? makeRow(headers, true) : "") + rows.map((r) => makeRow(r, false)).join("")
  );
}

export function exportToDocxBlob(docType, payload, options = {}) {
  const spec = resolveExportPageSpec(options);
  const blocks = buildExportDocumentBlocks(docType, payload, options);
  const bodyNodes = [];
  const mmToTwips = (mm) => Math.round((mm / 25.4) * 1440);
  const inToTwips = (val) => Math.round(parseFloat(val) * 1440);
  const usableWidthTwips = Math.max(
    2880,
    mmToTwips(spec.widthMm) - inToTwips(spec.margins.left) - inToTwips(spec.margins.right)
  );

  for (const blk of blocks) {
    if (blk.kind === "title")
      bodyNodes.push(
        buildDocxParagraph(blk.text, {
          bold: true,
          sizeHalfPt: 30,
          after: 120,
          align: "center",
          keepNext: true,
          keepLines: true
        })
      );
    else if (blk.kind === "subtitle")
      bodyNodes.push(
        buildDocxParagraph(blk.text, {
          sizeHalfPt: 20,
          after: 140,
          align: "center",
          keepNext: true
        })
      );
    else if (blk.kind === "heading")
      bodyNodes.push(
        buildDocxParagraph(blk.text, {
          bold: true,
          sizeHalfPt: 24,
          after: 90,
          keepNext: true,
          keepLines: true
        })
      );
    else if (blk.kind === "subheading")
      bodyNodes.push(
        buildDocxParagraph(blk.text, {
          bold: true,
          sizeHalfPt: 22,
          after: 60,
          keepNext: true,
          keepLines: true
        })
      );
    else if (blk.kind === "paragraph")
      bodyNodes.push(
        buildDocxParagraph(blk.text, {
          bold: Boolean(blk.bold),
          sizeHalfPt: 21,
          after: 70,
          indentPx: blk.indentPx || 0,
          keepLines: true
        })
      );
    else if (blk.kind === "answerBlank") {
      const count = Math.max(1, Number(blk.lineCount) || 1);
      for (let ln = 0; ln < count; ln += 1) {
        bodyNodes.push(
          buildDocxParagraph(
            blk.tianZiGe
              ? Array(blk.charCount || 6).fill("[田]").join(" ")
              : "________________________________________________________________",
            { after: ln === count - 1 ? 120 : 180 }
          )
        );
      }
    }
    else if (blk.kind === "table") bodyNodes.push(buildDocxTable(blk.headers, blk.rows, usableWidthTwips));
    else if (blk.kind === "pageBreak")
      bodyNodes.push(xmlTag("w:p", {}, xmlTag("w:r", {}, xmlTag("w:br", { "w:type": "page" }))));
    else if (blk.kind === "footer") bodyNodes.push(buildDocxParagraph(blk.text, { sizeHalfPt: 17, after: 40 }));
  }
  const pgSzAttrs = { "w:w": mmToTwips(spec.widthMm), "w:h": mmToTwips(spec.heightMm) };
  if (spec.orientation === "landscape") pgSzAttrs["w:orient"] = "landscape";
  const sectPr = xmlTag("w:sectPr", {}, xmlTag("w:pgSz", pgSzAttrs) + xmlTag("w:pgMar", {
    "w:top": inToTwips(spec.margins.top),
    "w:bottom": inToTwips(spec.margins.bottom),
    "w:left": inToTwips(spec.margins.left),
    "w:right": inToTwips(spec.margins.right)
  }));

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    xmlTag("w:document", { "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main" }, xmlTag("w:body", {}, bodyNodes.join("") + sectPr));

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    xmlTag("Types", { xmlns: "http://schemas.openxmlformats.org/package/2006/content-types" },
      xmlTag("Default", { Extension: "rels", ContentType: "application/vnd.openxmlformats-package.relationships+xml" }) +
      xmlTag("Default", { Extension: "xml", ContentType: "application/xml" }) +
      xmlTag("Override", { PartName: "/word/document.xml", ContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" })
    );

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    xmlTag("Relationships", { xmlns: "http://schemas.openxmlformats.org/package/2006/relationships" },
      xmlTag("Relationship", { Id: "rId1", Type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument", Target: "word/document.xml" })
    );

  const zipBytes = buildStoreZip([
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: relsXml },
    { name: "word/document.xml", data: documentXml }
  ]);
  return new Blob([zipBytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

/**
 * Core Print & Export Engine (Part 2C: Paginated PNG Cards, Web Share, & Print Launcher)
 */

function wrapCanvasText(ctx, text, maxWidth) {
  const paragraphs = String(text ?? "").split("\n");
  const lines = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const char of Array.from(para)) {
      const candidate = current + char;
      if (ctx.measureText(candidate).width > maxWidth && current) {
        const lastSpace = current.lastIndexOf(" ");
        if (lastSpace > current.length * 0.45 && !/[\u4e00-\u9fff]/.test(char)) {
          lines.push(current.slice(0, lastSpace));
          current = current.slice(lastSpace + 1) + char;
        } else {
          lines.push(current);
          current = char;
        }
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawTianZiGeOnCanvas(ctx, x, y, count) {
  const size = 54;
  const gap = 10;
  for (let i = 0; i < count; i += 1) {
    const cx = x + i * (size + gap);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    ctx.strokeRect(cx, y, size, size);
    ctx.save();
    ctx.strokeStyle = "#9ca3af";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx + size / 2, y);
    ctx.lineTo(cx + size / 2, y + size);
    ctx.moveTo(cx, y + size / 2);
    ctx.lineTo(cx + size, y + size / 2);
    ctx.stroke();
    ctx.restore();
  }
  return size + 14;
}

export async function renderPaginatedPngCards(docType, payload, options = {}) {
  const spec = resolveExportPageSpec(options);
  const uiLang = options.uiLang || getActiveUiLanguage();
  const blocks = buildExportDocumentBlocks(docType, payload, options).filter((b) => b.kind !== "footer");
  const isLandscape = spec.orientation === "landscape";
  const cardW = isLandscape ? 1440 : 1080;
  const cardH = isLandscape ? 1080 : 1440;
  const padX = 64;
  const padTop = 64;
  const footerHeight = 68;
  const contentWidth = cardW - padX * 2;
  const maxY = cardH - footerHeight - 24;

  const pages = [];
  let canvas = null;
  let ctx = null;
  let cursorY = padTop;

  const startNewPage = () => {
    canvas = document.createElement("canvas");
    canvas.width = cardW;
    canvas.height = cardH;
    ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cardW, cardH);
    ctx.strokeStyle = "#e5e7eb";
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, cardW - 24, cardH - 24);
    cursorY = padTop;
    pages.push(canvas);
  };

  startNewPage();

  for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
    const blk = blocks[bIdx];
    if (blk.kind === "pageBreak") {
      startNewPage();
      continue;
    }
    if (blk.kind === "heading" || blk.kind === "subheading") {
      const nextBlk = blocks[bIdx + 1];
      const nextEstH =
        nextBlk && nextBlk.kind === "table"
          ? ((nextBlk.rows || []).length + 1) * 38 + 20
          : 130;
      const neededH = Math.min(maxY - padTop - 20, 48 + nextEstH);
      if (cursorY > padTop + 40 && cursorY + neededH > maxY) {
        startNewPage();
      }
    }
    if (blk.kind === "table" && blk.keepTogether) {
      const estRows = (blk.rows || []).length + (Array.isArray(blk.headers) && blk.headers.length ? 1 : 0);
      const estH = estRows * 38 + 16;
      if (cursorY > padTop + 40 && estH < maxY - padTop && cursorY + estH > maxY) {
        startNewPage();
      }
    }

    if (blk.kind === "answerBlank") {
      const lineCount = Math.max(1, Number(blk.lineCount) || 1);
      const needed = blk.tianZiGe ? 72 : lineCount * 46;
      if (cursorY + needed > maxY) startNewPage();
      if (blk.tianZiGe) {
        const fitCount = Math.min(blk.charCount || 6, Math.floor(contentWidth / 64));
        cursorY += drawTianZiGeOnCanvas(ctx, padX, cursorY, fitCount);
      } else {
        const lineW = lineCount > 1 ? contentWidth : 420;
        ctx.strokeStyle = "#111827";
        ctx.lineWidth = 2;
        for (let ln = 0; ln < lineCount; ln += 1) {
          ctx.beginPath();
          ctx.moveTo(padX, cursorY + 28);
          ctx.lineTo(padX + lineW, cursorY + 28);
          ctx.stroke();
          cursorY += 46;
        }
      }
      continue;
    }

    if (blk.kind === "table") {
      const hasHead = Array.isArray(blk.headers) && blk.headers.some((h) => String(h || "").trim() !== "");
      const allRows = hasHead ? [blk.headers, ...(blk.rows || [])] : [...(blk.rows || [])];
      const colWidths = computeTableColumnWidths(
        hasHead ? blk.headers : [],
        blk.rows || [],
        contentWidth,
        12,
        28
      );
      const colOffsets = [];
      let accX = padX;
      for (const w of colWidths) {
        colOffsets.push(accX);
        accX += w;
      }
      for (let rIdx = 0; rIdx < allRows.length; rIdx += 1) {
        const rowCells = Array.isArray(allRows[rIdx]) ? allRows[rIdx] : [String(allRows[rIdx] ?? "")];
        const isHeaderRow = hasHead && rIdx === 0;
        const fontSpec = `${isHeaderRow ? "700" : "400"} 22px "Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.font = fontSpec;
        const fontFamily = '"Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
        const wrappedCols = colWidths.map((cw, cIdx) => {
          const curVal = String(rowCells[cIdx] ?? "");
          let spanW = cw;
          if (!hasHead && curVal.trim() !== "") {
            for (let next = cIdx + 1; next < colWidths.length; next += 1) {
              if (String(rowCells[next] ?? "").trim() === "") spanW += colWidths[next];
              else break;
            }
          }
          const maxW = Math.max(24, spanW - (hasHead ? 18 : 8));
          const runs = parseInlineRuns(curVal);
          const lines = [[]];
          let lineW = 0;

          for (const run of runs) {
            const isBoldRun = isHeaderRow || run.bold;
            ctx.font = `${isBoldRun ? "700" : "400"} 22px ${fontFamily}`;
            for (const ch of Array.from(run.text)) {
              if (ch === "\n") {
                lines.push([]);
                lineW = 0;
                continue;
              }
              const chW = ctx.measureText(ch).width;
              if (lineW + chW > maxW && lines[lines.length - 1].length > 0) {
                lines.push([]);
                lineW = 0;
              }
              const curLine = lines[lines.length - 1];
              const prevSeg = curLine[curLine.length - 1];
              if (prevSeg && prevSeg.bold === isBoldRun) prevSeg.text += ch;
              else curLine.push({ text: ch, bold: isBoldRun });
              lineW += chW;
            }
          }
          return lines;
        });
        const maxLines = Math.max(1, ...wrappedCols.map((lines) => lines.length));
        const rowH = maxLines * 30 + (hasHead ? 14 : 8);
        if (cursorY + rowH > maxY) startNewPage();
        if (hasHead) {
          ctx.fillStyle = isHeaderRow ? "#f3f4f6" : "#ffffff";
          ctx.fillRect(padX, cursorY, contentWidth, rowH);
          ctx.strokeStyle = "#9ca3af";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(padX, cursorY, contentWidth, rowH);
        }
        ctx.fillStyle = "#111827";
        wrappedCols.forEach((lines, cIdx) => {
          const baseX = colOffsets[cIdx] + (hasHead ? 9 : 0);
          lines.forEach((segs, lIdx) => {
            let drawX = baseX;
            const drawY = cursorY + 26 + lIdx * 30;
            for (const seg of segs) {
              ctx.font = `${seg.bold ? "700" : "400"} 22px ${fontFamily}`;
              ctx.fillText(seg.text, drawX, drawY);
              drawX += ctx.measureText(seg.text).width;
            }
          });
        });
        cursorY += rowH;
      }
      cursorY += 12;
      continue;
    }

    const fontFamily = '"Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
    const fontSize =
      blk.kind === "title" ? 36 : blk.kind === "heading" ? 28 : blk.kind === "subheading" ? 25 : blk.kind === "subtitle" ? 23 : 24;
    const baseBold = blk.kind === "title" || blk.kind === "heading" || blk.kind === "subheading" || Boolean(blk.bold);
    const indentPx = blk.indentPx ? Math.round(blk.indentPx * 1.4) : 0;
    const lineH = Math.round(fontSize * 1.42);
    const plainText = parseInlineRuns(blk.text).map((r) => r.text).join("");
    const boldWordSet = new Set(
      parseInlineRuns(blk.text)
        .filter((r) => r.bold)
        .flatMap((r) => r.text.split(/\s+/))
        .filter(Boolean)
    );

    ctx.font = `${baseBold ? "700" : "400"} ${fontSize}px ${fontFamily}`;
    const wrapped = wrapCanvasText(ctx, plainText, contentWidth - indentPx);

    for (const line of wrapped) {
      if (cursorY + lineH > maxY) startNewPage();
      const lineW = ctx.measureText(line).width;
      let drawX =
        blk.kind === "title"
          ? Math.max(padX, (cardW - lineW) / 2)
          : padX + indentPx;
      ctx.fillStyle = blk.kind === "subtitle" ? "#4b5563" : "#111827";
      const tokens = line.split(/(\s+)/);
      for (const tok of tokens) {
        if (!tok) continue;
        const cleanTok = tok.replace(/^[,.;:()[\]]+|[,.;:()[\]]+$/g, "");
        const isBold = baseBold || (cleanTok && boldWordSet.has(cleanTok));
        ctx.font = `${isBold ? "700" : "400"} ${fontSize}px ${fontFamily}`;
        ctx.fillText(tok, drawX, cursorY + fontSize);
        drawX += ctx.measureText(tok).width;
      }
      cursorY += lineH;
    }
    cursorY += blk.kind === "title" ? 14 : blk.kind === "heading" ? 10 : blk.kind === "subheading" ? 6 : 6;
  }

  const footerStr = spec.includeFooter
    ? formatIdentityFooter(uiLang, getAppIdentity(options.appMeta || null))
    : "";
  const totalPages = pages.length;
  const results = [];

  for (let i = 0; i < pages.length; i += 1) {
    const pageCanvas = pages[i];
    const pCtx = pageCanvas.getContext("2d");
    pCtx.strokeStyle = "#d1d5db";
    pCtx.lineWidth = 1.5;
    pCtx.beginPath();
    pCtx.moveTo(padX, cardH - footerHeight);
    pCtx.lineTo(cardW - padX, cardH - footerHeight);
    pCtx.stroke();

    pCtx.font = '500 20px "Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
    pCtx.fillStyle = "#4b5563";
    if (footerStr) {
      pCtx.fillText(footerStr, padX, cardH - 28);
    }
    const pageLabel = t("exports.pngCardProgress", { current: i + 1, total: totalPages }, uiLang);
    const labelW = pCtx.measureText(pageLabel).width;
    pCtx.fillText(pageLabel, cardW - padX - labelW, cardH - 28);

    const blob = await new Promise((resolve) => pageCanvas.toBlob(resolve, "image/png"));
    results.push({
      blob,
      dataUrl: pageCanvas.toDataURL("image/png"),
      filename: buildExportFilename(docType, payload, "png", {
        ...options,
        pageNumber: i + 1,
        totalPages
      }),
      pageNumber: i + 1,
      totalPages
    });
  }

  return results;
}

function slugifyFilenamePart(value, fallback = "item") {
  const slug = String(value ?? "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || fallback;
}

function padTwo(num) {
  return String(Math.max(1, Number(num) || 1)).padStart(2, "0");
}

function getLocalDateStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getSharedLessonPrefix(lessons) {
  const ids = lessons
    .map((l) => slugifyFilenamePart(l?.meta?.id || l?.id || l?.meta?.lessonTitle, ""))
    .filter(Boolean);
  if (!ids.length) return "study-hub";
  if (ids.length === 1) return ids[0];

  const splitParts = ids.map((id) => id.split("-"));
  const shared = [];
  for (let i = 0; i < splitParts[0].length; i += 1) {
    const token = splitParts[0][i];
    if (splitParts.every((parts) => parts[i] === token)) {
      shared.push(token);
    } else {
      break;
    }
  }
  return shared.length ? shared.join("-") : splitParts[0].slice(0, 2).join("-");
}

export function buildExportFilename(docType, payload, ext = "docx", options = {}) {
  const cleanExt = String(ext || "docx").replace(/^\./, "").toLowerCase();
  const list = Array.isArray(payload) ? payload : payload ? [payload] : [];
  const firstLesson = list[0] || payload?.lesson || (Array.isArray(payload?.lessons) ? payload.lessons[0] : null);
  const customTitleSlug = slugifyFilenamePart(options.customDocTitle || "", "");
  const setCode = slugifyFilenamePart(payload?.shuffleCode || options.shuffleCode || "", "");

  let stem = "";
  if (customTitleSlug) {
    stem = setCode ? `${customTitleSlug}-套卷-${setCode}` : customTitleSlug;
  } else {
    const singleId = slugifyFilenamePart(
      payload?.lessonId || firstLesson?.meta?.id || firstLesson?.id || firstLesson?.meta?.lessonTitle,
      "lesson"
    );
    const setPart = setCode ? `-set-${setCode}` : "";
    stem = `${singleId}-study-guide`;
    if (docType === "study-guide-packet" || ((docType === "study-guide-single" || docType === "study-guide-packet") && list.length > 1)) {
      stem = `${getSharedLessonPrefix(list)}-packet-${list.length}-lessons-study-guide`;
    } else if (docType === "textbook-qa-key") {
      stem = `${singleId}-qa-key`;
    } else if (docType === "blank-quiz") {
      stem = `${singleId}-quiz${setPart}`;
    } else if (docType === "matching-answer-key") {
      stem = `${singleId}-answer-key${setPart}`;
    } else if (docType === "score-report") {
      const learnerSlug = slugifyFilenamePart(payload?.learnerNickname || options.learnerNickname, "learner");
      stem = `${singleId}-score-report-${learnerSlug}${setPart}-${getLocalDateStamp()}`;
    }
  }

  if (options.pageNumber && options.totalPages) {
    stem += `-p${padTwo(options.pageNumber)}-of-${padTwo(options.totalPages)}`;
  }
  return `${stem}.${cleanExt}`;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareOrDownloadPngCards(cards, shareTitle = "Study Hub") {
  const files = cards.map((c) => new File([c.blob], c.filename, { type: "image/png" }));
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files })
  ) {
    try {
      await navigator.share({ title: shareTitle, files });
      return { shared: true };
    } catch (err) {
      if (err && err.name === "AbortError") {
        return { shared: false, cancelled: true };
      }
    }
  }
  for (const card of cards) {
    downloadBlob(card.blob, card.filename);
  }
  return { shared: false, downloaded: true };
}

export function triggerPrintExport(options = {}) {
  const spec = resolveExportPageSpec(options);
  applyDynamicPrintPageRule(spec);
  if (typeof window !== "undefined" && typeof window.print === "function") {
    const titleEl = typeof document !== "undefined" ? document.querySelector("title") : null;
    const prevTitle = titleEl ? titleEl.textContent : "";
    if (titleEl && options.docType) {
      const pdfName = buildExportFilename(options.docType, options.payload || {}, "pdf", options);
      titleEl.textContent = pdfName.replace(/\.pdf$/i, "");
      document.title = titleEl.textContent;
    }
    const restoreTitle = () => {
      if (titleEl && prevTitle) {
        titleEl.textContent = prevTitle;
        document.title = prevTitle;
      }
      window.removeEventListener("afterprint", restoreTitle);
    };
    window.addEventListener("afterprint", restoreTitle);
    window.print();
    setTimeout(restoreTitle, 3000);
  }
}
