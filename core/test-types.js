/**
 * Built-In & Admin-Defined Custom Test Type Registry
 * Maps every test type to a reusable answer pattern and print layout.
 */

export const BUILTIN_TEST_TYPES = Object.freeze([
  {
    id: "multiple-choice",
    isBuiltIn: true,
    pattern: "single-choice",
    printLayout: "choices-grid",
    labels: {
      en: "Multiple Choice",
      "zh-Hans": "选择题 (Multiple Choice)",
      "zh-Hant": "選擇題 (Multiple Choice)"
    },
    aliases: ["mc", "mcq", "multiple choice", "single-choice"]
  },
  {
    id: "true-false",
    isBuiltIn: true,
    pattern: "binary-choice",
    printLayout: "standard-line",
    labels: {
      en: "True or False",
      "zh-Hans": "True or False",
      "zh-Hant": "True or False"
    },
    aliases: ["tf", "t/f", "true or false", "true-or-false"]
  },
  {
    id: "modified-true-false",
    isBuiltIn: true,
    pattern: "binary-correction",
    printLayout: "standard-line",
    labels: {
      en: "Modified True or False",
      "zh-Hans": "Modified True or False",
      "zh-Hant": "Modified True or False"
    },
    aliases: ["mtf", "modified true or false", "modified-true-or-false"]
  },
  {
    id: "identification",
    isBuiltIn: true,
    pattern: "short-typed",
    printLayout: "standard-line",
    labels: {
      en: "Identification",
      "zh-Hans": "填空 / 认读简答 (Identification)",
      "zh-Hant": "填空 / 認讀簡答 (Identification)"
    },
    aliases: ["id", "ident", "short-answer", "identification"]
  },
  {
    id: "matching",
    isBuiltIn: true,
    pattern: "pair-matching",
    printLayout: "matching-columns",
    labels: {
      en: "Matching Type",
      "zh-Hans": "配对题 (Matching Type)",
      "zh-Hant": "配對題 (Matching Type)"
    },
    aliases: ["match", "matching type", "matching-type"]
  },
  {
    id: "fill-in-blanks",
    isBuiltIn: true,
    pattern: "short-typed",
    printLayout: "standard-line",
    labels: {
      en: "Fill in the Blanks",
      "zh-Hans": "完形 / 选词填空",
      "zh-Hant": "克漏字 / 選詞填空"
    },
    aliases: ["fill", "fill-in-the-blanks", "fill in the blanks", "cloze"]
  },
  {
    id: "short-essay",
    isBuiltIn: true,
    pattern: "open-ended",
    printLayout: "boxed-writing",
    labels: {
      en: "Short Sentence / Essay",
      "zh-Hans": "短句 / 简答题（家长批改）",
      "zh-Hant": "短句 / 簡答題（家長批改）"
    },
    aliases: ["essay", "short sentence", "short-sentence", "open-ended"]
  }
]);

export const VALID_ANSWER_PATTERNS = Object.freeze([
  "single-choice",
  "binary-choice",
  "binary-correction",
  "short-typed",
  "pair-matching",
  "ordered-sequence",
  "open-ended"
]);

export const VALID_PRINT_LAYOUTS = Object.freeze([
  "standard-line",
  "choices-grid",
  "matching-columns",
  "boxed-writing",
  "tian-zi-ge"
]);

export function sanitizeCustomType(raw) {
  const slug = String(raw?.id || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const pattern = VALID_ANSWER_PATTERNS.includes(raw?.pattern) ? raw.pattern : "short-typed";
  const printLayout = VALID_PRINT_LAYOUTS.includes(raw?.printLayout)
    ? raw.printLayout
    : "standard-line";
  const enLabel = String(raw?.labels?.en || raw?.name || slug).trim() || slug;
  const zhHansLabel = String(raw?.labels?.["zh-Hans"] || "").trim() || enLabel;
  const zhHantLabel = String(raw?.labels?.["zh-Hant"] || "").trim() || enLabel;

  return {
    id: slug,
    isBuiltIn: false,
    archived: Boolean(raw?.archived),
    pattern,
    printLayout,
    labels: {
      en: enLabel,
      "zh-Hans": zhHansLabel,
      "zh-Hant": zhHantLabel
    },
    aliases: Array.isArray(raw?.aliases)
      ? raw.aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
      : []
  };
}

export function buildTypeRegistry(customTypes = []) {
  const sanitizedCustom = Array.isArray(customTypes)
    ? customTypes.map(sanitizeCustomType).filter((ct) => Boolean(ct.id))
    : [];
  return [...BUILTIN_TEST_TYPES, ...sanitizedCustom];
}

export function resolveTestType(rawType, customTypes = []) {
  const needle = String(rawType || "").trim().toLowerCase();
  const registry = buildTypeRegistry(customTypes);
  const exact = registry.find(
    (entry) =>
      entry.id === needle ||
      entry.aliases.includes(needle) ||
      entry.labels.en.toLowerCase() === needle
  );
  if (exact) return exact;

  // Fallback to Identification if unknown
  return BUILTIN_TEST_TYPES[3];
}

export function getTestTypeDisplayName(typeId, uiLang = "en", customTypes = []) {
  const entry = resolveTestType(typeId, customTypes);
  return entry.labels[uiLang] || entry.labels.en || entry.id;
}
