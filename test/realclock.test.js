// -----------------------------------------------------------------------------
// The app on a REAL moving clock (sped up 1200 times: 1 s real = 20 min
// simulated): the cycles come every interval (30 min simulated, never early,
// late at most 3 x under load), /data unreadable is read again every 10 s
// (sped up 20 times there), nothing runs after stop. Every wait has a real
// budget far above its need. The upper bounds only catch a period gone wrong
// (a loaded VM stalls a few seconds: never a failure); the lower bounds,
// "never early", are exact.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { AvalancheApp } from '../src/app.js';
import { registerHandlers } from '../src/handlers.js';
import { createMemoryStore } from '../src/store.js';
import { realClock, waitFor } from './helpers/clock.js';
import {
  CONFIG,
  DAVOS,
  DAY,
  SELECTOR,
  bulletin,
  dev,
  fakeSlf,
  memoryLogger,
} from './helpers/app.js';

function build(t, { speed, store }) {
  const clock = realClock({ speed });
  const slf = fakeSlf(clock);
  const cycles = [];
  const at = (ms) => new Date(clock.now() + ms).toISOString();
  const long = { startTime: at(-DAY), endTime: at(2 * DAY) };
  let app;
  const transport = (url, options) => {
    // The decision is spied (the monotonic time of the attempt), not the
    // requests: the gaps between them would blur the period.
    cycles.push(app.attemptMono.get('en'));
    return slf.transport(url, options);
  };
  const gladys = createFakeGladys({
    selector: SELECTOR,
    config: { ...CONFIG, regions: DAVOS, poll_minutes: 30 },
  });
  app = new AvalancheApp({
    gladys,
    logger: memoryLogger(),
    transport,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
  });
  // The synthetic bulletin moves with the clock: no end of a period in the test.
  slf.bulletins = [bulletin([DAVOS], 'low', { validTime: long, nextUpdate: undefined })];
  registerHandlers(gladys, app);
  t.after(async () => {
    await Promise.race([app.stop(), new Promise((resolve) => setTimeout(resolve, 500))]);
    clock.close();
  });
  return { clock, gladys, app, slf, cycles };
}

test('real clock: one cycle per interval, never early; nothing after stop', async (t) => {
  const { clock, gladys, app, slf, cycles } = build(t, { speed: 1200, store: createMemoryStore() });
  await gladys.connect();
  await waitFor(() => gladys.fake.discoveredDevices.length === 1, 'Discovery', 10_000);
  const found = gladys.fake.discoveredDevices[0];
  await gladys.fake.deviceCreated({ ...found, features: found.features.map((f) => ({ ...f })) });
  assert.equal(found.external_id, dev(DAVOS));
  // 5 cycles = 4 intervals = 2 h simulated = 6 s real; 40 s real allowed.
  await waitFor(
    () => new Set(cycles.filter((at) => at !== undefined)).size >= 5,
    '5 cycles',
    40_000,
  );
  const full = [...new Set(cycles.filter((at) => at !== undefined))];
  const gaps = full.slice(1).map((at, i) => at - full[i]);
  for (const gap of gaps) assert.ok(gap >= 30 * 60_000 - 1 && gap <= 90 * 60_000, `gap ${gap}`);
  await app.stop();
  const count = slf.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 3000)); // 1 h simulated
  assert.equal(slf.requests.length, count, 'no request after stop');
  assert.equal(clock.live, 0, 'no timer left');
});

test('real clock: /data unreadable read again every 10 s, never early, nothing sent', async (t) => {
  const store = createMemoryStore();
  store.unreadable = true;
  const { clock, gladys, slf } = build(t, { speed: 20, store });
  const loads = [];
  const load = store.load;
  store.load = () => {
    loads.push(clock.monotonic());
    return load();
  };
  await gladys.connect();
  await waitFor(() => loads.length >= 4, '4 reads of /data', 40_000);
  const gaps = loads.slice(1).map((at, i) => at - loads[i]);
  // 10 s simulated = 0.5 s real; up to 6 s real of stall allowed.
  for (const gap of gaps) assert.ok(gap >= 9_900 && gap <= 120_000, `gap ${gap}`);
  assert.equal(slf.requests.length, 0, 'nothing read while /data is unreadable');
});
