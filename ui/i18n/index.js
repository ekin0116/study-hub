/**
 * UI Tweaking File (3): UI Language Resolver & Sticky Override Controller
 * Supports: "system" (Follow System Language) + sticky manual overrides ("en", "zh-Hans", "zh-Hant")
 */

import { EN_DICT } from "./en.js";
import { ZH_HANS_DICT } from "./zh-Hans.js";
import { ZH_HANT_DICT } from "./zh-Hant.js";

const UI_LANGUAGE_PREF_KEY = "studyhub.device.uiLanguagePref.v1";

export const UI_DICTIONARIES = Object.freeze({
  en: EN_DICT,
  "zh-Hans": ZH_HANS_DICT,
  "zh-Hant": ZH_HANT_DICT
});

/**
 * Resolves a browser locale tag into "en", "zh-Hans", or "zh-Hant".
 * @param {string} [locale]
 * @returns {"en" | "zh-Hans" | "zh-Hant"}
 */
export function resolveSystemUiLanguage(locale = "") {
  const candidates = [];
  if (locale) candidates.push(locale);
  if (typeof navigator !== "undefined") {
    if (Array.isArray(navigator.languages)) {
      candidates.push(...navigator.languages);
    }
    if (navigator.language) {
      candidates.push(navigator.language);
    }
  }

  for (const raw of candidates) {
    const tag = String(raw || "").trim().toLowerCase();
    if (!tag) continue;
    if (
      tag.includes("zh-hant") ||
      tag.includes("zh-tw") ||
      tag.includes("zh-hk") ||
      tag.includes("zh-mo")
    ) {
      return "zh-Hant";
    }
    if (
      tag === "zh" ||
      tag.includes("zh-hans") ||
      tag.includes("zh-cn") ||
      tag.includes("zh-sg")
    ) {
      return "zh-Hans";
    }
    if (tag.startsWith("en")) {
      return "en";
    }
  }
  return "en";
}

/**
 * Reads the sticky device-wide UI language preference ("system" | "en" | "zh-Hans" | "zh-Hant").
 * @returns {"system" | "en" | "zh-Hans" | "zh-Hant"}
 */
export function getUiLanguagePreference() {
  try {
    const saved = localStorage.getItem(UI_LANGUAGE_PREF_KEY);
    if (saved === "system" || saved === "en" || saved === "zh-Hans" || saved === "zh-Hant") {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return "system";
}

/**
 * Saves the sticky device-wide UI language preference.
 * @param {"system" | "en" | "zh-Hans" | "zh-Hant"} pref
 * @returns {"en" | "zh-Hans" | "zh-Hant"} The active resolved language
 */
export function setUiLanguagePreference(pref) {
  const normalized =
    pref === "en" || pref === "zh-Hans" || pref === "zh-Hant" ? pref : "system";
  try {
    localStorage.setItem(UI_LANGUAGE_PREF_KEY, normalized);
  } catch {
    // Ignore storage errors
  }
  const active = getActiveUiLanguage();
  applyDocumentLangAttribute(active);
  return active;
}

/**
 * Returns the active resolved UI language ("en" | "zh-Hans" | "zh-Hant").
 * @returns {"en" | "zh-Hans" | "zh-Hant"}
 */
export function getActiveUiLanguage() {
  const pref = getUiLanguagePreference();
  if (pref === "system") {
    return resolveSystemUiLanguage();
  }
  return pref;
}

/**
 * Updates the HTML root lang attribute for proper font rendering and accessibility.
 * @param {"en" | "zh-Hans" | "zh-Hant"} [lang]
 */
export function applyDocumentLangAttribute(lang = getActiveUiLanguage()) {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.setAttribute("lang", lang);
  }
}

/**
 * Looks up a dotted translation path (e.g. "report.title") and interpolates {tokens}.
 * Falls back cleanly to English if a key is missing.
 * @param {string} keyPath
 * @param {Record<string, string | number>} [params]
 * @param {"en" | "zh-Hans" | "zh-Hant"} [lang]
 * @returns {string}
 */
export function t(keyPath, params = {}, lang = getActiveUiLanguage()) {
  const dict = UI_DICTIONARIES[lang] || EN_DICT;
  const parts = String(keyPath || "").split(".");

  let value = dict;
  for (const part of parts) {
    if (value && typeof value === "object" && part in value) {
      value = value[part];
    } else {
      value = undefined;
      break;
    }
  }

  if (typeof value !== "string") {
    let fallback = EN_DICT;
    for (const part of parts) {
      if (fallback && typeof fallback === "object" && part in fallback) {
        fallback = fallback[part];
      } else {
        fallback = keyPath;
        break;
      }
    }
    value = typeof fallback === "string" ? fallback : keyPath;
  }

  return value.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token) => {
    return token in params ? String(params[token]) : match;
  });
}
