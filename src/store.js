// -----------------------------------------------------------------------------
// What /data keeps across restarts (/data/swiss-avalanche.json, mode 0600):
// the pause after a 429 or a 5xx; when each language was last asked and how
// many reads failed in a row (a restart does not get round them); the names of
// the regions; the last bulletin of the regions followed or offered, with the
// time it was read (shown only while it is in force); the scene events still to send (outbox) and those already sent.
// No secret: the API is open. Written through a temporary file (fsync), a
// rename and an fsync of the directory, one save after the other. A missing file is empty;
// a file that cannot be read (EACCES, EIO, EISDIR, too large) is NOT empty:
// never overwritten; one that does not parse is moved aside to `.bad` first.
// -----------------------------------------------------------------------------

import { open, readFile, rename, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LANGUAGES, LIMITS, SCENE_TRIGGERS, TIMINGS } from './constants.js';
import { REGION_ID } from './model.js';

const MAX_BYTES = 1024 * 1024;

export class StoreUnreadable extends Error {
  constructor(reason) {
    super(`/data unreadable (${reason})`);
    this.name = 'StoreUnreadable';
  }
}

export class FileStore {
  constructor({
    dir = process.env.DATA_DIR || '/data',
    name = 'swiss-avalanche.json',
    fs = { open, readFile, rename, stat },
  } = {}) {
    this.path = join(dir, name);
    this.fs = fs; // injected by the tests (the fsync calls are counted there)
    this.queue = Promise.resolve();
  }

  /** The saved object; {} when the file does not exist; throws when it cannot be read. */
  async load() {
    let text;
    try {
      // The size first: a huge file is never read into memory.
      const info = await this.fs.stat(this.path);
      if (info.isDirectory?.()) throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' });
      if (!(info.size <= MAX_BYTES)) throw new StoreUnreadable('too large');
      text = await this.fs.readFile(this.path, 'utf8');
    } catch (err) {
      if (err instanceof StoreUnreadable) throw err;
      if (err?.code === 'ENOENT') return {};
      throw new StoreUnreadable(err?.code ?? 'error');
    }
    // Grown between the two calls: still bounded.
    if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new StoreUnreadable('too large');
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      // A torn or foreign file: set aside as `.bad` (kept for a look), never
      // overwritten in place; when it cannot be moved, it is unreadable.
      await this.setAside();
      return {};
    }
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    // Valid JSON but not ours (an array, a number): set aside like a torn file.
    await this.setAside();
    return {};
  }

  /** Moves the file to `.bad`; when it cannot be moved, it is unreadable. */
  async setAside() {
    try {
      await this.fs.rename(this.path, `${this.path}.bad`);
    } catch (err) {
      throw new StoreUnreadable(err?.code ?? 'unparsable');
    }
  }

  /** Saves after the previous save (the last one always lands last). */
  save(data) {
    const write = async () => {
      const tmp = `${this.path}.tmp`;
      const handle = await this.fs.open(tmp, 'w', 0o600);
      try {
        await handle.writeFile(JSON.stringify(data), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await this.fs.rename(tmp, this.path);
      // The rename itself reaches the disk only with the directory.
      const dir = await this.fs.open(dirname(this.path), 'r');
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    };
    const job = this.queue.then(write, write);
    this.queue = job.catch(() => {});
    return job;
  }

  flush() {
    return this.queue;
  }
}

/** The same in memory (tests): `unreadable`, `hang`, `failSave`, `hangSave` simulate a bad volume. */
export function createMemoryStore(initial = {}) {
  const store = {
    data: structuredClone(initial),
    saves: 0,
    loads: 0,
    unreadable: false,
    hang: false,
    failSave: false,
    hangSave: false,
    async load() {
      store.loads += 1;
      if (store.hang) return new Promise(() => {});
      if (store.unreadable) throw new StoreUnreadable('EIO');
      return structuredClone(store.data);
    },
    async save(next) {
      if (store.hangSave) return new Promise(() => {});
      if (store.failSave) throw new Error('EROFS');
      store.saves += 1;
      store.data = structuredClone(next);
      return undefined;
    },
    flush: async () => {},
  };
  return store;
}

// --- The state, repaired -------------------------------------------------------

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A scene event: "CH-1234|<validTo ms>|<mark>". */
const FIRED_KEY = /^CH-\d{1,6}\|\d{1,15}\|[2-5]$/;
const MAX_REGIONS = 200;

/** A wall time read back from /data: never in the future (a clock set back since). */
const past = (value, now) => (finite(value) && value > 0 ? Math.min(value, now) : null);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f]/;
const text = (v, max) => (typeof v === 'string' && v.length <= max && !CONTROL.test(v) ? v : null);

const REASONS = ['not_rated', 'no_snow', 'unreadable'];

/** A saved bulletin, or null: one field out of shape and none of it is shown. */
function bulletinOf(raw) {
  if (!isObject(raw) || !LANGUAGES.includes(raw.lang)) return null;
  if (!finite(raw.validFrom) || !finite(raw.validTo) || raw.validTo <= raw.validFrom) return null;
  const rated = Number.isInteger(raw.level) && raw.level >= 1 && raw.level <= 5;
  if (!rated && !(raw.level === null && REASONS.includes(raw.reason))) return null;
  if (!Array.isArray(raw.parts) || raw.parts.length > LIMITS.parts) return null;
  const parts = [];
  for (const part of raw.parts) {
    const title = text(part?.title, 1000);
    const body = part?.body === null ? null : text(part?.body, LIMITS.part);
    if (title === null || (body === null && part.body !== null)) return null;
    parts.push({ title, body });
  }
  return {
    id: text(raw.id, 100),
    lang: raw.lang,
    validFrom: raw.validFrom,
    validTo: raw.validTo,
    nextUpdate: finite(raw.nextUpdate) ? raw.nextUpdate : null,
    published: finite(raw.published) ? raw.published : null,
    unscheduled: raw.unscheduled === true,
    level: raw.level,
    reason: rated ? null : raw.reason,
    subdivision: ['minus', 'neutral', 'plus'].includes(raw.subdivision) ? raw.subdivision : null,
    parts,
  };
}

/** The last reading: only the regions of `covered` are known in it. */
function readingOf(raw, now) {
  const at = past(raw?.at, now);
  if (!isObject(raw) || at === null || !LANGUAGES.includes(raw.lang)) return null;
  if (!isObject(raw.bulletins) || !Array.isArray(raw.covered)) return null;
  const covered = new Set(raw.covered.filter((id) => REGION_ID.test(id)).slice(0, MAX_REGIONS));
  const bulletins = new Map();
  for (const id of covered) {
    if (raw.bulletins[id] === undefined) continue;
    const list = Array.isArray(raw.bulletins[id]) ? raw.bulletins[id].map(bulletinOf) : [null];
    // One of them damaged: this region is read again, not guessed.
    if (list.includes(null)) covered.delete(id);
    else bulletins.set(id, list);
  }
  return {
    at,
    serverAt: finite(raw.serverAt) && raw.serverAt > 0 ? raw.serverAt : null,
    lang: raw.lang,
    etag: text(raw.etag, 200),
    complete: false,
    covered,
    bulletins,
    unreadable: new Set((Array.isArray(raw.unreadable) ? raw.unreadable : []).filter(isId)),
    lost: Number.isInteger(raw.lost) && raw.lost > 0 ? raw.lost : 0,
    empty: raw.empty === true,
  };
}
const isId = (id) => typeof id === 'string' && REGION_ID.test(id);

/** The reading as written to /data: the regions of `keep` only, as plain objects. */
export function readingToSave(reading, keep) {
  if (!reading) return null;
  const covered = [...keep].filter((id) => reading.complete || reading.covered.has(id));
  return {
    ...reading,
    complete: false,
    covered,
    bulletins: Object.fromEntries(
      covered
        .filter((id) => reading.bulletins.has(id))
        .map((id) => [id, reading.bulletins.get(id)]),
    ),
    unreadable: covered.filter((id) => reading.unreadable.has(id)),
  };
}

const EVENT_VALUE = (v) =>
  (typeof v === 'string' && v.length <= 2000 && !CONTROL.test(v)) || finite(v);

/** A scene event of the outbox: { event: { key, data }, until, tries }; null when not one. */
function outboxOf(raw) {
  if (!isObject(raw) || !isObject(raw.event) || !isObject(raw.event.data)) return null;
  if (raw.event.key !== SCENE_TRIGGERS.LEVEL || !finite(raw.until)) return null;
  if (!Number.isInteger(raw.tries) || raw.tries < 0) return null;
  const entries = Object.entries(raw.event.data);
  if (entries.length > 20 || !entries.every(([, v]) => EVENT_VALUE(v))) return null;
  return {
    event: { key: raw.event.key, data: Object.fromEntries(entries) },
    until: raw.until,
    tries: Math.min(raw.tries, 1000),
  };
}

const entriesOf = (value, max) => Object.entries(isObject(value) ? value : {}).slice(-max);

/** The persisted state, repaired; wall dates of the future brought back to `now`. */
export function normalizeMemory(raw, now) {
  const pause = raw?.pause;
  const memory = {
    // An ended pause keeps its streak: the next failure after a restart doubles on.
    pause:
      pause && finite(pause.until) && Number.isInteger(pause.streak) && pause.streak >= 0
        ? {
            until: Math.min(pause.until, now + TIMINGS.pauseMax),
            streak: Math.min(pause.streak, 20),
          }
        : null,
    attempts: {},
    // Reads in a row without a current bulletin; past the last wait: every interval.
    retries:
      Number.isInteger(raw?.retries) && raw.retries > 0
        ? Math.min(raw.retries, TIMINGS.retry.length + 1)
        : 0,
    regions: new Map(),
    reading: readingOf(raw?.reading, now),
    outbox: {},
    fired: {},
  };
  for (const lang of LANGUAGES) {
    const at = past(raw?.attempts?.[lang], now);
    if (at !== null) memory.attempts[lang] = at;
  }
  for (const [id, name] of entriesOf(raw?.regions, LIMITS.regions)) {
    if (REGION_ID.test(id) && text(name, 80) !== null) memory.regions.set(id, name);
  }
  for (const [key, value] of entriesOf(raw?.outbox, 200)) {
    const entry = FIRED_KEY.test(key) ? outboxOf(value) : null;
    if (entry) memory.outbox[key] = entry;
  }
  for (const [key, at] of entriesOf(raw?.fired, 2000)) {
    if (FIRED_KEY.test(key) && past(at, now) !== null) memory.fired[key] = past(at, now);
  }
  return memory;
}
