// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code, so a key renamed on one side only fails here. No version is
// written here: it is read from package.json.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DEFAULTS } from '../src/config.js';
import {
  ACTIONS,
  LANGUAGES,
  POLL_MINUTES,
  SCENE_ACTIONS,
  SCENE_TRIGGERS,
  USER_AGENT,
  VERSION,
  WIDGETS,
} from '../src/constants.js';
import { deviceName, textsOf } from '../src/i18n.js';
import { buildDevice } from '../src/devices.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const handlers = read('src/handlers.js');
const pkg = JSON.parse(read('package.json'));

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, entry] of node.entries()) yield* texts(entry, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

test('the store basics; one version everywhere, never written in the code', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.ok(manifest.name.length <= 30);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(
    manifest.docker_image,
    `ghcr.io/lm1lc3n7/gladys-swiss-avalanche:${manifest.version}`,
  );
  assert.equal(manifest.version, pkg.version);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  assert.equal(VERSION, pkg.version);
  assert.ok(USER_AGENT.startsWith(`gladys-swiss-avalanche/${pkg.version} (+https://github.com/`));
  assert.equal(pkg.scripts.test, 'node --test --test-timeout=60000');
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.countries, ['CH']);
  assert.equal(manifest.gladys_version, '>=5.3.0');
  assert.deepEqual(manifest.categories, ['environment', 'security']);
  assert.equal(manifest.keywords, undefined);
  assert.equal(manifest.location, undefined, 'no house location needed');
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/LM1LC3N7/gladys-swiss-avalanche/main/cover.png',
  );
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    const docs = read(`docs/${lang}.md`);
    assert.ok(docs.length >= 300, `docs/${lang}.md is too short for the store`);
    assert.match(docs, /not[\s>]+affiliated[\s>]+with|sans[\s>]+lien[\s>]+avec/i);
    assert.match(
      docs,
      /never[\s>]+tested[\s>]+with[\s>]+a[\s>]+real|jamais[\s>]+testée?[\s>]+avec[\s>]+un[\s>]+vra/i,
    );
  }
  for (const file of [
    'docs/en.md',
    'docs/fr.md',
    'README.md',
    'CHANGELOG.md',
    'TODO.md',
    'CLAUDE.md',
  ]) {
    assert.doesNotMatch(read(file), /chiffré|chiffrement|chiffrer|encrypt|hachage/i, file);
  }
  for (const [path, text] of texts(manifest)) {
    for (const lang of ['en', 'fr']) {
      assert.doesNotMatch(text[lang] ?? '', /chiffré|chiffrement|chiffrer|encrypt|hachage/i, path);
    }
  }
  assert.match(read('LICENSE'), /Apache License\s+Version 2\.0/);
  assert.doesNotMatch(read('LICENSE'), /Copyright 20\d\d [A-Z]/, 'no name in LICENSE');
  assert.ok(existsSync(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url)));
  assert.match(read('Dockerfile'), /COPY LICENSE THIRD_PARTY_NOTICES\.md/);
  assert.match(read('Dockerfile'), /COPY package\.json/, 'the version is read from package.json');
});

test('every text is in English and French', () => {
  for (const [path, text] of texts(manifest)) {
    for (const lang of ['en', 'fr']) assert.ok(text[lang]?.trim(), `${path} needs ${lang}`);
  }
});

test('the configuration matches the code; no secret, no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(DEFAULTS)) {
    assert.ok(fields[key], `${key} is not in the config_schema`);
    assert.deepEqual(fields[key].default, value, key);
  }
  for (const field of manifest.config_schema) {
    assert.doesNotMatch(field.key, /^gladys_/, field.key);
    assert.notEqual(field.type, 'secret', 'the API is open: no key');
    if (field.placeholder) assert.equal(typeof field.placeholder, 'object', field.key);
    if (field.type === 'section') {
      for (const lang of ['en', 'fr']) assert.ok(field.description[lang].length <= 1000);
      assert.ok(field.links.every((l) => l.url.startsWith('https://')));
    }
  }
  assert.deepEqual(
    fields.language.options.map((o) => o.value),
    LANGUAGES,
  );
  assert.deepEqual(
    [fields.poll_minutes.min, fields.poll_minutes.max],
    [POLL_MINUTES.min, POLL_MINUTES.max],
  );
  // The attribution, in the configuration screen.
  for (const lang of ['en', 'fr']) {
    assert.match(
      fields.intro.description[lang],
      /WSL Institute for Snow and Avalanche Research SLF/,
    );
    assert.match(fields.intro.description[lang], /www\.slf\.ch/);
  }
  // The codes of the placeholder exist (seen in the real answer).
  assert.match(fields.regions.placeholder.en, /Davos, CH-7112/);
});

test('actions, scene trigger, scene action and widget: the keys of the code, each with its handler', () => {
  assert.deepEqual(manifest.actions.map((a) => a.key).sort(), Object.values(ACTIONS).sort());
  for (const name of Object.keys(ACTIONS)) {
    assert.ok(handlers.includes(`onAction(ACTIONS.${name}`), `ACTIONS.${name} has no handler`);
  }
  for (const action of manifest.actions) {
    assert.ok(action.timeout_seconds >= 5 && action.timeout_seconds <= 120);
  }
  assert.deepEqual(
    manifest.scene_actions.map((a) => a.key),
    Object.values(SCENE_ACTIONS),
  );
  assert.ok(handlers.includes('onSceneAction(SCENE_ACTIONS.BULLETIN'));
  assert.deepEqual(
    manifest.widgets.map((w) => w.key),
    Object.values(WIDGETS),
  );
  assert.ok(handlers.includes('onWidgetGet(WIDGETS.BULLETIN'));
  assert.deepEqual(
    manifest.scene_triggers.map((s) => s.key),
    Object.values(SCENE_TRIGGERS),
  );
  const trigger = manifest.scene_triggers[0];
  const fields = Object.fromEntries(trigger.fields.map((f) => [f.key, f]));
  assert.deepEqual(
    fields.min_level.options.map((o) => o.value),
    ['2', '3', '4', '5'],
  );
  assert.equal(fields.device.source, 'devices');
  assert.ok(trigger.fields.length <= 10 && trigger.variables.length <= 20);
  const outputs = manifest.scene_actions[0].outputs.map((o) => o.key);
  assert.deepEqual(outputs, [
    'region',
    'level',
    'level_name',
    'text',
    'valid_from',
    'valid_to',
    'link',
  ]);
  for (const widget of manifest.widgets) {
    for (const lang of ['en', 'fr']) {
      assert.ok(widget.label[lang].length >= 3 && widget.label[lang].length <= 30);
      assert.ok(widget.description[lang].length <= 100);
    }
  }
});

test('no brand as a name: SLF and WSL only to attribute the data; not official everywhere', () => {
  const brand = /\b(?:slf|wsl|white risk)\b/i;
  assert.doesNotMatch(manifest.name, brand);
  const names = [
    ...manifest.widgets.map((w) => w.label),
    ...manifest.scene_triggers.map((s) => s.label),
    ...manifest.scene_actions.map((s) => s.label),
    ...manifest.actions.map((a) => a.label),
  ];
  for (const label of names)
    for (const lang of ['en', 'fr']) assert.doesNotMatch(label[lang], brand);
  for (const file of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    const text = read(file);
    assert.match(text, /WSL Institute for Snow and Avalanche Research SLF/, file);
    assert.match(text, /www\.slf\.ch/, file);
    assert.match(text, /CC BY 4\.0/, file);
    assert.match(text, /not[\s>]+affiliated|sans[\s>]+lien/i, file);
  }
});

test('the devices: names of 30 characters at most, read only, no switch; accepted by the fake Gladys', async () => {
  const gladys = createFakeGladys();
  await gladys.connect();
  const devices = [];
  for (const language of LANGUAGES) {
    devices.push(buildDevice(gladys, { id: 'CH-5123', name: 'Davos' }, language));
    devices.push(buildDevice(gladys, { id: 'CH-9001', name: 'x'.repeat(40) }, language));
    devices.push(buildDevice(gladys, { id: 'CH-9002', name: '' }, language));
  }
  for (const device of devices) {
    assert.ok(device.name.length <= 30, device.name);
    for (const feature of device.features) {
      assert.ok(feature.name.length > 0 && feature.name.length <= 30, feature.name);
      assert.equal(feature.read_only, true);
      assert.notEqual(feature.category, 'switch');
      assert.notEqual(feature.type, 'binary');
      for (const key of ['name', 'min', 'max', 'read_only', 'has_feedback']) {
        assert.notEqual(feature[key], undefined, `${feature.external_id} ${key}`);
      }
      assert.equal(feature.supported_options, undefined);
    }
  }
  await gladys.publishDiscoveredDevices(devices.slice(0, 3));
});

test('two regions never get the same device name, however long or alike', () => {
  const long = 'Vallée synthétique très longue';
  const regions = [
    ['CH-1001', `${long} nord`],
    ['CH-1002', `${long} sud`],
    ['CH-1003', 'Côté nord de la vallée'],
    ['CH-1004', 'Côté nord de la vallée'],
    ['CH-1005', 'Alpe'],
    ['CH-1006', 'Alpe'],
    ['CH-1007', ''],
    ['CH-1008', ''],
  ];
  for (const language of LANGUAGES) {
    const names = regions.map(([id, name]) => {
      const twin = regions.some(([other, n]) => other !== id && n === name);
      return deviceName(language, { id, name }, twin);
    });
    assert.equal(new Set(names).size, names.length, names.join(' / '));
    for (const name of names) assert.ok(name.length <= 30, name);
    assert.match(deviceName(language, { id: 'CH-1001', name: long }), /CH-1001$/);
  }
  const title = { en: /after this/, fr: /après cette/, de: /nach diesem/, it: /dopo questo/ };
  for (const language of LANGUAGES) assert.match(textsOf(language).tendency, title[language]);
});
