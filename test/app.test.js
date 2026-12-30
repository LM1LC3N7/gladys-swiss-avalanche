// -----------------------------------------------------------------------------
// The app end to end: the SDK's fake Gladys, the wiring of the container
// (src/handlers.js), a fake SLF (synthetic bulletins) and a virtual clock.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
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
  rating,
  reply,
  settle,
} from './helpers/app.js';

const status = (gladys) => gladys.fake.connectionStatus;

test('Discovery: one device per region typed, by name or by code', async (t) => {
  const { gladys, slf } = await build(t);
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => [d.external_id, d.name]),
    [
      [dev(DAVOS), 'Avalanche – Davos'],
      [dev(BERNINA), 'Avalanche – Bernina'],
    ],
  );
  assert.equal(slf.requests.length, 1);
  assert.equal(status(gladys).connected, true);
  assert.match(status(gladys).message.en, /2 region\(s\) found: add them in the Discovery tab/);
  assert.match(status(gladys).message.fr, /ajoutez-les/);
});

test('a region added: its level, its name and the whole bulletin, dated, linked and attributed', async (t) => {
  const { gladys, slf } = await build(t, { devices: [DAVOS, BERNINA] });
  assert.equal(gladys.fake.lastState(F('level')), 3);
  assert.equal(gladys.fake.lastState(F('level', BERNINA)), 1);
  assert.equal(gladys.fake.lastState(F('level_name')), '3 – considerable (3=)');
  const text = gladys.fake.lastState(F('bulletin'));
  const order = [
    'Danger level 3 – considerable (3=) – Davos (CH-5123)',
    'Valid from 2026-12-23 17:00 to 2026-12-24 17:00 (Swiss time)',
    'Avalanche problem: wind slab',
    '- wind slab: 3 – considerable · whole period · Elevation: above 2200 m · Aspects: N, NE · steep north slopes',
    'Synthetic problem text & more.',
    'Synthetic snowpack.\n- one\n- two',
    'Synthetic tendency.',
    'Yesterday\nSynthetic weather.',
    'Synthetic forecast.',
    'Decide only with the official bulletin and your own assessment on site: https://www.slf.ch/en/',
    'Source: WSL Institute for Snow and Avalanche Research SLF, www.slf.ch, CC BY 4.0',
    'Read 2026-12-24 10:00',
  ];
  let at = -1;
  for (const part of order) {
    const i = text.indexOf(part);
    assert.ok(i > at, `${part} missing or out of order in:\n${text}`);
    at = i;
  }
  assert.equal(slf.requests.length, 1, 'one request for the whole country');
  const { headers } = slf.requests[0];
  assert.match(headers['User-Agent'], /^gladys-swiss-avalanche\/\d+\.\d+\.\d+ \(\+https:/);
  assert.equal(headers.Accept, 'application/json');
  assert.equal(status(gladys).connected, true);
  assert.match(
    status(gladys).message.en,
    /Bulletin read 2026-12-24 10:00 .* 2 region\(s\) followed/,
  );
});

test('expired without a new one: unknown (-1), the old text gone, "not connected"; the next edition brings it back', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  // The SLF answers the old bulletin after its end.
  await clock.advance(END - clock.now() + 5 * SECOND);
  assert.equal(gladys.fake.lastState(F('level')), -1, 'at once, without a reading');
  assert.match(gladys.fake.lastState(F('level_name')), /^Unknown – the last bulletin has expired/);
  const text = gladys.fake.lastState(F('bulletin'));
  assert.doesNotMatch(text, /Synthetic|considerable/);
  assert.match(text, /This does not mean “no danger”\. Official bulletin: https:/);
  assert.equal(status(gladys).connected, false);
  slf.shift(DAY);
  await clock.advance(3 * MINUTE);
  assert.equal(gladys.fake.lastState(F('level')), 3, 'read 2 min 30 s after the publication');
  assert.equal(status(gladys).connected, true);
});

test('no bulletin outside winter: unknown, said as usual, connected; never "no danger"', async (t) => {
  const { gladys } = await build(t, {
    config: { ...CONFIG, regions: 'CH-5123, Davos' },
    prepare: ({ slf }) => {
      slf.bulletins = [];
    },
    devices: [DAVOS],
  });
  assert.equal(gladys.fake.lastState(F('level')), -1);
  assert.match(
    gladys.fake.lastState(F('level_name')),
    /no bulletin in force \(usual outside winter\)/,
  );
  const { connected, message } = status(gladys);
  assert.equal(connected, true);
  assert.match(
    message.en,
    /usual outside winter\. The levels are unknown, which is not "no danger"/,
  );
  assert.match(message.en, /1 name\(s\) not checked yet/);
  assert.equal(gladys.fake.sceneEvents.length, 0);
});

test('unreadable answers (HTML, torn, no list, nothing readable): a failure, never an empty bulletin', async (t) => {
  const bad = [
    reply(200, '<html>maintenance</html>', { 'content-type': 'text/html' }),
    reply(200, '{"bulletins": ['),
    reply(200, {}),
    reply(200, { bulletins: [{ regions: [] }] }),
    reply(200, ''),
    reply(404, 'nope'),
  ];
  for (const answer of bad) {
    const { gladys } = await build(t, {
      config: { ...CONFIG, regions: DAVOS },
      prepare: ({ slf }) => {
        slf.route = () => answer;
      },
      devices: [DAVOS],
    });
    assert.equal(gladys.fake.lastState(F('level')), -1);
    assert.match(gladys.fake.lastState(F('level_name')), /has not been read yet/);
    assert.equal(status(gladys).connected, false, answer.body);
    assert.match(status(gladys).message.en, /Reading failed since .* unreadable|unexpected answer/);
  }
});

test('a failure keeps the bulletin while in force and confirmed (3 h), then unknown', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  slf.route = () => reply(400, 'bad');
  await clock.advance(2 * HOUR + 50 * MINUTE);
  assert.equal(gladys.fake.lastState(F('level')), 3);
  assert.equal(status(gladys).connected, true);
  assert.match(
    status(gladys).message.en,
    /The last bulletin read is shown as long as it is in force/,
  );
  await clock.advance(12 * MINUTE);
  assert.equal(gladys.fake.lastState(F('level')), -1);
  assert.match(gladys.fake.lastState(F('level_name')), /not been reachable for hours/);
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /The levels are unknown/);
});

test('one region absent of the answer: unknown for it only, said in the status', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS, BERNINA] });
  slf.bulletins = [bulletin([DAVOS], 'high')];
  await clock.advance(HOUR);
  assert.equal(gladys.fake.lastState(F('level')), 4);
  assert.equal(gladys.fake.lastState(F('level', BERNINA)), -1);
  assert.match(
    gladys.fake.lastState(F('bulletin', BERNINA)),
    /no bulletin in force for this region/,
  );
  assert.match(status(gladys).message.en, /No current level for 1 region\(s\)/);
  assert.equal(status(gladys).connected, true);
  slf.bulletins = [bulletin([DAVOS], 'purple'), bulletin([BERNINA], 'purple')];
  await clock.advance(HOUR);
  assert.equal(gladys.fake.lastState(F('level')), -1, 'an unknown value is not a level');
  assert.equal(status(gladys).connected, false, 'no level at all: not connected');
});

test('what is in force follows the clock of the SLF (Date header), not a machine clock 3 h ahead', async (t) => {
  const { gladys } = await build(t, {
    start: END + 2 * HOUR,
    prepare: ({ slf, clock }) => {
      slf.date = () => new Date(clock.now() - 3 * HOUR).toUTCString();
    },
    devices: [DAVOS],
  });
  assert.equal(gladys.fake.lastState(F('level')), 3);
});

test('unknown, ambiguous, invalid and too many regions: said in the status', async (t) => {
  const { gladys } = await build(t, {
    config: { ...CONFIG, regions: 'Davos, Nowhere, val test, CH-4999, <b>' },
  });
  const { en } = status(gladys).message;
  assert.match(en, /"Nowhere" is not a warning region/);
  assert.match(en, /"CH-4999" is not a warning region/);
  assert.match(en, /"val test" matches several regions: .*CH-9002.*CH-9001.*Type the code/);
  assert.match(en, /Not a region name: \?b\?/);
  assert.equal(gladys.fake.discoveredDevices.length, 1);
});

test('nothing typed: nothing read, not connected; typing a region reads at once', async (t) => {
  const { gladys, clock, slf } = await build(t, { config: { language: 'en' } });
  await clock.advance(3 * HOUR);
  assert.equal(slf.requests.length, 0);
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /No region yet/);
  await gladys.fake.configUpdated(CONFIG);
  await clock.advance(SECOND);
  assert.equal(slf.requests.length, 1);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
});

test('the four languages: the URL, the headings, the names; a language is read at once, once', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  const heads = { fr: /^Niveau de danger 3 – marqué/, de: /^Gefahrenstufe 3 – erheblich/ };
  heads.it = /^Grado di pericolo 3 – marcato/;
  for (const [language, head] of Object.entries(heads)) {
    await gladys.fake.configUpdated({ ...CONFIG, language });
    await clock.advance(SECOND);
    assert.equal(slf.requests.at(-1).lang, language);
    assert.equal(slf.requests.at(-1).headers['If-None-Match'], undefined);
    assert.match(gladys.fake.lastState(F('bulletin')), head);
  }
  assert.equal(slf.requests.length, 4);
  // Back to a language read a moment ago: no request, the text says so.
  await gladys.fake.configUpdated(CONFIG);
  await clock.advance(SECOND);
  assert.equal(slf.requests.length, 4);
  assert.match(gladys.fake.lastState(F('bulletin')), /This bulletin is not in the chosen language/);
  await clock.advance(HOUR);
  assert.match(gladys.fake.lastState(F('bulletin')), /^Danger level 3/);
});

test('a restart shows the bulletin of /data while in force, confirmed 5 min after the last attempt', async (t) => {
  const store = createMemoryStore();
  const first = await build(t, { store, devices: [DAVOS] });
  await first.app.stop();
  assert.deepEqual(Object.keys(store.data.reading.bulletins).sort(), [DAVOS, BERNINA].sort());
  const added = first.gladys.fake.devices;
  const second = await build(t, { store, added, start: START + 2 * MINUTE });
  assert.equal(second.gladys.fake.lastState(F('level')), 3);
  assert.equal(second.gladys.fake.discoveredDevices.length, 2, 'names known from /data');
  await second.clock.advance(2 * MINUTE + 45 * SECOND);
  assert.equal(second.slf.requests.length, 0);
  await second.clock.advance(HOUR);
  assert.equal(second.slf.requests.length, 1);
  assert.ok(second.slf.requests[0].headers['If-None-Match']);
  assert.equal(second.slf.requests[0].status, 304);
  await second.app.stop();
  // Restarted after the end of the bulletin: unknown, not the old level.
  const third = await build(t, {
    store,
    added,
    start: END + MINUTE,
    prepare: ({ slf }) => {
      slf.route = () => reply(400, 'bad');
    },
  });
  assert.equal(third.gladys.fake.lastState(F('level')), -1);
});

test('/data unreadable: nothing read nor sent nor overwritten, the status says so, read again every 10 s', async (t) => {
  const store = createMemoryStore();
  store.unreadable = true;
  const { gladys, clock, slf } = await build(t, { store });
  assert.equal(slf.requests.length, 0);
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /\/data\) cannot be read/);
  const { loads } = store;
  await clock.advance(35 * SECOND);
  assert.ok(store.loads - loads >= 3 && store.loads - loads <= 4, `${store.loads - loads}`);
  assert.equal(store.saves, 0);
  await gladys.fake.configUpdated(CONFIG);
  const ack = await gladys.fake.action('test_connection');
  assert.match(ack.data.message.en, /\/data\) cannot be read/);
  store.unreadable = false;
  await clock.advance(11 * SECOND);
  assert.equal(slf.requests.length, 1);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
});

test('/data that never answers: said after 10 s, the start is not held for ever', async (t) => {
  const store = createMemoryStore();
  store.hang = true;
  const { gladys, clock } = await build(t, { store, connect: false });
  const connecting = gladys.connect();
  await settle(20);
  await clock.advance(11 * SECOND);
  assert.match(status(gladys).message.en, /\/data\) cannot be read/);
  await connecting;
});

test('getConfig() failing at the start: said, tried again without end, then all starts', async (t) => {
  const { gladys, clock, slf } = await build(t, { connect: false });
  const real = gladys.getConfig.bind(gladys);
  let calls = 0;
  let failing = true;
  // The first call is the one of the fake's connect(); the next ones are the app's.
  gladys.getConfig = async () => {
    calls += 1;
    if (calls > 1 && failing) throw new Error('Gladys unreachable');
    return real();
  };
  await gladys.connect();
  await settle(20);
  assert.match(status(gladys).message.en, /configuration could not be read from Gladys/);
  assert.equal(status(gladys).connected, false);
  await clock.advance(20 * MINUTE);
  const before = calls;
  await clock.advance(20 * MINUTE);
  assert.ok(calls - before >= 3 && calls - before <= 5, `every 5 min: ${calls - before}`);
  assert.equal(slf.requests.length, 0);
  failing = false;
  await clock.advance(6 * MINUTE);
  assert.equal(slf.requests.length, 1);
  assert.equal(status(gladys).connected, true);
});

test('a reconnection sends everything again without a request, even when getConfig() fails first', async (t) => {
  const { gladys, app, clock, slf } = await build(t, { devices: [DAVOS] });
  const sent = () => gladys.fake.requests.filter((r) => /state/.test(r.path)).length;
  gladys.fake.discoveredDevices.length = 0;
  const real = gladys.getConfig.bind(gladys);
  let failures = 1;
  gladys.getConfig = async () => {
    if (failures-- > 0) throw new Error('Gladys unreachable');
    return real();
  };
  const before = sent();
  await app.connected();
  assert.match(status(gladys).message.en, /configuration could not be read from Gladys/);
  assert.equal(status(gladys).connected, false);
  await clock.advance(6 * SECOND);
  assert.equal(status(gladys).connected, true);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  assert.ok(sent() > before, 'the states again');
  assert.equal(slf.requests.length, 1);
});

test('stop: the request in flight is cut, no timer nor request after; a hanging save does not hold it', async (t) => {
  const { gladys, clock, slf, app, store } = await build(t, { devices: [DAVOS] });
  slf.route = () => 'hang';
  await clock.advance(61 * MINUTE);
  assert.equal(slf.requests.length, 2);
  const { save } = store;
  store.save = () => new Promise(() => {});
  const stopping = app.stop();
  await clock.advance(3 * SECOND);
  await stopping;
  store.save = save;
  assert.equal(slf.aborted, 1);
  await settle(20);
  await clock.advance(DAY);
  await gladys.fake.action('test_connection');
  await gladys.fake.action('search_region', { query: 'Davos' });
  await gladys.fake.configUpdated({ ...CONFIG, language: 'fr' });
  await app.connected();
  await clock.advance(DAY);
  assert.equal(slf.requests.length, 2);
  assert.equal(clock.pending, 0, 'no timer left');
});

test('widget: valid in every language, whole parts, grey when unknown', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS, BERNINA] });
  slf.bulletins = [
    bulletin([DAVOS], 'high', {
      weatherReview: { comment: `<p>${'Long weather. '.repeat(200)}</p>` },
    }),
  ];
  await clock.advance(HOUR);
  const get = async (device, language) => {
    const ack = await gladys.fake.widgetGet('bulletin', { settings: { device }, language });
    const report = validateWidgetContent(ack.data.content);
    assert.deepEqual(report.errors ?? [], [], JSON.stringify(report));
    return ack.data.content.components;
  };
  for (const language of ['en', 'fr', 'de', 'it']) {
    const components = await get(dev(DAVOS), language);
    const tile = components.find((c) => c.type === 'value');
    assert.equal(tile.value, '4 / 5');
    assert.equal(tile.color, 'danger');
    const cards = components.find((c) => c.type === 'card-list').items;
    const weather = cards.map((c) => c.description).filter((d) => d.includes('Long weather'));
    assert.deepEqual(weather, [], 'a part too long is replaced, never cut');
    assert.ok(
      cards.some((c) => /too long to be shown here/.test(c.description) || language !== 'en'),
    );
    assert.match(components.at(-1).text, /WSL Institute for Snow and Avalanche Research SLF/);
    const unknown = await get(dev(BERNINA), language);
    assert.equal(unknown.find((c) => c.type === 'value').color, 'neutral');
    assert.equal(
      unknown.some((c) => c.type === 'card-list'),
      false,
    );
  }
  assert.match((await get('nope', 'fr'))[0].text, /Choisissez une région/);
});

test('scene action: the level and the bulletin, evaluated at the time of the call', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  const call = async (device = dev(DAVOS)) => gladys.fake.sceneAction('get_bulletin', { device });
  const out = (await call()).data.outputs;
  assert.equal(out.region, 'Davos');
  assert.equal(out.level, 3);
  assert.equal(out.valid_to, new Date(END).toISOString());
  assert.match(out.text, /Synthetic forecast\./);
  assert.match(out.link, /^https:\/\/www\.slf\.ch\/en\//);
  assert.equal((await call('nope')).success, false);
  assert.equal((await call(dev(BERNINA))).success, false, 'not added');
  await clock.advance(END - clock.now() + 1);
  const after = (await call()).data.outputs;
  assert.equal(after.level, -1);
  assert.equal(after.valid_to, '');
  assert.doesNotMatch(after.text, /Synthetic/);
  assert.ok(slf.requests.length < 10);
});

test('scene action just after the end, before the timer of the evaluation: not the old bulletin', async (t) => {
  const { app, gladys, clock } = await build(t, { devices: [DAVOS] });
  app.clearTimer(); // a late timer (busy machine)
  await clock.advance(END - clock.now() + 1);
  const { outputs } = (await gladys.fake.sceneAction('get_bulletin', { device: dev(DAVOS) })).data;
  assert.equal(outputs.level, -1);
  assert.doesNotMatch(outputs.text, /Synthetic/);
});

test('buttons: test paced and without a reading of its own; search in the regions known', async (t) => {
  const { gladys, clock, slf } = await build(t, { devices: [DAVOS] });
  const first = (await gladys.fake.action('test_connection')).data.message;
  assert.match(first.en, /4 regions known\. Davos \(CH-5123\): 3 – considerable/);
  const second = (await gladys.fake.action('test_connection')).data.message;
  assert.match(second.en, /^\(Same answer as a moment ago\.\)/);
  await clock.advance(31 * SECOND);
  const third = (await gladys.fake.action('test_connection')).data.message;
  assert.doesNotMatch(third.en, /Same answer/);
  const search = (await gladys.fake.action('search_region', { query: 'VAL TEST' })).data.message;
  assert.equal(search.en, 'Val Test inférieur: CH-9002\nVal Test supérieur: CH-9001');
  const none = (await gladys.fake.action('search_region', { query: 'zzz' })).data.message;
  assert.match(none.fr, /Aucune région avec « zzz »/);
  assert.equal(slf.requests.length, 1);
});

test('search before any region is typed: reads the bulletin once, then no more', async (t) => {
  const { gladys, slf, clock } = await build(t, { config: { language: 'en' } });
  slf.route = () => reply(400, 'bad');
  const search = async () =>
    (await gladys.fake.action('search_region', { query: 'davos' })).data.message.en;
  assert.match(await search(), /not known yet.*Reading failed/);
  await search();
  assert.equal(slf.requests.length, 1, 'never faster than the interval');
  slf.route = undefined;
  await clock.advance(HOUR);
  assert.equal(await search(), 'Davos: CH-5123');
  assert.equal(slf.requests.length, 2);
});

test('a device deleted: its states forgotten; nothing read once nothing is typed nor followed', async (t) => {
  const { gladys, clock, slf, app } = await build(t, { devices: [DAVOS] });
  await gladys.fake.configUpdated({ ...CONFIG, regions: '' });
  await gladys.fake.deviceDeleted(gladys.fake.devices.find((d) => d.external_id === dev(DAVOS)));
  await settle(10);
  assert.equal(app.views.size, 0);
  const { length } = slf.requests;
  await clock.advance(DAY);
  assert.equal(slf.requests.length, length);
});

test('two ratings (elevations, parts of the day): the highest is the level, both are shown', async (t) => {
  const { gladys } = await build(t, {
    prepare: ({ slf }) => {
      slf.bulletins = [
        bulletin([DAVOS], 'low', {
          dangerRatings: [
            rating('moderate', { validTimePeriod: 'earlier' }),
            rating('considerable', { validTimePeriod: 'later', elevation: { lowerBound: '2000' } }),
          ],
        }),
        bulletin([BERNINA], 'low'),
      ];
    },
    devices: [DAVOS],
  });
  assert.equal(gladys.fake.lastState(F('level')), 3);
  const text = gladys.fake.lastState(F('bulletin'));
  assert.match(text, /- 2 – moderate · earlier part of the period/);
  assert.match(text, /- 3 – considerable · later part of the period · Elevation: above 2000 m/);
});

test('a device added while the bulletin is known is shown at once, without a request', async (t) => {
  const { gladys, slf } = await build(t);
  await addDevice(gladys, BERNINA);
  assert.equal(gladys.fake.lastState(F('level', BERNINA)), 1);
  assert.equal(slf.requests.length, 1);
});
