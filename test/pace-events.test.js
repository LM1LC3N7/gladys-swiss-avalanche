// -----------------------------------------------------------------------------
// The pace (never faster than the interval, whatever triggers it; pauses), the
// cycles moved after a publication, and the scene events (saved before they
// are sent, sent once, tried again, given up).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import {
  CONFIG,
  DAVOS,
  DAY,
  END,
  F,
  HOUR,
  MINUTE,
  SECOND,
  START,
  addDevice,
  build,
  bulletin,
  dev,
  reply,
} from './helpers/app.js';

const marks = (gladys) => gladys.fake.sceneEvents.map((e) => e.data.min_level);
const status = (gladys) => gladys.fake.connectionStatus.message.en;

test('one request per interval, whatever updates, reconnections, saves, scans and buttons do', async (t) => {
  const { gladys, app, clock, slf } = await build(t, { devices: [DAVOS] });
  slf.route = () => reply(400, 'bad');
  await clock.advance(HOUR);
  assert.equal(slf.requests.length, 2);
  const [device] = gladys.fake.devices;
  for (let i = 0; i < 4; i += 1) {
    await gladys.fake.deviceUpdated({ ...device, name: `Davos ${i}` });
    await app.connected();
    await gladys.fake.configUpdated({ ...CONFIG });
    await gladys.fake.scanRequest();
    await gladys.fake.action('test_connection');
    await gladys.fake.action('search_region', { query: 'x' });
    await clock.advance(5 * SECOND);
  }
  assert.equal(slf.requests.length, 2, 'nothing sooner, in error neither');
  await clock.advance(HOUR);
  assert.equal(slf.requests.length, 3);
  const times = slf.requests.map((r) => r.now);
  for (let i = 1; i < times.length; i += 1) assert.ok(times[i] - times[i - 1] >= HOUR);
});

test('the ETag is sent back: a 304 confirms the bulletin', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  await clock.advance(4 * HOUR + 10 * MINUTE);
  assert.deepEqual(
    slf.requests.map((r) => r.status),
    [200, 304, 304, 304, 304],
  );
  assert.equal(gladys.fake.lastState(F('level')), 3, 'still confirmed after 4 h');
  assert.match(status(gladys), /Bulletin read 2026-12-24 14:00/);
});

test('a cycle is moved after the end of the bulletin (or its announced update), never sooner', async (t) => {
  const { clock, slf } = await build(t, { devices: [DAVOS], start: END - 90 * MINUTE });
  await clock.advance(3 * HOUR);
  // Read at -90 min; the next one, due at -30 min, waits for the end + 2 min 30 s.
  const due = slf.requests[1].now;
  assert.ok(due >= END + 2 * MINUTE + 30 * SECOND && due < END + 2 * MINUTE + 35 * SECOND);
});

test('a restart in error reads no sooner than the interval (the attempt is in /data first)', async (t) => {
  const store = createMemoryStore();
  let atRequest;
  const first = await build(t, {
    store,
    prepare: ({ slf }) => {
      slf.route = () => {
        atRequest = store.data.attempts?.en;
        return reply(400, 'bad');
      };
    },
  });
  assert.ok(Math.abs(atRequest - first.slf.requests[0].now) < SECOND, 'saved before the request');
  await first.app.stop();
  const second = await build(t, { store, start: START + 10 * MINUTE });
  await second.clock.advance(48 * MINUTE);
  assert.equal(second.slf.requests.length, 0);
  await second.clock.advance(3 * MINUTE);
  assert.equal(second.slf.requests.length, 1);
});

test('503 with Retry-After: the pause follows it (6 h at most), kept in /data and across a restart', async (t) => {
  const store = createMemoryStore();
  const down = ({ slf }) => {
    slf.route = () => reply(503, '<html>down</html>', { 'retry-after': '99999999' });
  };
  const first = await build(t, { store, prepare: down });
  const left = store.data.pause.until - first.clock.now();
  assert.ok(left > 6 * HOUR - MINUTE && left <= 6 * HOUR, `${left}`);
  assert.match(status(first.gladys), /Next try in .* at the earliest/);
  await first.clock.advance(3 * HOUR);
  await first.gladys.fake.action('test_connection');
  await first.gladys.fake.configUpdated({ ...CONFIG, language: 'fr' });
  await first.clock.advance(SECOND);
  assert.equal(first.slf.requests.length, 1, 'another language does not get round the pause');
  await first.app.stop();
  const second = await build(t, { store, start: first.clock.now() + MINUTE });
  await second.clock.advance(2 * HOUR);
  assert.equal(second.slf.requests.length, 0);
  await second.clock.advance(HOUR);
  assert.equal(second.slf.requests.length, 1);
});

test('429 without Retry-After: 1 min doubled at each failure, up to 6 h; a good read ends it', async (t) => {
  const store = createMemoryStore();
  const { clock, slf } = await build(t, {
    store,
    prepare: (w) => {
      w.slf.route = () => reply(429, 'slow down');
    },
  });
  await clock.advance(2 * DAY);
  const times = slf.requests.map((r) => r.now);
  const gaps = times.slice(1).map((at, i) => at - times[i]);
  assert.ok(gaps.every((gap) => gap >= HOUR - 1));
  assert.ok(Math.abs(gaps.at(-1) - 6 * HOUR) < MINUTE, `${gaps.at(-1)}`);
  slf.route = undefined;
  await clock.advance(6 * HOUR + MINUTE);
  assert.equal(store.data.pause, null);
});

test('event: every mark from 2 to the level, once; not again at the morning update; again for the next bulletin', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  assert.deepEqual(marks(gladys), ['2', '3']);
  const { key, data } = gladys.fake.sceneEvents[1];
  assert.equal(key, 'danger_level_reached');
  assert.deepEqual(Object.keys(data).sort(), [
    'device',
    'level',
    'level_name',
    'link',
    'min_level',
    'region',
    'text',
    'title',
    'valid_from',
    'valid_to',
  ]);
  assert.equal(data.device, dev(DAVOS));
  assert.equal(data.level, 3);
  assert.equal(data.valid_to, new Date(END).toISOString());
  assert.ok(data.text.length <= 1000);
  assert.ok(Object.values(data).every((v) => typeof v === 'string' || Number.isFinite(v)));
  // An update with the same end, one level up: the new mark only.
  slf.bulletins = [
    bulletin([DAVOS], 'high', { publicationTime: '2026-12-24T09:30:00Z', bulletinID: 'new' }),
  ];
  await clock.advance(HOUR);
  assert.deepEqual(marks(gladys), ['2', '3', '4']);
  slf.shift(DAY);
  await clock.advance(DAY - 3 * HOUR);
  assert.deepEqual(marks(gladys), ['2', '3', '4', '2', '3', '4']);
});

test('event: saved before it is sent; a failure is tried again and never sent twice', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock } = await build(t, { store });
  const real = gladys.publishSceneEvent.bind(gladys);
  let failures = 1;
  let calls = 0;
  gladys.publishSceneEvent = async (key, data) => {
    calls += 1;
    assert.ok(
      Object.keys(store.data.outbox).some((k) => k.endsWith(`|${data.min_level}`)),
      'in /data first',
    );
    if (failures-- > 0) throw Object.assign(new Error('busy'), { status: 429 });
    return real(key, data);
  };
  await addDevice(gladys, DAVOS);
  assert.deepEqual(marks(gladys), ['3']);
  assert.ok(!Object.keys(store.data.fired).some((k) => k.endsWith('|2')), 'not marked sent');
  await clock.advance(63 * SECOND);
  assert.deepEqual(marks(gladys), ['3', '2']);
  assert.deepEqual(store.data.outbox, {});
  await clock.advance(3 * HOUR);
  assert.equal(calls, 3);
});

test('event: /data not writable: sent all the same, once, and said until it is written', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock } = await build(t, { store });
  store.failSave = true;
  await addDevice(gladys, DAVOS);
  assert.deepEqual(marks(gladys), ['2', '3']);
  assert.match(status(gladys), /\(\/data\) cannot be written/);
  await clock.advance(HOUR);
  assert.deepEqual(marks(gladys), ['2', '3'], 'not in a loop');
  assert.match(status(gladys), /cannot be written/);
  store.failSave = false;
  await clock.advance(MINUTE + 5 * SECOND);
  assert.doesNotMatch(status(gladys), /cannot be written/);
  assert.equal(Object.keys(store.data.fired).length, 2, 'the next process knows');
  await clock.advance(HOUR);
  assert.deepEqual(marks(gladys), ['2', '3']);
});

test('event: still failing at a restart, sent by the next process; dropped once its bulletin has ended', async (t) => {
  for (const [start, expected] of [
    [START + MINUTE, ['2', '3']],
    [END + MINUTE, []],
  ]) {
    const store = createMemoryStore();
    const first = await build(t, { store });
    first.gladys.publishSceneEvent = async () => {
      throw new Error('Gladys restarting');
    };
    await addDevice(first.gladys, DAVOS);
    assert.equal(Object.keys(store.data.outbox).length, 2);
    await first.app.stop();
    const second = await build(t, {
      store,
      start,
      added: first.gladys.fake.devices,
    });
    await second.clock.advance(6 * MINUTE);
    assert.deepEqual(marks(second.gladys), expected);
    assert.deepEqual(store.data.outbox, {});
  }
});

test('event: 50 tries at most, 1 min doubled up to 30 min between them', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, slf } = await build(t, { store });
  const long = { startTime: '2026-12-23T16:00:00Z', endTime: '2026-12-27T16:00:00Z' };
  slf.bulletins = [bulletin([DAVOS], 'moderate', { validTime: long })];
  await clock.advance(HOUR);
  const times = [];
  gladys.publishSceneEvent = async () => {
    times.push(clock.now());
    throw Object.assign(new Error('timeout'), { status: 408 });
  };
  await addDevice(gladys, DAVOS);
  await clock.advance(2 * DAY);
  assert.equal(times.length, 50);
  assert.deepEqual(
    times.slice(1, 7).map((at, i) => Math.round((at - times[i]) / MINUTE)),
    [1, 2, 4, 8, 16, 30],
  );
  assert.deepEqual(store.data.outbox, {});
  assert.equal(Object.keys(store.data.fired).length, 1, 'not started again');
});

test('event: a 400 is given up at once and said, until an event passes', async (t) => {
  const { gladys, clock, slf } = await build(t);
  const real = gladys.publishSceneEvent.bind(gladys);
  let calls = 0;
  gladys.publishSceneEvent = async () => {
    calls += 1;
    throw Object.assign(new Error('refused'), { status: 400 });
  };
  await addDevice(gladys, DAVOS);
  await clock.advance(2 * HOUR);
  assert.equal(calls, 2);
  assert.match(status(gladys), /Gladys refused a scene event \(HTTP 400\)/);
  gladys.publishSceneEvent = real;
  slf.bulletins = [bulletin([DAVOS], 'high')];
  await clock.advance(HOUR);
  assert.deepEqual(marks(gladys), ['4']);
  assert.doesNotMatch(status(gladys), /refused a scene event/);
});

test('event: waiting while the level falls below its mark: dropped, no longer true', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, slf, logger } = await build(t, { store });
  const real = gladys.publishSceneEvent.bind(gladys);
  gladys.publishSceneEvent = async () => {
    throw new Error('down');
  };
  await addDevice(gladys, DAVOS);
  await clock.advance(58 * MINUTE);
  slf.bulletins = [bulletin([DAVOS], 'moderate')];
  await clock.advance(3 * MINUTE);
  gladys.publishSceneEvent = real;
  await clock.advance(HOUR);
  assert.deepEqual(marks(gladys), ['2']);
  assert.deepEqual(store.data.outbox, {});
  const why = logger.lines.filter((l) => l.includes('given up'));
  assert.equal(why.length, 1);
  assert.match(why[0], /\|3 given up: no longer current/, 'the true reason in the log');
});
