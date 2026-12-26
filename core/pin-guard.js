/**
 * Local 4-Digit Parent PIN Guard (Per Device)
 * Protects: Answer Key exports, Parent Override (Mark Correct), and Learner Profile management.
 */

import { PARENT_PIN_KEY } from "./storage.js";

let sessionUnlocked = false;

export function isValidFourDigitPin(pin) {
  return /^\d{4}$/.test(String(pin || "").trim());
}

export function hasParentPinConfigured() {
  try {
    return Boolean(localStorage.getItem(PARENT_PIN_KEY));
  } catch {
    return false;
  }
}

export function isParentPinUnlocked() {
  return sessionUnlocked;
}

export function lockParentPinSession() {
  sessionUnlocked = false;
}

async function hashPin(pin) {
  const salted = `studyhub-v0.5.0-pin::${String(pin).trim()}`;
  if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
    const bytes = new TextEncoder().encode(salted);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Deterministic fallback hash if SubtleCrypto is unavailable on non-HTTPS local preview
  let h1 = 0x811c9dc5;
  for (let i = 0; i < salted.length; i += 1) {
    h1 ^= salted.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fnv1a-${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

export async function setParentPin(pin) {
  const clean = String(pin || "").trim();
  if (!isValidFourDigitPin(clean)) {
    throw new Error("PIN must be exactly 4 digits.");
  }
  const hashed = await hashPin(clean);
  localStorage.setItem(PARENT_PIN_KEY, hashed);
  sessionUnlocked = true;
  return true;
}

export async function verifyParentPin(pin) {
  const clean = String(pin || "").trim();
  if (!isValidFourDigitPin(clean)) return false;
  const stored = localStorage.getItem(PARENT_PIN_KEY);
  if (!stored) return false;
  const candidate = await hashPin(clean);
  const ok = candidate === stored;
  if (ok) {
    sessionUnlocked = true;
  }
  return ok;
}
