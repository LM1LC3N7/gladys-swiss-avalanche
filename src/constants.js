// -----------------------------------------------------------------------------
// Manifest keys, API constants, limits and timings.
//
// The data: the avalanche bulletin of the WSL Institute for Snow and
// Avalanche Research SLF, https://aws.slf.ch/api/bulletin/caaml/, open, read
// without a key nor an account, licensed under CC BY 4.0: the source is named
// wherever the data is shown, with the link to the official bulletin.
// One answer holds the whole country (~2 MB, 80 KB compressed).
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The version of this integration, read from package.json (never written by hand here). */
export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

export const USER_AGENT = `gladys-swiss-avalanche/${VERSION} (+https://github.com/LM1LC3N7/gladys-swiss-avalanche)`;

/** The bulletin in force, in one language, as CAAML v5 in JSON. */
export const bulletinUrl = (language) =>
  `https://aws.slf.ch/api/bulletin/caaml/v5/${language}/json`;

/** The languages of the SLF. */
export const LANGUAGES = ['en', 'fr', 'de', 'it'];

/** The official bulletin, per language. */
export const OFFICIAL_LINKS = {
  en: 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation/',
  fr: 'https://www.slf.ch/fr/bulletin-davalanches-et-situation-nivologique/',
  de: 'https://www.slf.ch/de/lawinenbulletin-und-schneesituation/',
  it: 'https://www.slf.ch/it/bollettino-valanghe-e-situazione-nivologica/',
};
export const linkOf = (language) => OFFICIAL_LINKS[language] ?? OFFICIAL_LINKS.en;

/** The source, word for word (CC BY 4.0). */
export const ATTRIBUTION = 'WSL Institute for Snow and Avalanche Research SLF';

/** Danger levels of the European scale, by their CAAML value. */
export const LEVELS = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };

/** The state of an unknown level: never 0, that a reader could take for "no danger". */
export const UNKNOWN_LEVEL = -1;

/** Regions typed in the configuration, at most. */
export const MAX_PLACES = 10;

/** The SLF publishes once a day, twice in tense times. */
export const POLL_MINUTES = { default: 60, min: 30, max: 120 };

export const TIMINGS = {
  requestTimeout: 30 * SECOND,
  /** /data unreadable: read again after this long; the wait for it, at most. */
  storeRetry: 10 * SECOND,
  stopSave: 2 * SECOND,
  /** A save not done after this long counts as failed (it goes on behind). */
  saveWait: 5 * SECOND,
  /** getConfig() failing: tried again after these waits (the last one repeats). */
  configRetry: [5 * SECOND, 10 * SECOND, 30 * SECOND, 60 * SECOND, 5 * MINUTE],
  /** A pause after a 429 or a 5xx: from the first, doubled, bounded. */
  pauseMin: MINUTE,
  pauseMax: 6 * HOUR,
  /**
   * After a failed read, or an answer with no current bulletin for a region
   * followed: read again after these waits, then every interval.
   */
  retry: [5 * MINUTE, 15 * MINUTE, 30 * MINUTE],
  /**
   * After a restart, the bulletin of /data is shown this long at most without
   * an answer of the SLF: a little more than the first wait above.
   */
  unconfirmedMax: 6 * MINUTE,
  /** The wall clock ahead of the monotonic one by more than this: time passed (sleep, clock set). */
  clockJump: 5 * SECOND,
  /** States re-sent unchanged after this long. */
  stateHeartbeat: 60 * MINUTE,
  flushInterval: 1 * SECOND,
  /** The test button answers the same thing during this long. */
  testGap: 30 * SECOND,
  /** A button waits for the reading it started this long at most. */
  buttonWait: 25 * SECOND,
  /** A scene event that failed is tried again after this long at least. */
  eventRetry: 1 * MINUTE,
  eventRetryMax: 30 * MINUTE,
  /** A bulletin not confirmed by a good read for this long, at least, is unknown. */
  staleMin: 3 * HOUR,
  /**
   * A cycle is moved (later or sooner) to fall this long after the end of a
   * bulletin or its announced update: between the two, drawn once per run,
   * so that every home does not ask at the same second.
   */
  publishDelayMin: 1 * MINUTE,
  publishDelayMax: 4 * MINUTE,
  /** What is shown is evaluated again this often at least, and never sooner than `evalGap`. */
  evalMax: 1 * MINUTE,
  evalGap: 1 * SECOND,
};

export const LIMITS = {
  /** The bulletin of the whole country, DECOMPRESSED (2.1 MB seen on 2026-12-24). */
  bulletinBytes: 12 * 1024 * 1024,
  /** Gladys: 100 states per request, 300 per minute. */
  statesPerRequest: 100,
  statesPerMinute: 300,
  /** The text feature: whole parts only, then the link. */
  stateText: 16_000,
  /** A scene event string (Gladys: 1000 characters). */
  eventText: 1000,
  /** The scene action output (Gladys: 10,000 characters in all). */
  actionText: 9000,
  /** A widget card description (Gladys: 2000 characters), and the cards of a list. */
  cardText: 2000,
  cards: 8,
  /** One part of a bulletin; a longer one is replaced by the link, never cut. */
  part: 12_000,
  /** Bulletins in an answer, regions known, parts of one bulletin. */
  bulletins: 1000,
  regions: 1000,
  parts: 60,
};

/** Manifest keys (forever: stored in user scenes and dashboards). */
export const ACTIONS = { TEST: 'test_connection', SEARCH: 'search_region' };
export const SCENE_ACTIONS = { BULLETIN: 'get_bulletin' };
export const SCENE_TRIGGERS = { LEVEL: 'danger_level_reached' };
export const WIDGETS = { BULLETIN: 'bulletin' };
