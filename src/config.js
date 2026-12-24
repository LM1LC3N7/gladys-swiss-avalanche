// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized.
// Pure.
// -----------------------------------------------------------------------------

import { LANGUAGES, MAX_PLACES, MINUTE, POLL_MINUTES } from './constants.js';

// Defaults: they MUST match the `default` values of the manifest.
export const DEFAULTS = {
  language: 'en',
  poll_minutes: POLL_MINUTES.default,
};

/** Letters (any script), digits, spaces, hyphens, apostrophes, dots, parentheses. */
const ENTRY = /^[\p{L}\p{N} .'’()-]{1,60}$/u;

/**
 * The typed regions: codes (CH-1234) or names, separated by commas,
 * semicolons or lines; duplicates removed; at most MAX_PLACES. An entry with
 * other characters is set aside (shown in the status).
 */
export function parseRegions(value) {
  const seen = new Set();
  const list = [];
  const invalid = [];
  for (const entry of String(value ?? '').split(/[,;\n]/)) {
    const text = entry.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    if (!ENTRY.test(text)) {
      if (invalid.length < 3) invalid.push(text.slice(0, 30).replace(/[^\p{L}\p{N} ]/gu, '?'));
      continue;
    }
    const key = text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(text);
    }
  }
  return {
    regions: list.slice(0, MAX_PLACES),
    dropped: Math.max(0, list.length - MAX_PLACES),
    invalid,
  };
}

const integer = (value, fallback, min, max) => {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean') {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

export function normalizeConfig(raw = {}) {
  const language = String(raw?.language ?? DEFAULTS.language).toLowerCase();
  const minutes = integer(
    raw?.poll_minutes,
    DEFAULTS.poll_minutes,
    POLL_MINUTES.min,
    POLL_MINUTES.max,
  );
  return {
    ...parseRegions(raw?.regions),
    language: LANGUAGES.includes(language) ? language : DEFAULTS.language,
    pollMs: minutes * MINUTE,
  };
}
