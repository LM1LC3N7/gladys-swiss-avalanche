// -----------------------------------------------------------------------------
// What must never hold an old level on show, or an alert back: /data or Gladys
// that hangs, a sleep of the machine, a clock late at the start, an SLF that
// does not answer after a restart; and the readings tried again after a failure.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import {
  BERNINA,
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
  settle,
} from './helpers/app.js';

const level = ({ gladys }) => gladys.fake.lastState(F('level'));
const status = ({ gladys }) => gladys.fake.connectionStatus.message.en;
const marks = ({ gladys }) => gladys.fake.sceneEvents.map((e) => e.data.min_level);
const gaps = ({ slf }) =>
  slf.requests.slice(1).map((r, i) => Math.round((r.now - slf.requests[i].now) / MINUTE));
const cut = () => {
  throw Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' });
};

test('/data that hangs: the old level still goes at its end, the readings go on, the status says so', async (t) => {
  const store = createMemoryStore();
  const world = await build(t, { store, devices: [DAVOS], start: END - 90 * MINUTE });
  const { clock, slf } = world;
  let release;
  const real = store.save;
  store.save = () => new Promise((resolve) => (release = resolve));
  await clock.advance(90 * MINUTE + 5 * SECOND);
  assert.equal(level(world), -1);
  slf.shift(DAY);
  await clock.advance(10 * MINUTE);
  assert.equal(level(world), 3, 'the new bulletin is read');
  assert.match(status(world), /\(\/data\) cannot be written/);
  store.save = real;
  release();
  await clock.advance(MINUTE + 5 * SECOND);
  assert.doesNotMatch(status(world), /cannot be written/);
  assert.equal(store.data.retries, 0);
});

test('Gladys that hangs on a scene event does not hold the evaluation', async (t) => {
  const world = await build(t, { start: END - 30 * MINUTE });
  world.gladys.publishSceneEvent = () => new Promise(() => {});
  addDevice(world.gladys, DAVOS);
  await settle(20);
  await world.clock.advance(MINUTE);
  assert.equal(level(world), 3);
  await world.clock.advance(29 * MINUTE + 5 * SECOND);
  assert.equal(level(world), -1);
});

test('a sleep of the machine: the old level goes within a minute, the bulletin is read again', async (t) => {
  const world = await build(t, { devices: [DAVOS] });
  const { gladys, clock, slf } = world;
  slf.route = cut;
  clock.wallShift = 12 * HOUR; // the monotonic clock did not move
  const { outputs } = (await gladys.fake.sceneAction('get_bulletin', { device: dev() })).data;
  assert.equal(outputs.level, -1, 'at the time of the call');
  await clock.advance(MINUTE + 5 * SECOND);
  assert.equal(level(world), -1);
  slf.route = undefined;
  slf.shift(DAY);
  await clock.advance(5 * MINUTE);
  assert.equal(level(world), 3);
  const [first, second] = slf.requests.map((r) => r.now);
  assert.ok(second - first - 12 * HOUR >= 5 * MINUTE, 'never within 5 min of the last attempt');
});

test('a clock set back changes nothing: the level still goes at the end', async (t) => {
  const world = await build(t, { devices: [DAVOS], start: END - 20 * MINUTE });
  world.slf.route = cut;
  world.clock.wallShift = -5 * HOUR;
  await world.clock.advance(20 * MINUTE + 5 * SECOND);
  assert.equal(level(world), -1);
});

test('a restart with a late clock, or without an answer of the SLF: /data is not trusted for long', async (t) => {
  for (const setRight of [true, false]) {
    const store = createMemoryStore();
    const first = await build(t, { store, devices: [DAVOS] });
    await first.app.stop();
    // The true time is after the end; the clock of the machine still says START.
    const world = await build(t, {
      store,
      added: first.gladys.fake.devices,
      start: START + MINUTE,
      prepare: ({ slf }) => {
        slf.route = cut;
      },
    });
    assert.equal(level(world), 3);
    if (setRight) world.clock.wallShift = 10 * HOUR;
    await world.clock.advance(setRight ? MINUTE + 5 * SECOND : 6 * MINUTE + 5 * SECOND);
    assert.equal(level(world), -1, `set right: ${setRight}`);
    assert.equal(world.gladys.fake.connectionStatus.connected, false);
  }
});

test('a pause kept in /data: the bulletin is not confirmed, and the status says why', async (t) => {
  const store = createMemoryStore();
  const first = await build(t, { store, devices: [DAVOS] });
  await first.app.stop();
  store.data.pause = { until: START + HOUR, streak: 1 };
  const added = first.gladys.fake.devices;
  const world = await build(t, { store, added, start: START + 10 * MINUTE });
  await world.clock.advance(10 * MINUTE);
  assert.equal(world.slf.requests.length, 0, 'the pause holds');
  assert.equal(level(world), -1);
  assert.match(status(world), /not confirmed by the SLF yet/);
  await world.clock.advance(41 * MINUTE);
  assert.equal(level(world), 3);
});

test('failed readings: again after 5, 15 and 30 min, then every interval; a good one ends it', async (t) => {
  const bad = () => reply(200, '<html>');
  for (const route of [cut, bad]) {
    const world = await build(t, { devices: [DAVOS] });
    world.slf.route = route;
    await world.clock.advance(4 * HOUR);
    assert.deepEqual(gaps(world).slice(0, 5), [60, 5, 15, 30, 60]);
    world.slf.route = undefined;
    await world.clock.advance(HOUR + MINUTE);
    assert.equal(world.slf.requests.at(-1).status, 304);
    assert.equal(world.store.data.retries, 0);
  }
});

test('the bulletin of 17:00 not published yet: read again soon, not an hour later', async (t) => {
  const world = await build(t, { devices: [DAVOS], start: END - 90 * MINUTE });
  await world.clock.advance(95 * MINUTE);
  assert.equal(world.slf.requests.length, 2);
  assert.equal(level(world), -1);
  world.slf.shift(DAY);
  await world.clock.advance(4 * MINUTE);
  assert.equal(level(world), 3);
  await world.clock.advance(2 * HOUR);
  assert.deepEqual(gaps(world).slice(1, 3), [5, 60]);
});

test('a 429, a Retry-After and a 400 are never followed by the short waits', async (t) => {
  for (const [answer, least] of [
    [reply(429, 'slow'), 60],
    [reply(400, 'bad'), 60],
    [reply(503, 'down', { 'retry-after': '5400' }), 90],
  ]) {
    const world = await build(t, { devices: [DAVOS] });
    world.slf.route = () => answer;
    await world.clock.advance(6 * HOUR);
    assert.ok(gaps(world).slice(1).length >= 2);
    assert.ok(
      gaps(world)
        .slice(1)
        .every((gap) => gap >= least),
      `${gaps(world)}`,
    );
  }
});

test('restarts do not reset the count of the failures', async (t) => {
  const store = createMemoryStore();
  const times = [];
  let start = START;
  for (let i = 0; i < 40; i += 1) {
    const world = await build(t, {
      store,
      start,
      prepare: ({ slf }) => {
        slf.route = cut;
      },
    });
    await world.clock.advance(4 * MINUTE);
    times.push(...world.slf.requests.map((r) => r.now));
    start = world.clock.now();
    await world.app.stop();
  }
  const between = times.slice(1).map((at, i) => (at - times[i]) / MINUTE);
  [5, 15, 30, 60].forEach((least, i) => {
    assert.ok(between[i] >= least - 0.01 && between[i] < least + 5, `${between}`);
  });
});

test('one request at a time, the retries included', async (t) => {
  const world = await build(t, { devices: [DAVOS] });
  let open = 0;
  let most = 0;
  world.slf.route = async () => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => world.clock.timers.setTimeout(resolve, 8 * SECOND));
    open -= 1;
    return cut();
  };
  for (let i = 0; i < 150; i += 1) {
    await world.clock.advance(MINUTE);
    world.gladys.fake.action('search_region', { query: 'x' });
    world.gladys.fake.configUpdated({ ...CONFIG });
  }
  assert.equal(most, 1);
  assert.ok(gaps(world).every((gap) => gap >= 5));
});

test('event: waits while the level is unknown, sent once it is known again', async (t) => {
  const store = createMemoryStore();
  const world = await build(t, { store });
  const { gladys, clock, slf } = world;
  const real = gladys.publishSceneEvent.bind(gladys);
  gladys.publishSceneEvent = async () => {
    throw new Error('down');
  };
  await addDevice(gladys, DAVOS);
  slf.route = cut;
  await clock.advance(3 * HOUR + 10 * MINUTE);
  assert.equal(level(world), -1);
  gladys.publishSceneEvent = real;
  await clock.advance(40 * MINUTE);
  assert.deepEqual(marks(world), [], 'an unknown level fires nothing');
  assert.equal(Object.keys(store.data.outbox).length, 2, 'kept');
  slf.route = undefined;
  await clock.advance(HOUR + MINUTE);
  assert.equal(level(world), 3);
  assert.deepEqual(marks(world).sort(), ['2', '3']);
});

test('event: a 401 or a 403 of Gladys is tried again', async (t) => {
  for (const code of [401, 403]) {
    const world = await build(t);
    const real = world.gladys.publishSceneEvent.bind(world.gladys);
    world.gladys.publishSceneEvent = async () => {
      throw Object.assign(new Error('signed out'), { status: code });
    };
    await addDevice(world.gladys, DAVOS);
    world.gladys.publishSceneEvent = real;
    await world.clock.advance(3 * MINUTE);
    assert.deepEqual(marks(world).sort(), ['2', '3'], `${code}`);
  }
});

test('part of a name taken for a region is said; its exact name or code is not', async (t) => {
  const said = await build(t, { config: { ...CONFIG, regions: 'davo' } });
  assert.match(status(said), /"davo" was read as Davos \(CH-5123\)/);
  const exact = await build(t, { config: { ...CONFIG, regions: 'davos, ch-7112' } });
  assert.doesNotMatch(status(exact), /was read as/);
});

test('one part of the bulletin not rated: no level, never the one of the other part', async (t) => {
  const world = await build(t, {
    devices: [DAVOS],
    prepare: ({ slf }) => {
      const parts = [{ mainValue: 'low' }, { mainValue: 'no_rating' }];
      slf.bulletins = [bulletin([DAVOS], 'low', { dangerRatings: parts })];
    },
  });
  assert.equal(level(world), -1);
});

/** A process stopped with the events 2 and 3 of Davos not taken by Gladys. */
async function stoppedWithEvents(t) {
  const store = createMemoryStore();
  const { gladys, app } = await build(t, { store });
  gladys.publishSceneEvent = async () => {
    throw new Error('down');
  };
  await addDevice(gladys, DAVOS);
  await app.stop();
  assert.equal(Object.keys(store.data.outbox).length, 2);
  return { store, added: gladys.fake.devices };
}

test('event kept over a restart: waits for the SLF, then sent once if the level still reaches it', async (t) => {
  for (const [now, expected] of [
    ['considerable', ['2', '3']],
    ['moderate', ['2']],
    ['low', []],
  ]) {
    const kept = await stoppedWithEvents(t);
    const world = await build(t, {
      ...kept,
      start: START + 2 * HOUR,
      prepare: ({ slf }) => {
        slf.route = cut;
      },
    });
    await world.clock.advance(3 * MINUTE);
    assert.equal(level(world), 3, 'the bulletin of /data is shown');
    assert.deepEqual(marks(world), [], 'not sent before an answer of the SLF');
    assert.equal(Object.keys(kept.store.data.outbox).length, 2, 'kept');
    world.slf.bulletins = [bulletin([DAVOS], now)];
    world.slf.route = undefined;
    await world.clock.advance(4 * MINUTE);
    assert.deepEqual(marks(world).sort(), expected, now);
    assert.deepEqual(kept.store.data.outbox, {});
    await world.clock.advance(3 * HOUR);
    assert.deepEqual(marks(world).sort(), expected, `${now}: once`);
  }
});

test('event kept over a stop of 2 days, clock late at the restart: given up, its bulletin has ended', async (t) => {
  const kept = await stoppedWithEvents(t);
  const world = await build(t, {
    ...kept,
    start: START + MINUTE,
    prepare: ({ slf, clock }) => {
      slf.shift(2 * DAY);
      slf.bulletins[0].dangerRatings = [{ mainValue: 'low' }];
      slf.date = () => new Date(START + 2 * DAY + clock.elapsed).toUTCString();
    },
  });
  await world.clock.advance(10 * MINUTE);
  assert.equal(level(world), 1);
  assert.deepEqual(marks(world), []);
  assert.deepEqual(kept.store.data.outbox, {});
});

test('a clock set right, then a failed reading: the events already sent are not sent again', async (t) => {
  const world = await build(t, {
    devices: [DAVOS],
    prepare: ({ slf, clock }) => {
      clock.wallShift = -2 * DAY;
      slf.date = () => new Date(START + clock.elapsed).toUTCString();
    },
  });
  assert.deepEqual(marks(world), ['2', '3']);
  world.slf.route = cut;
  world.clock.wallShift = 0;
  await world.clock.advance(7 * MINUTE);
  assert.ok(world.slf.requests.length >= 2, 'a reading failed');
  world.slf.route = undefined;
  await world.clock.advance(HOUR);
  assert.equal(level(world), 3);
  assert.deepEqual(marks(world), ['2', '3']);
});

test('a region with a damaged bulletin does not hold the others back at 17:00', async (t) => {
  for (const poll of [60, 120]) {
    for (const before of [20, 50, 100]) {
      const world = await build(t, {
        config: { ...CONFIG, poll_minutes: poll },
        devices: [DAVOS],
        start: END - 5 * HOUR - before * MINUTE,
        prepare: ({ slf }) => {
          slf.bulletins = [bulletin([DAVOS], 'considerable'), bulletin([BERNINA], 'damaged')];
        },
      });
      await world.clock.advance(5 * HOUR + before * MINUTE);
      world.slf.shift(DAY);
      await world.clock.advance(6 * MINUTE);
      assert.equal(level(world), 3, `every ${poll} min, started ${before} min before noon`);
    }
  }
});

test('a region without its new bulletin keeps its short waits, whatever the end of the others', async (t) => {
  const later = new Date(END + 50 * MINUTE).toISOString();
  const world = await build(t, {
    devices: [DAVOS],
    start: END - 30 * MINUTE,
    prepare: ({ slf }) => {
      const validTime = { startTime: new Date(END - DAY).toISOString(), endTime: later };
      slf.bulletins = [
        bulletin([DAVOS], 'considerable'),
        bulletin([BERNINA], 'low', { validTime, nextUpdate: later }),
      ];
    },
  });
  await world.clock.advance(34 * MINUTE);
  assert.equal(level(world), -1, 'read just after 17:00, not published yet');
  world.slf.shift(DAY);
  await world.clock.advance(5 * MINUTE);
  assert.equal(level(world), 3);
});

test('event kept while the bulletin changes: sent with the level, text and period in force', async (t) => {
  const store = createMemoryStore();
  const world = await build(t, { store });
  const { gladys, clock, slf } = world;
  const real = gladys.publishSceneEvent.bind(gladys);
  gladys.publishSceneEvent = async () => {
    throw new Error('down');
  };
  await addDevice(gladys, DAVOS);
  const startTime = new Date(START - HOUR).toISOString();
  const validTime = { startTime, endTime: new Date(END).toISOString() };
  const snowpackStructure = { comment: '<p>Second edition.</p>' };
  slf.bulletins = [bulletin([DAVOS], 'moderate', { validTime, snowpackStructure })];
  await clock.advance(HOUR + MINUTE);
  assert.equal(level(world), 2);
  gladys.publishSceneEvent = real;
  await clock.advance(HOUR);
  assert.deepEqual(marks(world), ['2']);
  const { data } = gladys.fake.sceneEvents[0];
  assert.equal(data.level, 2);
  assert.match(data.level_name, /moderate/i);
  assert.match(data.text, /Second edition/);
  assert.equal(data.valid_from, startTime);
  assert.deepEqual(store.data.outbox, {});
});

test('event kept while a bulletin with another end comes in force: given up, only the new one is sent', async (t) => {
  const store = createMemoryStore();
  const world = await build(t, { store });
  const { gladys, clock, slf } = world;
  const real = gladys.publishSceneEvent.bind(gladys);
  gladys.publishSceneEvent = async () => {
    throw new Error('down');
  };
  await addDevice(gladys, DAVOS);
  const endTime = new Date(END + 2 * HOUR).toISOString();
  const validTime = { startTime: new Date(START - HOUR).toISOString(), endTime };
  slf.bulletins = [bulletin([DAVOS], 'considerable', { validTime })];
  await clock.advance(HOUR + MINUTE);
  gladys.publishSceneEvent = real;
  await clock.advance(HOUR);
  assert.deepEqual(marks(world).sort(), ['2', '3']);
  assert.ok(gladys.fake.sceneEvents.every((e) => e.data.valid_to === endTime));
  assert.deepEqual(store.data.outbox, {});
});
