/**
 * UI Tweaking File (1): App Identity & Footer
 * Author Name: Jayson Chua
 * Version: 0.5.0
 * Rule: Never store, generate, or display any GitHub username anywhere
 * in the footer, About popup, or exported documents.
 */

export const DEFAULT_APP_IDENTITY = Object.freeze({
  appName: "Study Hub",
  authorName: "Jayson Chua",
  version: "0.5.0",
  defaultIncludeExportFooter: true
});

const APP_IDENTITY_CACHE_KEY = "studyhub.device.identityOverride.v1";

/**
 * Strips any accidental @handle or github.com URL from identity strings.
 * @param {string} value
 * @returns {string}
 */
export function sanitizeIdentityValue(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/https?:\/\/(www\.)?github\.com\/[^\s]+/gi, "")
    .replace(/@[a-zA-Z0-9-]+/g, "")
    .trim();
}

/**
 * Loads active app identity (defaults to Jayson Chua · 0.5.0, or synced library metadata if valid).
 * @param {Partial<{appName: string, authorName: string, version: string}> | null} [remoteMeta]
 * @returns {{appName: string, authorName: string, version: string}}
 */
export function getAppIdentity(remoteMeta = null) {
  let stored = null;
  try {
    const raw = localStorage.getItem(APP_IDENTITY_CACHE_KEY);
    if (raw) stored = JSON.parse(raw);
  } catch {
    stored = null;
  }

  const source = remoteMeta || stored || {};
  const cleanName = sanitizeIdentityValue(source.appName) || DEFAULT_APP_IDENTITY.appName;
  const cleanAuthor = sanitizeIdentityValue(source.authorName) || DEFAULT_APP_IDENTITY.authorName;
  const cleanVersion = sanitizeIdentityValue(source.version) || DEFAULT_APP_IDENTITY.version;

  return {
    appName: cleanName,
    authorName: cleanAuthor,
    version: cleanVersion
  };
}

/**
 * Caches sanitized identity metadata locally on the device after loading library/app-meta.json.
 * @param {{appName?: string, authorName?: string, version?: string}} meta
 */
export function cacheAppIdentity(meta) {
  const sanitized = {
    appName: sanitizeIdentityValue(meta?.appName) || DEFAULT_APP_IDENTITY.appName,
    authorName: sanitizeIdentityValue(meta?.authorName) || DEFAULT_APP_IDENTITY.authorName,
    version: sanitizeIdentityValue(meta?.version) || DEFAULT_APP_IDENTITY.version
  };
  try {
    localStorage.setItem(APP_IDENTITY_CACHE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return sanitized;
}

/**
 * Returns the exact localized footer attribution string:
 * - English: By Jayson Chua · v0.5.0
 * - Simplified / Traditional Chinese: 作者：Jayson Chua · v0.5.0
 * @param {"en" | "zh-Hans" | "zh-Hant"} lang
 * @param {{authorName: string, version: string}} [identity]
 * @returns {string}
 */
export function formatIdentityFooter(lang, identity = getAppIdentity()) {
  const appName = sanitizeIdentityValue(identity?.appName) || DEFAULT_APP_IDENTITY.appName;
  const author = sanitizeIdentityValue(identity?.authorName) || DEFAULT_APP_IDENTITY.authorName;
  const version = sanitizeIdentityValue(identity?.version) || DEFAULT_APP_IDENTITY.version;

  if (lang === "zh-Hans" || lang === "zh-Hant") {
    return `作者：${author} · ${appName} v${version}`;
  }
  return `By ${author} · ${appName} v${version}`;
}

/**
 * Returns the full title + version badge string for headers and About dialogs.
 * @param {{appName: string, version: string}} [identity]
 * @returns {string}
 */
export function formatAppTitleWithVersion(identity = getAppIdentity()) {
  const name = sanitizeIdentityValue(identity?.appName) || DEFAULT_APP_IDENTITY.appName;
  const version = sanitizeIdentityValue(identity?.version) || DEFAULT_APP_IDENTITY.version;
  return `${name} · v${version}`;
}
