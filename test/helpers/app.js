// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a fake SLF behind the transport and a
// virtual clock (test/helpers/clock.js). The bulletins are SYNTHETIC, shaped
// after the CAAML v5 fields of the SLF: never a captured answer.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { AvalancheApp } from '../../src/app.js';
import { registerHandlers } from '../../src/handlers.js';
import { createMemoryStore } from '../../src/store.js';
import { settle, testClock } from './clock.js';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** 2026-12-24 10:00 in Switzerland (09:00 UTC, winter time). */
export const START = Date.UTC(2026, 11, 24, 9, 0, 0);
/** The end of the bulletin in force at START: 17:00 in Switzerland. */
export const END = Date.UTC(2026, 11, 24, 16, 0, 0);
export const SELECTOR = 'test-integration';
export const DAVOS = 'CH-5123';
export const BERNINA = 'CH-7112';
export const dev = (id = DAVOS) => `ext:${SELECTOR}:region:${id}`;
export const F = (key, id = DAVOS) => `${dev(id)}:${key}`;
export const CONFIG = { regions: 'Davos, CH-7112', language: 'en', poll_minutes: 60 };

export const REGIONS = [
  { regionID: DAVOS, name: 'Davos' },
  { regionID: BERNINA, name: 'Bernina' },
  { regionID: 'CH-9001', name: 'Val Test supérieur' },
  { regionID: 'CH-9002', name: 'Val Test inférieur' },
];
const region = (id) => REGIONS.find((r) => r.regionID === id) ?? { regionID: id, name: `R ${id}` };

/** A logger keeping every line. */
export function memoryLogger() {
  const lines = [];
  const log =
    (level) =>
    (...args) =>
      lines.push(
        `${level} ${args.map((a) => (a instanceof Error ? a.stack : String(a))).join(' ')}`,
      );
  return { lines, debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

export const reply = (status, body, headers = {}) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

export const rating = (mainValue, extra = {}) => ({
  mainValue,
  validTimePeriod: 'all_day',
  customData: { CH: { subdivision: 'neutral' } },
  ...extra,
});

/** One synthetic bulletin; `level`: a CAAML value. */
export function bulletin(ids, level = 'moderate', extra = {}) {
  return {
    bulletinID: `b-${ids.join('-')}`,
    lang: 'en',
    validTime: { startTime: iso(END - DAY), endTime: iso(END) },
    publicationTime: iso(END - DAY),
    nextUpdate: iso(END),
    unscheduled: false,
    regions: ids.map(region),
    dangerRatings: [rating(level)],
    avalancheProblems: [
      {
        problemType: 'wind_slab',
        comment: '<p>Synthetic problem text &amp; more.</p>',
        dangerRatingValue: level,
        validTimePeriod: 'all_day',
        elevation: { lowerBound: '2200' },
        aspects: ['N', 'NE'],
        customData: { CH: { coreZoneText: 'steep north slopes' } },
      },
    ],
    snowpackStructure: { comment: '<p>Synthetic snowpack.</p><ul><li>one</li><li>two</li></ul>' },
    weatherReview: { comment: '<h2>Yesterday</h2><p>Synthetic weather.</p>' },
    weatherForecast: { comment: '<p>Synthetic forecast.</p>' },
    tendency: [{ comment: '<p>Synthetic tendency.</p>' }],
    ...extra,
  };
}

/**
 * The fake SLF. `bulletins` is the answer of now; `route(ctx)` may replace an
 * answer: an answer object, 'hang' (until aborted), or throw. Every request
 * is kept. The ETag changes with the content (a 304 is answered to it).
 */
export function fakeSlf(clock) {
  const slf = {
    requests: [],
    aborted: 0,
    bulletins: [bulletin([DAVOS], 'considerable'), bulletin([BERNINA], 'low')].concat(
      bulletin(['CH-9001', 'CH-9002'], 'moderate'),
    ),
    date: () => new Date(clock.now()).toUTCString(),
    route: undefined,
    /** Every bulletin moved `ms` later (the next edition). */
    shift(ms) {
      const later = (s) => iso(Date.parse(s) + ms);
      slf.bulletins = slf.bulletins.map((b) => ({
        ...b,
        validTime: { startTime: later(b.validTime.startTime), endTime: later(b.validTime.endTime) },
        publicationTime: later(b.publicationTime),
        nextUpdate: later(b.nextUpdate),
      }));
    },
    answer(ctx) {
      const list = slf.bulletins.map((b) => ({ ...b, lang: ctx.lang }));
      const body = JSON.stringify({ bulletins: list });
      let hash = 0;
      for (const c of body) hash = (hash * 31 + c.charCodeAt(0)) | 0;
      const etag = `"${hash}"`;
      const headers = { date: slf.date(), etag };
      if (ctx.headers['If-None-Match'] === etag) return { status: 304, headers, body: '' };
      return reply(200, body, headers);
    },
    async transport(url, options = {}) {
      const lang = /^https:\/\/aws\.slf\.ch\/api\/bulletin\/caaml\/v5\/(\w\w)\/json$/.exec(
        url,
      )?.[1];
      const ctx = { url, lang, now: clock.now(), headers: options.headers };
      slf.requests.push(ctx);
      const answer = slf.route ? await slf.route(ctx) : slf.answer(ctx);
      ctx.status = answer.status;
      if (answer !== 'hang') return answer;
      return new Promise((_, reject) => {
        options.signal?.addEventListener('abort', () => {
          slf.aborted += 1;
          reject(Object.assign(new Error('aborted'), { kind: 'aborted' }));
        });
      });
    },
  };
  return slf;
}

/** A device as Gladys returns it once the user added the discovered one. */
export const created = (discovered) => ({
  ...discovered,
  id: `id-${discovered.external_id}`,
  features: discovered.features.map((f) => ({ ...f })),
});

/**
 * The app on a virtual clock: `t.after` stops it. `devices`: regions added in
 * Gladys once discovered; `added`: devices Gladys already holds at the start.
 */
export async function build(
  t,
  {
    config = CONFIG,
    devices = [],
    added = [],
    store = createMemoryStore(),
    prepare,
    start = START,
    connect = true,
  } = {},
) {
  const clock = testClock({ start });
  const slf = fakeSlf(clock);
  const logger = memoryLogger();
  const gladys = createFakeGladys({ selector: SELECTOR, config });
  const app = new AvalancheApp({
    gladys,
    logger,
    transport: (url, options) => slf.transport(url, options),
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
    random: () => 0.5, // 2 min 30 s after a publication
  });
  registerHandlers(gladys, app, logger);
  t.after(() => app.stop());
  const world = { app, gladys, clock, slf, store, logger };
  gladys.fake.devices.push(...added.map((d) => ({ ...d })));
  await prepare?.(world);
  if (connect) {
    await gladys.connect();
    await settle(20);
    await clock.advance(SECOND);
    for (const id of devices) await addDevice(gladys, id);
    await clock.advance(2 * SECOND);
  }
  return world;
}

/** The user adds the discovered device of a region. */
export async function addDevice(gladys, id) {
  const found = gladys.fake.discoveredDevices.find((d) => d.external_id === dev(id));
  if (!found) throw new Error(`${id} not discovered`);
  await gladys.fake.deviceCreated(created(found));
  await settle(20);
}

export { settle };
