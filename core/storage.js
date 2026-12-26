/**
 * Core Storage & Device Preferences
 * Strictly separates Student/Device keys from Private Admin GitHub Token keys.
 * Student page code must never import or call the Admin token helpers.
 */

export const DEVICE_PREF_KEY = "studyhub.device.preferences.v1";
export const PROFILES_STORE_KEY = "studyhub.student.profiles.v1";
export const ACTIVE_PROFILE_KEY = "studyhub.student.activeProfileId.v1";
export const PARENT_PIN_KEY = "studyhub.device.parentPinHash.v1";

// Private Admin-only keys (never accessed by Student page)
const ADMIN_GITHUB_CONFIG_KEY = "studyhub.admin.githubConnection.v1";

export const DEFAULT_DEVICE_PREFERENCES = Object.freeze({
  theme: "system", // "system" | "light" | "dark" | "warm"
  paperSize: "folio", // "folio" | "a4" | "letter" | "custom"
  customWidthMm: 215.9,
  customHeightMm: 330.2,
  orientation: "portrait", // "portrait" | "landscape"
  marginPreset: "moderate", // "moderate" | "normal" | "narrow"
  includeExportFooter: true
});

export function readJsonStorage(key, fallbackValue) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallbackValue;
    return JSON.parse(raw);
  } catch {
    return fallbackValue;
  }
}

export function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function getDevicePreferences() {
  const saved = readJsonStorage(DEVICE_PREF_KEY, {});
  return {
    ...DEFAULT_DEVICE_PREFERENCES,
    ...(saved && typeof saved === "object" ? saved : {})
  };
}

export function updateDevicePreferences(patch) {
  const next = {
    ...getDevicePreferences(),
    ...(patch && typeof patch === "object" ? patch : {})
  };
  writeJsonStorage(DEVICE_PREF_KEY, next);
  return next;
}

export function applyThemePreference(theme = getDevicePreferences().theme) {
  const valid =
    theme === "light" || theme === "dark" || theme === "warm" ? theme : "system";
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.setAttribute("data-theme", valid);
  }
  return valid;
}

/* ============================================================================
 * Admin-Only Private Storage (Used exclusively by admin/admin-app.js)
 * ========================================================================== */

export function getAdminGithubConfig() {
  const saved = readJsonStorage(ADMIN_GITHUB_CONFIG_KEY, null);
  if (!saved || typeof saved !== "object") {
    return { owner: "", repo: "", branch: "main", token: "" };
  }
  return {
    owner: String(saved.owner || "").trim(),
    repo: String(saved.repo || "").trim(),
    branch: String(saved.branch || "main").trim() || "main",
    token: String(saved.token || "").trim()
  };
}

export function saveAdminGithubConfig(config) {
  const clean = {
    owner: String(config?.owner || "").trim(),
    repo: String(config?.repo || "").trim(),
    branch: String(config?.branch || "main").trim() || "main",
    token: String(config?.token || "").trim()
  };
  writeJsonStorage(ADMIN_GITHUB_CONFIG_KEY, clean);
  return clean;
}

export function clearAdminGithubToken() {
  const current = getAdminGithubConfig();
  return saveAdminGithubConfig({ ...current, token: "" });
}
