// -----------------------------------------------------------------------------
// The integration: configuration, /data, the reading cycle, the devices, the
// scene trigger, the scene action, the widget and the buttons.
//
// Reading: one request holds the bulletin of the whole country. One per
// interval (60 min by default, 30 min at least), and only when a region is
// typed or followed, or a button needs it; the cycle is moved to just after the
// end of the bulletin or its announced update. Sooner in two cases only, never
// within 5 min of the last attempt: after a failed read, or a region left with
// an expired bulletin (5, 15, 30 min later, then every interval); after a
// restart, to confirm the bulletin of /data. The attempt and the count of the
// failures are saved to /data before the request: a restart, a reconnection, a
// saved configuration or a button never gets round them. The ETag is sent back:
// an unchanged bulletin costs a 304. A 429 or a 5xx pauses the readings
// (Retry-After, else 1 min doubled up to 6 h), kept in /data.
//
// What is in force is decided on the clock of the SLF (its `Date` header, moved
// on by the time elapsed: the monotonic clock, plus any jump ahead of the wall
// clock, since the first one stops while the machine sleeps). It is evaluated
// at each start or end of a bulletin and every minute, on a timer of its own: a
// reading, a save or Gladys that hangs never holds it. Expired, absent,
// unreadable, not confirmed for max(3 h, 3 intervals), or not within 6 min of a
// restart: the level is unknown (-1) and the old text is not shown.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { DEFAULTS, normalizeConfig } from './config.js';
import {
  LANGUAGES,
  LIMITS,
  SECOND,
  TIMINGS,
  USER_AGENT,
  WIDGETS,
  bulletinUrl,
} from './constants.js';
import { FEATURES, buildDevice, ids, regionOf } from './devices.js';
import {
  SlfError,
  errorReason,
  httpsTransport,
  parseDateHeader,
  parseJson,
  statusError,
} from './http.js';
import { S, both, bulletinParts, errorText, joinParts, levelName, levelState } from './i18n.js';
import {
  nextChange,
  normalizeName,
  parseAnswer,
  resolveRegions,
  searchRegions,
  viewRegion,
} from './model.js';
import { StatePublisher } from './publisher.js';
import { FileStore, normalizeMemory, readingToSave } from './store.js';
import { levelEvents, parseKey, pruneFired } from './triggers.js';
import { bulletinWidget } from './widget.js';

/** The memory written to /data: under 1 MB always (the cached bulletin goes first). */
const SAVE_BUDGET = 900 * 1024;
/** A scene event is tried this many times at most (and never after its period). */
const EVENT_TRIES = 50;
/** Failures that another try a few minutes later would not change. */
const NOT_RETRIED = ['rate_limited', 'http', 'size'];
/** Answers of Gladys that may pass: signed out for a moment, timeout, too many requests. */
const EVENT_RETRIED = [401, 403, 408, 429];

export class AvalancheApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'swiss-avalanche' }),
    transport = httpsTransport,
    now = Date.now,
    monotonic = () => performance.now(),
    timers = globalThis,
    store = new FileStore(),
    random = Math.random,
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.transport = transport;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.store = store;
    this.publisher = new StatePublisher({ gladys, logger, now: monotonic, timers });
    this.config = normalizeConfig(DEFAULTS);
    this.memory = normalizeMemory(null, now());
    this.loaded = false;
    this.loading = undefined;
    this.storeTimer = undefined;
    this.configTimer = undefined;
    this.configFailures = 0;
    this.started = false;
    /** Set by stop() for good: no timer and no request after it. */
    this.closed = false;
    /** The next reading; the next evaluation, on its own. */
    this.timer = undefined;
    this.evalTimer = undefined;
    /** Ends the waits in progress (see `wait`). */
    this.waits = new Set();
    this.running = undefined;
    this.inflight = undefined;
    /** Drawn once per run: the homes do not all ask at the same second. */
    this.publishDelay =
      TIMINGS.publishDelayMin + random() * (TIMINGS.publishDelayMax - TIMINGS.publishDelayMin);
    /** Wall clock minus monotonic clock, and the jumps ahead of the first one since. */
    this.offset = now() - monotonic();
    this.skipped = 0;
    /** `{ due (bare monotonic, never shortened by a jump) }` while the SLF asked to slow down. */
    this.pause = undefined;
    /** The clock of the SLF: `{ server (ms), mono }` from the last answer. */
    this.anchor = undefined;
    /** Language -> time (`clock()`) of its last attempt, good or not; the same, bare monotonic. */
    this.attemptMono = new Map();
    this.attemptBare = new Map();
    /** The time (`clock()`) of the last good read. */
    this.okMono = undefined;
    /** /data read at; and whether the SLF has answered since: until then /data is not confirmed. */
    this.loadMono = undefined;
    this.confirmed = false;
    /** Scene event key -> time (`clock()`) before which it is not tried again. */
    this.outboxNext = new Map();
    /** Events not in /data yet; a delivery in progress, and one asked for meanwhile. */
    this.outboxUnsaved = false;
    this.delivering = false;
    this.deliverAgain = false;
    /** HTTP status of the last scene event, when Gladys refused it for good. */
    this.eventRefused = undefined;
    /** The configuration resolved: { found, unknown, ambiguous, partial, waiting }. */
    this.places = resolveRegions([], new Map());
    /** Device id -> view (the last evaluation). */
    this.views = new Map();
    /** The current failure: { error, since (wall) } | undefined. */
    this.problem = undefined;
    this.lastEvalMono = undefined;
    this.nextEvalMono = undefined;
    this.lastStatus = undefined;
    this.lastTestAt = -Infinity;
    this.lastTest = undefined;
    this.discovered = undefined;
    this.saveWarned = false;
    /** The write to /data in progress, whether another is wanted, and whether the last failed. */
    this.saving = undefined;
    this.saveWanted = false;
    this.saveFailed = false;
  }

  // --- Time ------------------------------------------------------------------

  /**
   * The time elapsed (ms, origin unknown): the monotonic clock, plus every jump
   * ahead of the wall clock. The monotonic clock stops while the machine sleeps,
   * and a clock late at the start is set right later: in both cases time has
   * passed, and what is shown must age. A wall clock set back changes nothing.
   */
  clock() {
    const before = this.monotonic();
    const wall = this.now();
    const mono = this.monotonic();
    // Stopped between the two reads: they cannot be compared this time.
    if (mono - before < SECOND) {
      const jump = wall - mono - this.offset;
      if (Math.abs(jump) > TIMINGS.clockJump) {
        this.offset += jump;
        if (jump > 0) this.skipped += jump;
      }
    }
    return mono + this.skipped;
  }

  /** `promise`, or `fallback` after `ms` or at stop(): no timer is left either way. */
  wait(promise, ms, fallback) {
    return new Promise((resolve) => {
      const end = (value) => {
        this.timers.clearTimeout(timer);
        this.waits.delete(cancel);
        resolve(value);
      };
      const cancel = () => end(fallback);
      const timer = this.timers.setTimeout(cancel, ms);
      this.waits.add(cancel);
      Promise.resolve(promise).then(end, cancel);
    });
  }

  /** A bulletin not confirmed for longer than this is unknown. */
  get staleMs() {
    return Math.max(TIMINGS.staleMin, 3 * this.config.pollMs);
  }

  isStale(mono) {
    return this.okMono === undefined || mono - this.okMono > this.staleMs;
  }

  /** Why the last reading is not to be shown, or null. */
  doubt(mono) {
    if (this.confirmed) return this.isStale(mono) ? 'stale' : null;
    const waited = mono - (this.loadMono ?? -Infinity) > TIMINGS.unconfirmedMax;
    return waited || this.isStale(mono) ? 'unconfirmed' : null;
  }

  // --- Lifecycle -------------------------------------------------------------

  /**
   * Connected to Gladys. The first time, start; after a reconnection, the
   * configuration is read again and what Gladys keeps in memory only is sent
   * again (status, Discovery, states). getConfig() failing is tried again
   * without end (5 s, 10 s, 30 s, 1 min, then every 5 min).
   */
  async connected() {
    if (this.closed) return;
    this.clearConfigTimer();
    let raw;
    try {
      raw = await this.gladys.getConfig();
    } catch (err) {
      if (this.closed) return;
      this.logger.warn(`Reading the configuration failed: ${err?.message ?? err}`);
      const steps = TIMINGS.configRetry;
      const wait = steps[Math.min(this.configFailures, steps.length - 1)];
      this.configFailures += 1;
      this.configTimer = this.timers.setTimeout(() => {
        this.configTimer = undefined;
        this.connected().catch((e) => this.logger.error('Start failed', e));
      }, wait);
      await this.setStatus(false, S.configUnread, { force: true });
      return;
    }
    if (this.closed) return;
    this.configFailures = 0;
    if (!this.started) {
      this.started = true;
      await this.start(raw);
      return;
    }
    await this.configUpdated(raw);
    // Gladys may have restarted: what it holds in memory is sent again.
    this.discovered = undefined;
    this.gladys.forgetPublishedStates?.();
    await this.publishDevices();
    await this.evaluateAll();
    await this.publishStatus({ force: true });
  }

  async start(raw = {}) {
    if (this.closed) return;
    this.config = normalizeConfig(raw);
    this.publisher.start();
    if (!(await this.ensureLoaded())) {
      await this.publishStatus();
      return;
    }
    await this.afterLoad();
  }

  /** /data read: regions, Discovery, the cached bulletin while in force, then the cycle. */
  async afterLoad() {
    if (this.closed) return;
    this.resolvePlaces();
    await this.publishDevices();
    await this.evaluateAll();
    await this.publishStatus();
    this.schedule();
  }

  /**
   * Stops every timer and the request in flight, for good; the last save is
   * waited for 2 s at most.
   */
  async stop() {
    this.closed = true;
    this.clearTimer();
    this.clearConfigTimer();
    if (this.storeTimer) {
      this.timers.clearTimeout(this.storeTimer);
      this.storeTimer = undefined;
    }
    this.publisher.stop();
    this.inflight?.abort();
    for (const cancel of [...this.waits]) cancel();
    if (this.loaded) {
      await this.wait(this.store.save(this.memoryToSave()), TIMINGS.stopSave, undefined);
    }
  }

  clearTimer() {
    for (const name of ['timer', 'evalTimer']) {
      if (this[name]) this.timers.clearTimeout(this[name]);
      this[name] = undefined;
    }
  }

  clearConfigTimer() {
    if (this.configTimer) {
      this.timers.clearTimeout(this.configTimer);
      this.configTimer = undefined;
    }
  }

  /** Configuration saved: nothing is read sooner than the interval, but a language never read. */
  async configUpdated(raw = {}) {
    if (this.closed) return;
    this.config = normalizeConfig(raw);
    if (!this.loaded) {
      await this.publishStatus();
      return;
    }
    await this.afterLoad();
  }

  // --- /data -------------------------------------------------------------------

  startLoad() {
    if (this.loaded || this.loading) return this.loading;
    this.loading = Promise.resolve()
      .then(() => this.store.load())
      .then(
        (raw) => {
          this.loading = undefined;
          if (!this.loaded) this.applyMemory(raw);
        },
        (err) => {
          this.loading = undefined;
          this.logger.warn(`Reading /data failed: ${err?.message ?? 'error'}`);
        },
      );
    return this.loading;
  }

  /** Waits for /data at most `storeRetry`; otherwise says so and tries again every 10 s. */
  async ensureLoaded() {
    if (this.loaded) return true;
    await this.wait(this.startLoad(), TIMINGS.storeRetry, undefined);
    if (this.loaded) return true;
    if (!this.storeTimer && !this.closed) {
      this.storeTimer = this.timers.setTimeout(async () => {
        this.storeTimer = undefined;
        if (this.closed) return;
        if (await this.ensureLoaded()) await this.afterLoad();
        else await this.publishStatus();
      }, TIMINGS.storeRetry);
    }
    return false;
  }

  applyMemory(raw) {
    const now = this.now();
    const mono = this.clock();
    this.memory = normalizeMemory(raw, now);
    this.loaded = true;
    this.loadMono = mono;
    if (this.memory.pause && this.memory.pause.until > now) {
      this.pause = { due: this.monotonic() + (this.memory.pause.until - now) };
    }
    // Wall times of /data brought onto the clock of this process.
    for (const [lang, at] of Object.entries(this.memory.attempts)) {
      this.attemptMono.set(lang, mono - (now - at));
      this.attemptBare.set(lang, this.monotonic() - (now - at));
    }
    if (this.memory.reading) this.okMono = mono - (now - this.memory.reading.at);
  }

  /** The memory to write, under 1 MB: the bulletin of the regions followed or offered only. */
  memoryToSave() {
    const memory = {
      ...this.memory,
      regions: Object.fromEntries(this.memory.regions),
      reading: readingToSave(this.memory.reading, new Set(this.regionIds())),
    };
    if (Buffer.byteLength(JSON.stringify(memory), 'utf8') <= SAVE_BUDGET) return memory;
    if (!this.saveWarned) {
      this.saveWarned = true;
      this.logger.warn('The bulletin is too large for /data: kept in memory only');
    }
    return { ...memory, reading: null };
  }

  /**
   * Writes the memory to /data: true once written, false when it failed or is
   * not done after 5 s (a volume that hangs). One write at a time: what is asked
   * meanwhile is written after it, once. Nothing depends on it but a restart.
   */
  async save() {
    if (!this.loaded) return false;
    this.saveWanted = true;
    // Already known to hang or to fail: not waited for again.
    if (this.saving && this.saveFailed) return false;
    this.saving ??= this.writeMemory();
    const ok = await this.wait(this.saving, TIMINGS.saveWait, false);
    if (!ok && !this.closed) this.saveResult(false, 'no answer');
    return ok;
  }

  async writeMemory() {
    let ok = false;
    while (this.saveWanted) {
      this.saveWanted = false;
      try {
        await this.store.save(this.memoryToSave());
        ok = true;
        this.saveResult(true);
      } catch (err) {
        ok = false;
        this.saveResult(false, err?.message ?? 'error');
      }
    }
    this.saving = undefined;
    return ok;
  }

  /** Said in the status and the log when it changes, not at each try. */
  saveResult(ok, why) {
    if (this.saveFailed === !ok) return;
    this.saveFailed = !ok;
    if (ok) this.logger.info('/data is written again');
    else this.logger.warn(`Saving /data failed: ${why}`);
    this.publishStatus();
  }

  // --- Regions and devices --------------------------------------------------------

  resolvePlaces() {
    this.places = resolveRegions(this.config.regions, this.memory.regions);
  }

  nameOf(id) {
    return this.memory.regions.get(id) ?? '';
  }

  /** The devices the user added: [{ deviceId, id }]. */
  watched() {
    const out = new Map();
    for (const device of this.gladys.devices ?? []) {
      const id = regionOf(device?.external_id);
      if (id && !out.has(id)) out.set(id, { deviceId: device.external_id, id });
    }
    return [...out.values()];
  }

  /** The regions followed or offered in Discovery. */
  regionIds() {
    return [...new Set([...this.watched().map((w) => w.id), ...this.places.found])];
  }

  async publishDevices() {
    const same = (a, b) => normalizeName(a) === normalizeName(b);
    const devices = this.places.found.map((id) => {
      const name = this.nameOf(id);
      const twin = [...this.memory.regions].some(([other, n]) => other !== id && same(n, name));
      return buildDevice(this.gladys, { id, name, twin }, this.config.language);
    });
    const signature = JSON.stringify(devices);
    if (signature === this.discovered) return;
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.discovered = signature;
    } catch (err) {
      this.logger.warn(`Publishing the devices failed: ${err?.message ?? err}`);
    }
  }

  async scan() {
    this.discovered = undefined;
    this.resolvePlaces();
    await this.publishDevices();
  }

  /** A device added or updated: evaluated from what is known (the whole country is). */
  async deviceChanged(device) {
    if (!regionOf(device?.external_id) || this.closed || !this.loaded) return;
    await this.evaluateAll();
    await this.publishStatus();
    this.schedule();
  }

  async deviceDeleted(device) {
    this.views.delete(device?.external_id);
    this.publisher.forget(device?.external_id ?? '');
    if (this.closed || !this.loaded) return;
    await this.publishStatus();
    this.schedule();
  }

  // --- Pacing --------------------------------------------------------------------

  pauseLeft() {
    if (!this.pause) return 0;
    const left = Math.min(Math.max(0, this.pause.due - this.monotonic()), TIMINGS.pauseMax);
    if (left <= 0) this.pause = undefined;
    return left;
  }

  /** Something to read for: a region typed or followed. */
  wanted() {
    return this.config.regions.length > 0 || this.watched().length > 0;
  }

  /** How long after the last attempt the next one comes. */
  interval() {
    const { retries } = this.memory;
    const { pollMs } = this.config;
    // After a restart, the bulletin of /data is confirmed soon.
    if (retries === 0) return this.confirmed ? pollMs : Math.min(TIMINGS.retry[0], pollMs);
    return Math.min(TIMINGS.retry[retries - 1] ?? pollMs, pollMs);
  }

  /**
   * The time (`clock()`) from which the bulletin may be read, from the caller's
   * clock read: an interval after the last attempt in this language, moved to
   * just after the publication of a new bulletin; never within 5 min of the
   * last attempt, whatever the wall clock did; then the pause.
   */
  dueAt(mono) {
    const { language } = this.config;
    const pause = mono + this.pauseLeft();
    const last = this.attemptMono.get(language);
    if (last === undefined) return pause;
    let due = last + this.interval();
    if (!this.problem && this.confirmed) {
      const next = this.afterPublication(last, due, mono);
      // A region without its bulletin keeps its short waits: moved sooner only.
      due = this.memory.retries === 0 ? next : Math.min(due, next);
    }
    const bare = this.attemptBare.get(language) ?? -Infinity;
    const floor = mono + (bare + TIMINGS.retry[0] - this.monotonic());
    return Math.max(due, floor, pause);
  }

  /**
   * The next end of a bulletin or announced update since the last attempt: read
   * just after it, whether the interval falls later (the level would stay
   * unknown) or a little sooner (the reading would be for nothing).
   */
  afterPublication(last, due, mono) {
    const reading = this.memory.reading;
    const offset = mono - this.sourceNow(mono) + this.publishDelay;
    let target = Infinity;
    for (const id of this.regionIds()) {
      for (const { validTo, nextUpdate } of reading?.bulletins.get(id) ?? []) {
        for (const at of [validTo, nextUpdate]) {
          // A few seconds of margin: the `Date` header only gives whole seconds.
          if (at !== null && at + offset > last + TIMINGS.clockJump)
            target = Math.min(target, at + offset);
        }
      }
    }
    if (target >= due + this.config.pollMs) return due;
    return Math.max(target, last + TIMINGS.retry[0]);
  }

  /** The next scene event to try again, or Infinity (one that waits for a level: every minute). */
  nextEventAt() {
    let next = Infinity;
    for (const key of Object.keys(this.memory.outbox)) {
      next = Math.min(next, this.outboxNext.get(key) ?? Infinity);
    }
    return next;
  }

  /** The two timers: the next reading and, whatever the first one does, the next evaluation. */
  schedule() {
    this.clearTimer();
    if (this.closed || !this.loaded) return;
    const mono = this.clock();
    if (this.wanted()) {
      this.timer = this.timers.setTimeout(
        () => {
          this.timer = undefined;
          const now = this.clock();
          if (this.wanted() && now >= this.dueAt(now)) this.tick();
          else this.schedule();
        },
        Math.max(0, this.dueAt(mono) - mono),
      );
    }
    const evalAt = Math.min(
      (this.lastEvalMono ?? mono) + TIMINGS.evalMax,
      this.nextEvalMono ?? Infinity,
      this.nextEventAt(),
    );
    this.evalTimer = this.timers.setTimeout(
      () => {
        this.evalTimer = undefined;
        this.evaluateAll()
          // /data could not be written: tried again at each evaluation.
          .then(() => (this.saveFailed ? this.save() : undefined))
          .then(() => this.publishStatus())
          .catch((err) => this.logger.warn(`Evaluation failed: ${err?.message ?? err}`))
          .finally(() => this.schedule());
      },
      Math.max(evalAt - mono, TIMINGS.evalGap),
    );
  }

  /** One cycle unless one is running; the next one is scheduled after it. */
  tick() {
    if (this.closed) return Promise.resolve();
    this.running ??= this.cycle()
      .catch((err) => this.logger.error('Read cycle failed', err))
      .finally(() => {
        this.running = undefined;
        this.schedule();
      });
    return this.running;
  }

  /** For a button: waits for the reading in progress, or for one when it is due. */
  async readForButton() {
    const mono = this.clock();
    if (!this.loaded || (!this.running && mono < this.dueAt(mono))) return;
    await this.wait(this.tick(), TIMINGS.buttonWait, undefined);
  }

  // --- Network -------------------------------------------------------------------

  /**
   * The time of the SLF now: its last `Date` header moved on by the time
   * elapsed; before the first answer the wall clock, never behind the last answer.
   */
  sourceNow(mono = this.clock()) {
    if (this.anchor) return this.anchor.server + (mono - this.anchor.mono);
    return Math.max(this.now(), this.memory.reading?.serverAt ?? 0);
  }

  /** The ETag to send back: only when a "not modified" would answer everything needed. */
  usableEtag(lang) {
    const reading = this.memory.reading;
    if (!reading?.etag || reading.lang !== lang) return undefined;
    const known = reading.complete || this.regionIds().every((id) => reading.covered.has(id));
    // Without the names of the regions, the whole answer is needed.
    return known && this.memory.regions.size ? reading.etag : undefined;
  }

  /** The bulletin of the country -> the new reading; throws SlfError. */
  async read(lang) {
    const etag = this.usableEtag(lang);
    const controller = new AbortController();
    this.inflight = controller;
    let answer;
    try {
      answer = await this.transport(bulletinUrl(lang), {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          'Accept-Encoding': 'br, gzip',
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
        maxBytes: LIMITS.bulletinBytes,
        signal: controller.signal,
      });
    } finally {
      this.inflight = undefined;
    }
    const mono = this.clock();
    const server = parseDateHeader(answer.headers?.date);
    const error = statusError(answer, server ?? this.now(), { conditional: Boolean(etag) });
    if (error) throw error;
    let reading;
    if (answer.status === 304) {
      reading = { ...this.memory.reading, at: this.now(), serverAt: server ?? null };
    } else {
      const type = String(answer.headers?.['content-type'] ?? '');
      if (type && !/json/i.test(type)) throw new SlfError('bad_response', 'answer is not JSON');
      const { regions, ...parsed } = parseAnswer(parseJson(answer.body), lang);
      // Merged: a region left out of one answer keeps its name.
      for (const [id, name] of regions) {
        if (this.memory.regions.size < LIMITS.regions || this.memory.regions.has(id)) {
          this.memory.regions.set(id, name || this.nameOf(id));
        }
      }
      const tag = answer.headers?.etag;
      reading = {
        ...parsed,
        at: this.now(),
        serverAt: server ?? null,
        lang,
        etag: typeof tag === 'string' && tag.length <= 200 ? tag : null,
        complete: true,
        covered: new Set(),
      };
    }
    this.anchor = { server: server ?? this.sourceNow(mono), mono };
    this.okMono = mono;
    this.confirmed = true;
    this.memory.reading = reading;
  }

  /** A 429 or a 5xx: the readings paused (Retry-After, else growing), kept in /data (save it). */
  setPause(err) {
    const streak = (this.memory.pause?.streak ?? 0) + 1;
    const grown = TIMINGS.pauseMin * 2 ** Math.min(streak - 1, 12);
    const wait = Math.min(TIMINGS.pauseMax, Math.max(TIMINGS.pauseMin, err.retryAfter ?? 0, grown));
    this.pause = { due: this.monotonic() + wait };
    this.memory.pause = { until: this.now() + wait, streak };
  }

  async cycle() {
    if (this.closed || !this.loaded) return;
    const lang = this.config.language;
    // The attempt reaches /data before the first byte, counted as failed until
    // it succeeds: a restart loop never reads faster.
    this.attemptMono.set(lang, this.clock());
    this.attemptBare.set(lang, this.monotonic());
    this.memory.attempts[lang] = this.now();
    this.memory.retries = Math.min(this.memory.retries + 1, TIMINGS.retry.length + 1);
    await this.save();
    if (this.closed) return;
    try {
      await this.read(lang);
      this.problem = undefined;
      this.pause = undefined;
      this.memory.pause = null;
    } catch (err) {
      if (this.closed || err?.kind === 'aborted') return;
      if (err?.kind === 'rate_limited' || err?.kind === 'unavailable') this.setPause(err);
      if (NOT_RETRIED.includes(err?.kind)) this.memory.retries = TIMINGS.retry.length + 1;
      this.problem = { error: errorText(err), since: this.problem?.since ?? this.now() };
      this.logger.warn(`Reading the bulletin failed: ${errorReason(err)}`);
      if (!(err instanceof SlfError)) this.logger.error('Unexpected error', err);
    }
    if (this.closed) return;
    // After a good reading only: until then `sourceNow()` may be days ahead (a clock set right).
    if (!this.problem) this.memory.fired = pruneFired(this.memory.fired, this.sourceNow());
    this.resolvePlaces();
    if (!this.problem && !this.lacking()) this.memory.retries = 0;
    // What is shown first: neither /data nor the Discovery holds it.
    await this.evaluateAll();
    await this.save();
    await this.publishDevices();
    await this.publishStatus();
  }

  /** A region left without its bulletin by a good answer: not published yet, or damaged. */
  lacking() {
    const mono = this.clock();
    return this.regionIds().some((id) =>
      ['expired', 'unreadable'].includes(this.viewOf(id, mono).reason),
    );
  }

  // --- Evaluation ------------------------------------------------------------------

  viewOf(id, mono) {
    return viewRegion({
      id,
      name: this.nameOf(id),
      reading: this.memory.reading,
      now: this.sourceNow(mono),
      doubt: this.doubt(mono),
    });
  }

  /** Every region followed: states, scene events; one evaluation after the other. */
  evaluateAll() {
    const run = () => this.evaluateOnce();
    this.evaluating = (this.evaluating ?? Promise.resolve()).then(run, run);
    return this.evaluating;
  }

  async evaluateOnce() {
    if (!this.loaded || this.closed) return;
    const mono = this.clock();
    this.lastEvalMono = mono;
    const { language } = this.config;
    const watched = this.watched();
    const events = [];
    let changed = false;
    for (const { deviceId, id } of watched) {
      const view = this.viewOf(id, mono);
      const push = (key, value) => this.publisher.push(ids.feature(deviceId, key), value);
      push(FEATURES.LEVEL, { state: levelState(view.level) });
      push(FEATURES.NAME, { text: levelName(language, view) });
      push(FEATURES.BULLETIN, {
        text: joinParts(bulletinParts(view, language), LIMITS.stateText, language),
      });
      events.push(
        ...levelEvents({
          deviceId,
          view,
          sent: { ...this.memory.fired, ...this.memory.outbox },
          language,
        }),
      );
      if (JSON.stringify(this.views.get(deviceId)) !== JSON.stringify(view)) changed = true;
      this.views.set(deviceId, view);
    }
    // The next time a level can change without a reading.
    const t = this.sourceNow(mono);
    const change = nextChange(
      this.memory.reading,
      watched.map((w) => w.id),
      t,
    );
    const doubtAt = Math.min(
      this.okMono === undefined ? Infinity : this.okMono + this.staleMs + 1,
      this.confirmed ? Infinity : this.loadMono + TIMINGS.unconfirmedMax + 1,
    );
    this.nextEvalMono = Math.min(
      change === null ? Infinity : mono + (change - t),
      doubtAt > mono ? doubtAt : Infinity,
    );
    if (changed) this.gladys.requestWidgetRefresh?.(WIDGETS.BULLETIN);
    await this.publisher
      .flush()
      .catch((err) => this.logger.warn(`Sending to Gladys failed: ${err?.message ?? err}`));
    this.sendEvents(events);
  }

  /**
   * The scene events: each one goes to the outbox of /data ("to send") before
   * it is sent, and is marked sent ("fired") after Gladys accepted it. When
   * /data cannot be written it is sent all the same, once as long as this
   * process lives: an alert matters more than a double after a restart. A
   * failure that may pass (network, 5xx, 401, 403, 408, 429) is tried again,
   * 1 min later then doubled up to 30 min, until the end of its bulletin (50
   * tries at most); a refusal for good (400, 404...) is not sent again and is
   * said in the status until an event passes. Not waited for by the evaluation:
   * Gladys slow to answer never keeps an old level on show.
   */
  sendEvents(events) {
    for (const { key, event, until } of events) {
      this.memory.outbox[key] = { event, until, tries: 0 };
      this.outboxUnsaved = true;
    }
    this.deliverAgain = true;
    if (!this.delivering) this.deliver();
  }

  /** One delivery at a time. */
  async deliver() {
    this.delivering = true;
    while (this.deliverAgain && !this.closed) {
      this.deliverAgain = false;
      try {
        await this.flushOutbox();
      } catch (err) {
        this.logger.error('Sending the scene events failed', err);
      }
    }
    this.delivering = false;
    if (Object.keys(this.memory.outbox).length) this.schedule();
  }

  async flushOutbox() {
    if (this.outboxUnsaved) {
      this.outboxUnsaved = false;
      await this.save();
    }
    let changed = false;
    const refusedBefore = this.eventRefused;
    const drop = (key) => {
      delete this.memory.outbox[key];
      this.outboxNext.delete(key);
      changed = true;
    };
    for (const [key, entry] of Object.entries(this.memory.outbox)) {
      if (this.closed) return;
      // Judged now, not at the last evaluation.
      const mono = this.clock();
      const { region, mark } = parseKey(key);
      const view = this.viewOf(region, mono);
      const { level } = view;
      const followed = this.watched().find((w) => w.id === region);
      if (entry.until <= this.sourceNow(mono) || !followed || (level !== null && level < mark)) {
        drop(key);
        this.logger.warn(`Scene event ${key} given up: no longer current`);
        continue;
      }
      // An unknown level fires nothing, nor a bulletin of /data the SLF has not
      // confirmed since the start: kept until the level is known (again).
      if (level === null || !this.confirmed) {
        this.outboxNext.delete(key);
        continue;
      }
      // Built again from the bulletin in force now: never sent with an older level or text.
      const { language } = this.config;
      const { deviceId } = followed;
      const current = levelEvents({ deviceId, view, sent: {}, language }).find(
        (e) => e.key === key,
      );
      if (!current) {
        drop(key);
        this.logger.warn(`Scene event ${key} given up: another bulletin is in force`);
        continue;
      }
      if (entry.tries >= EVENT_TRIES) {
        drop(key);
        // Kept as sent: the next evaluation does not start it again.
        this.memory.fired[key] = this.now();
        this.logger.warn(`Scene event ${key} given up after ${entry.tries} tries`);
        continue;
      }
      if ((this.outboxNext.get(key) ?? -Infinity) > mono) continue;
      entry.tries += 1;
      changed = true;
      try {
        await this.gladys.publishSceneEvent(current.event.key, current.event.data);
        drop(key);
        this.memory.fired[key] = this.now();
        this.eventRefused = undefined;
      } catch (err) {
        const status = err?.status;
        if (status >= 400 && status < 500 && !EVENT_RETRIED.includes(status)) {
          drop(key);
          this.memory.fired[key] = this.now();
          this.eventRefused = status;
          this.logger.warn(`Scene event ${key} refused by Gladys (HTTP ${status}): not sent again`);
        } else {
          const wait = Math.min(
            TIMINGS.eventRetryMax,
            TIMINGS.eventRetry * 2 ** Math.min(entry.tries - 1, 10),
          );
          this.outboxNext.set(key, this.clock() + wait);
          this.logger.warn(`Scene event ${key} failed, tried again later: ${err?.message ?? err}`);
        }
      }
    }
    if (changed) await this.save();
    if (this.eventRefused !== refusedBefore) await this.publishStatus();
  }

  // --- Status ----------------------------------------------------------------------

  async setStatus(connected, message, { force = false } = {}) {
    const signature = JSON.stringify([connected, message]);
    if (!force && signature === this.lastStatus) return;
    this.lastStatus = signature;
    await this.gladys
      .setConnectionStatus(connected, message)
      .catch((err) => this.logger.warn(`setConnectionStatus failed: ${err.message}`));
  }

  /** What to say about the typed regions, /data and a refused scene event. */
  notes() {
    const { unknown, ambiguous, partial, waiting } = this.places;
    const { invalid, dropped } = this.config;
    return [
      ...unknown.map((entry) => S.unknown(entry)),
      ...ambiguous.map(({ entry, matches }) => S.ambiguous(entry, matches)),
      ...partial.map((match) => S.partial(match)),
      waiting ? S.waiting(waiting) : null,
      invalid.length ? S.invalid(invalid) : null,
      dropped ? S.dropped(dropped) : null,
      this.saveFailed ? S.storeNotSaved : null,
      this.eventRefused ? S.eventRefused(this.eventRefused) : null,
    ];
  }

  /** The state of the readings: { ok, message }. `ok` only with a current answer of the SLF. */
  health() {
    const mono = this.clock();
    const doubt = this.doubt(mono);
    if (this.problem) {
      const left = this.pauseLeft();
      return {
        ok: doubt === null,
        message: both(
          S.failing(this.problem.error, this.problem.since, doubt !== null),
          left > 0 ? S.paused(left) : null,
        ),
      };
    }
    const { reading } = this.memory;
    if (!reading) return { ok: false, message: S.notRead };
    if (doubt) return { ok: false, message: doubt === 'stale' ? S.notRead : S.unconfirmed };
    if (reading.empty) return { ok: true, message: S.offSeason };
    const watched = this.watched();
    const lacking = watched.filter(({ id }) => this.viewOf(id, mono).level === null).length;
    return {
      ok: watched.length === 0 || lacking < watched.length,
      message: both(S.ok(watched.length, reading.at), lacking ? S.unknownLevels(lacking) : null),
    };
  }

  async publishStatus({ force = false } = {}) {
    if (this.closed) return;
    if (!this.loaded) {
      await this.setStatus(false, S.storeUnreadable, { force });
      return;
    }
    if (!this.wanted()) {
      await this.setStatus(false, both(S.noRegion, ...this.notes()), { force });
      return;
    }
    const { ok, message } = this.health();
    const followed = this.watched().length > 0;
    const hint =
      !followed && this.places.found.length ? S.noDevice(this.places.found.length) : null;
    await this.setStatus(ok, both(message, hint, ...this.notes()), { force });
  }

  // --- Scene action ------------------------------------------------------------------

  /** "Avalanche bulletin" of a region, from the last reading (no request). */
  async getBulletin(fields = {}) {
    const id = regionOf(fields.device);
    const known = this.watched().some((w) => w.deviceId === fields.device);
    if (!known || !this.loaded) {
      throw new Error('Unknown device: pick a region of this integration');
    }
    const { language } = this.config;
    // Evaluated now: a bulletin that has just expired is not given as current.
    const view = this.viewOf(id, this.clock());
    const content = bulletinParts(view, language);
    const iso = (ms) => (view.bulletin ? new Date(ms).toISOString() : '');
    return {
      region: view.name || view.id,
      level: levelState(view.level),
      level_name: levelName(language, view),
      text: joinParts(content, LIMITS.actionText, language),
      valid_from: iso(view.bulletin?.validFrom),
      valid_to: iso(view.bulletin?.validTo),
      link: content.link,
    };
  }

  // --- Widget -------------------------------------------------------------------------

  async getWidget({ settings = {}, language } = {}) {
    const lang = LANGUAGES.includes(language) ? language : this.config.language;
    const id = regionOf(settings.device);
    if (!id || !this.watched().some((w) => w.deviceId === settings.device)) {
      const text = S.pickDevice[lang] ?? S.pickDevice.en;
      return { ttl_seconds: 300, components: [{ type: 'text', text, variant: 'body' }] };
    }
    return bulletinWidget(this.viewOf(id, this.clock()), lang);
  }

  // --- Buttons ----------------------------------------------------------------------

  /** "Test": what is known; reads only when a reading is due (never faster than the interval). */
  async testConnection() {
    const mono = this.clock();
    if (mono - this.lastTestAt < TIMINGS.testGap && this.lastTest) {
      return both(S.tooSoon, this.lastTest);
    }
    this.lastTestAt = mono;
    if (!this.loaded) return S.storeUnreadable;
    await this.readForButton();
    const after = this.clock();
    this.lastTest = both(
      this.health().message,
      this.memory.regions.size ? S.regionsKnown(this.memory.regions.size) : null,
      this.wanted() ? null : S.noRegion,
      ...this.regionIds().map((id) => S.region(this.viewOf(id, after), this.config.language)),
      ...this.notes(),
    );
    return this.lastTest;
  }

  /** "Search a region": in the regions of the last bulletins. */
  async searchRegion(fields = {}) {
    const query = String(fields.query ?? '')
      .trim()
      .slice(0, 60);
    if (!this.loaded) return S.storeUnreadable;
    if (!this.memory.regions.size) await this.readForButton();
    if (!this.memory.regions.size) {
      return both(S.searchEmpty, this.problem ? this.health().message : null);
    }
    const matches = searchRegions(this.memory.regions, query);
    if (!matches.length) return S.searchNone(query);
    const more = matches.length > 30 ? S.searchMore(matches.length - 30) : null;
    const lines = matches.slice(0, 30).map(({ id, name }) => `${name}: ${id}`);
    const text = (lang) => [...lines, more?.[lang]].filter(Boolean).join('\n');
    return { en: text('en'), fr: text('fr') };
  }
}
