// -----------------------------------------------------------------------------
// The integration: configuration, /data, the reading cycle, the devices, the
// scene trigger, the scene action, the widget and the buttons.
//
// Reading: one request holds the bulletin of the whole country. One per
// interval (60 min by default, 30 min at least), and only when a region is
// typed or followed, or a button needs it. The time of the attempt is kept per
// language and saved to /data before the request: a restart, a reconnection, a
// saved configuration or a button never reads sooner. A cycle is moved LATER,
// by less than an interval, to fall just after the end of the bulletin or its
// announced update. The ETag is sent back: an unchanged bulletin costs a 304.
// A 429 or a 5xx pauses the readings (Retry-After, else 1 min doubled up to
// 6 h), kept in /data.
//
// What is in force is decided on the clock of the SLF (its `Date` header, moved
// on by the monotonic clock), at each cycle and at each start or end of a
// bulletin. Expired, absent, unreadable, or not confirmed for max(3 h,
// 3 intervals): the level is unknown (-1) and the old text is not shown.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { DEFAULTS, normalizeConfig } from './config.js';
import { LANGUAGES, LIMITS, TIMINGS, USER_AGENT, WIDGETS, bulletinUrl } from './constants.js';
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
import { nextChange, parseAnswer, resolveRegions, searchRegions, viewRegion } from './model.js';
import { StatePublisher } from './publisher.js';
import { FileStore, normalizeMemory, readingToSave } from './store.js';
import { levelEvents, parseKey, pruneFired } from './triggers.js';
import { bulletinWidget } from './widget.js';

/** Resolves with `promise`, or with `fallback` after `ms` (the timer cleared either way). */
function within(promise, ms, timers, fallback) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => timers.clearTimeout(timer)),
    new Promise((resolve) => {
      timer = timers.setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

/** The memory written to /data: under 1 MB always (the cached bulletin goes first). */
const SAVE_BUDGET = 900 * 1024;
/** A scene event is tried this many times at most (and never after its period). */
const EVENT_TRIES = 50;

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
    this.timer = undefined;
    this.running = undefined;
    this.inflight = undefined;
    /** Drawn once per run: the homes do not all ask at the same second. */
    this.publishDelay =
      TIMINGS.publishDelayMin + random() * (TIMINGS.publishDelayMax - TIMINGS.publishDelayMin);
    /** `{ due (monotonic) }` while the SLF asked to slow down. */
    this.pause = undefined;
    /** The clock of the SLF: `{ server (ms), mono }` from the last `Date` header read. */
    this.anchor = undefined;
    /** Language -> monotonic time of its last attempt (good or not). */
    this.attemptMono = new Map();
    /** The monotonic time of the last good read. */
    this.okMono = undefined;
    /** Scene event key -> monotonic time before which it is not tried again. */
    this.outboxNext = new Map();
    /** HTTP status of the last scene event, when Gladys refused it for good. */
    this.eventRefused = undefined;
    /** The configuration resolved: { found, unknown, ambiguous, waiting }. */
    this.places = resolveRegions([], new Map());
    /** Device id -> view (the last evaluation). */
    this.views = new Map();
    /** The current failure: { error, since (wall) } | undefined. */
    this.problem = undefined;
    this.nextEvalMono = undefined;
    this.lastStatus = undefined;
    this.lastTestAt = -Infinity;
    this.lastTest = undefined;
    this.discovered = undefined;
    this.saveWarned = false;
  }

  /** A bulletin not confirmed for longer than this is unknown. */
  get staleMs() {
    return Math.max(TIMINGS.staleMin, 3 * this.config.pollMs);
  }

  isStale(mono) {
    return this.okMono === undefined || mono - this.okMono > this.staleMs;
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
    if (this.loaded) {
      await within(
        this.store.save(this.memoryToSave()).catch(() => {}),
        TIMINGS.stopSave,
        this.timers,
        undefined,
      );
    }
  }

  clearTimer() {
    if (this.timer) {
      this.timers.clearTimeout(this.timer);
      this.timer = undefined;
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
    await within(this.startLoad(), TIMINGS.storeRetry, this.timers, undefined);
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
    const mono = this.monotonic();
    this.memory = normalizeMemory(raw, now);
    this.loaded = true;
    if (this.memory.pause && this.memory.pause.until > now) {
      this.pause = { due: mono + (this.memory.pause.until - now) };
    }
    // Wall times of /data brought onto the monotonic clock.
    for (const [lang, at] of Object.entries(this.memory.attempts)) {
      this.attemptMono.set(lang, mono - (now - at));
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

  async save() {
    if (!this.loaded) return false;
    try {
      await this.store.save(this.memoryToSave());
      return true;
    } catch (err) {
      this.logger.warn(`Saving /data failed: ${err?.message ?? 'error'}`);
      return false;
    }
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
    const devices = this.places.found.map((id) =>
      buildDevice(this.gladys, { id, name: this.nameOf(id) }, this.config.language),
    );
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

  pauseLeft(mono) {
    if (!this.pause) return 0;
    const left = Math.min(Math.max(0, this.pause.due - mono), TIMINGS.pauseMax);
    if (left <= 0) this.pause = undefined;
    return left;
  }

  /** Something to read for: a region typed or followed. */
  wanted() {
    return this.config.regions.length > 0 || this.watched().length > 0;
  }

  /**
   * The monotonic time from which the bulletin may be read, from the caller's
   * clock read: an interval after the last attempt in this language, moved
   * later (never sooner) to just after the end of a bulletin or its announced
   * update when that falls in the interval that follows; then the pause.
   */
  dueAt(mono) {
    const last = this.attemptMono.get(this.config.language);
    let due = last === undefined ? mono : last + this.config.pollMs;
    if (last !== undefined && !this.problem) due = this.afterPublication(due, mono);
    return Math.max(due, mono + this.pauseLeft(mono));
  }

  afterPublication(due, mono) {
    const reading = this.memory.reading;
    const offset = mono - this.sourceNow(mono) + this.publishDelay;
    let target = Infinity;
    for (const id of this.regionIds()) {
      for (const { validTo, nextUpdate } of reading?.bulletins.get(id) ?? []) {
        for (const at of [validTo, nextUpdate]) {
          if (at !== null && at + offset > due) target = Math.min(target, at + offset);
        }
      }
    }
    return target < due + this.config.pollMs ? target : due;
  }

  /** The next scene event to try again (monotonic), or Infinity. */
  nextEventAt() {
    let next = Infinity;
    for (const key of Object.keys(this.memory.outbox)) {
      next = Math.min(next, this.outboxNext.get(key) ?? Infinity);
    }
    return next;
  }

  schedule() {
    this.clearTimer();
    if (this.closed || !this.loaded) return;
    const mono = this.monotonic();
    const due = this.wanted() ? this.dueAt(mono) : Infinity;
    const evalAt = Math.max(
      Math.min(this.nextEvalMono ?? Infinity, this.nextEventAt()),
      mono + TIMINGS.evalGap,
    );
    const at = Math.min(due, evalAt);
    if (at === Infinity) return;
    this.timer = this.timers.setTimeout(
      () => {
        this.timer = undefined;
        if (this.closed) return;
        const now = this.monotonic();
        if (this.wanted() && now >= this.dueAt(now)) {
          this.tick();
          return;
        }
        this.evaluateAll()
          .then(() => this.publishStatus())
          .catch((err) => this.logger.warn(`Evaluation failed: ${err?.message ?? err}`))
          .finally(() => this.schedule());
      },
      Math.max(0, at - mono),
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
    const mono = this.monotonic();
    if (!this.loaded || (!this.running && mono < this.dueAt(mono))) return;
    await within(this.tick(), TIMINGS.buttonWait, this.timers, undefined);
  }

  // --- Network -------------------------------------------------------------------

  /**
   * The time of the SLF now: its last `Date` header moved on by the monotonic
   * clock; before the first answer the wall clock, never behind the last answer.
   */
  sourceNow(mono = this.monotonic()) {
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
    const mono = this.monotonic();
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
    if (server !== undefined) this.anchor = { server, mono };
    this.okMono = mono;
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
    // The attempt reaches /data before the first byte: a restart loop never
    // reads faster than the interval.
    this.attemptMono.set(lang, this.monotonic());
    this.memory.attempts[lang] = this.now();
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
      this.problem = { error: errorText(err), since: this.problem?.since ?? this.now() };
      this.logger.warn(`Reading the bulletin failed: ${errorReason(err)}`);
      if (!(err instanceof SlfError)) this.logger.error('Unexpected error', err);
    }
    if (this.closed) return;
    this.memory.fired = pruneFired(this.memory.fired, this.sourceNow());
    this.resolvePlaces();
    await this.save();
    await this.publishDevices();
    await this.evaluateAll();
    await this.publishStatus();
  }

  // --- Evaluation ------------------------------------------------------------------

  viewOf(id, mono) {
    return viewRegion({
      id,
      name: this.nameOf(id),
      reading: this.memory.reading,
      now: this.sourceNow(mono),
      stale: this.isStale(mono),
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
    const mono = this.monotonic();
    const { language } = this.config;
    const watched = this.watched();
    const pending = [];
    let changed = false;
    for (const { deviceId, id } of watched) {
      const view = this.viewOf(id, mono);
      const push = (key, value) => this.publisher.push(ids.feature(deviceId, key), value);
      push(FEATURES.LEVEL, { state: levelState(view.level) });
      push(FEATURES.NAME, { text: levelName(language, view) });
      push(FEATURES.BULLETIN, {
        text: joinParts(bulletinParts(view, language), LIMITS.stateText, language),
      });
      pending.push(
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
    const staleAt = this.isStale(mono) ? Infinity : this.okMono + this.staleMs + 1;
    this.nextEvalMono = Math.min(change === null ? Infinity : mono + (change - t), staleAt);
    if (changed) this.gladys.requestWidgetRefresh?.(WIDGETS.BULLETIN);
    await this.publisher
      .flush()
      .catch((err) => this.logger.warn(`Sending to Gladys failed: ${err?.message ?? err}`));
    await this.sendEvents(pending);
  }

  /**
   * The scene events: each one goes first to the outbox of /data ("to send"),
   * and only once that is saved is it sent; it is marked sent ("fired") only
   * after Gladys accepted it. A failure that may pass (network, 5xx, 429,
   * timeout) is tried again, 1 min later then doubled up to 30 min, until the
   * end of its bulletin (50 tries at most); a refusal for good (400, 404) is
   * not sent again and is said in the status until an event passes.
   */
  async sendEvents(pending) {
    const fresh = pending.filter((p) => !this.memory.outbox[p.key]);
    if (fresh.length) {
      for (const p of fresh) {
        this.memory.outbox[p.key] = { event: p.event, until: p.until, tries: 0 };
      }
      if (!(await this.save())) {
        // Not saved: not sent (sent later, once /data takes it).
        for (const p of fresh) delete this.memory.outbox[p.key];
        return;
      }
    }
    await this.flushOutbox();
  }

  /** The bulletin fell below the level of this event since: it is no longer true. */
  outdated(key) {
    const { region, mark } = parseKey(key);
    const view = [...this.views.values()].find((v) => v.id === region);
    return view === undefined || (view.level !== null && view.level < mark);
  }

  async flushOutbox() {
    let changed = false;
    const refusedBefore = this.eventRefused;
    const drop = (key) => {
      delete this.memory.outbox[key];
      this.outboxNext.delete(key);
      changed = true;
    };
    for (const [key, entry] of Object.entries(this.memory.outbox)) {
      if (this.closed) return;
      const mono = this.monotonic();
      if (entry.until <= this.sourceNow(mono) || this.outdated(key)) {
        drop(key);
        this.logger.warn(`Scene event ${key} given up: no longer current`);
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
        await this.gladys.publishSceneEvent(entry.event.key, entry.event.data);
        drop(key);
        this.memory.fired[key] = this.now();
        this.eventRefused = undefined;
      } catch (err) {
        const status = err?.status;
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          drop(key);
          this.memory.fired[key] = this.now();
          this.eventRefused = status;
          this.logger.warn(`Scene event ${key} refused by Gladys (HTTP ${status}): not sent again`);
        } else {
          const wait = Math.min(
            TIMINGS.eventRetryMax,
            TIMINGS.eventRetry * 2 ** Math.min(entry.tries - 1, 10),
          );
          this.outboxNext.set(key, this.monotonic() + wait);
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

  /** What to say about the typed regions, and about a refused scene event. */
  notes() {
    const { unknown, ambiguous, waiting } = this.places;
    const { invalid, dropped } = this.config;
    return [
      ...unknown.map((entry) => S.unknown(entry)),
      ...ambiguous.map(({ entry, matches }) => S.ambiguous(entry, matches)),
      waiting ? S.waiting(waiting) : null,
      invalid.length ? S.invalid(invalid) : null,
      dropped ? S.dropped(dropped) : null,
      this.eventRefused ? S.eventRefused(this.eventRefused) : null,
    ];
  }

  /** The state of the readings: { ok, message }. `ok` only with a current answer of the SLF. */
  health() {
    const mono = this.monotonic();
    const stale = this.isStale(mono);
    if (this.problem) {
      const left = this.pauseLeft(mono);
      return {
        ok: !stale,
        message: both(
          S.failing(this.problem.error, this.problem.since, stale),
          left > 0 ? S.paused(left) : null,
        ),
      };
    }
    const { reading } = this.memory;
    if (!reading || stale) return { ok: false, message: S.notRead };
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
    const view = this.viewOf(id, this.monotonic());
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
    return bulletinWidget(this.viewOf(id, this.monotonic()), lang);
  }

  // --- Buttons ----------------------------------------------------------------------

  /** "Test": what is known; reads only when a reading is due (never faster than the interval). */
  async testConnection() {
    const mono = this.monotonic();
    if (mono - this.lastTestAt < TIMINGS.testGap && this.lastTest) {
      return both(S.tooSoon, this.lastTest);
    }
    this.lastTestAt = mono;
    if (!this.loaded) return S.storeUnreadable;
    await this.readForButton();
    const after = this.monotonic();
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
