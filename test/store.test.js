// -----------------------------------------------------------------------------
// FileStore on a real temporary directory: the state reaches the disk through
// a temporary file synced, a rename, and a sync of the directory (without it
// the rename may be lost on a power cut).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore, StoreUnreadable, normalizeMemory, readingToSave } from '../src/store.js';

test('save: temporary file synced, renamed, then the directory synced; mode 0600', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'swiss-avalanche-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const events = [];
  const fs = {
    readFile,
    stat,
    rename: async (from, to) => {
      events.push([
        'rename',
        from === join(dir, 'swiss-avalanche.json.tmp') && to === join(dir, 'swiss-avalanche.json'),
      ]);
      return rename(from, to);
    },
    open: async (path, ...args) => {
      const handle = await open(path, ...args);
      const kind = path === dir ? 'dir' : 'file';
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        events.push(['sync', kind]);
        return sync();
      };
      return handle;
    },
  };
  const store = new FileStore({ dir, fs });
  await store.save({ usage: { day: '2026-11-11', used: 42 } });
  assert.deepEqual(events, [
    ['sync', 'file'],
    ['rename', true],
    ['sync', 'dir'],
  ]);
  assert.deepEqual(await store.load(), { usage: { day: '2026-11-11', used: 42 } });
  assert.deepEqual(await readdir(dir), ['swiss-avalanche.json']);
  assert.equal((await stat(join(dir, 'swiss-avalanche.json'))).mode & 0o777, 0o600);
  assert.equal(
    JSON.parse(await readFile(join(dir, 'swiss-avalanche.json'), 'utf8')).usage.used,
    42,
  );
});

// load(): no chmod (skipped as root, in Docker): the failures come from an
// injected `fs` or from what the file holds, so every case runs as root too.

/** An `fs` whose stat and readFile fail with `code`; renames recorded. */
function failingRead(code) {
  const renames = [];
  const fail = async () => {
    throw Object.assign(new Error(code), { code });
  };
  return {
    renames,
    fs: {
      open,
      stat: fail,
      readFile: fail,
      rename: async (from, to) => {
        renames.push([from, to]);
      },
    },
  };
}

async function tempStore(t, fs) {
  const dir = await mkdtemp(join(tmpdir(), 'swiss-avalanche-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: new FileStore({ dir, ...(fs ? { fs } : {}) }) };
}

test('load: EACCES or EIO is unreadable (never empty), nothing moved; ENOENT is empty', async () => {
  for (const code of ['EACCES', 'EIO']) {
    const { fs, renames } = failingRead(code);
    const store = new FileStore({ dir: '/nowhere', fs });
    await assert.rejects(store.load(), (err) => {
      assert.ok(err instanceof StoreUnreadable, code);
      assert.match(err.message, new RegExp(code));
      return true;
    });
    assert.deepEqual(renames, [], code);
  }
  const { fs } = failingRead('ENOENT');
  assert.deepEqual(await new FileStore({ dir: '/nowhere', fs }).load(), {});
});

test('load: a directory in place of the file (EISDIR) is unreadable', async (t) => {
  const { dir, store } = await tempStore(t);
  await mkdir(join(dir, 'swiss-avalanche.json'));
  await assert.rejects(store.load(), StoreUnreadable);
  assert.deepEqual(await readdir(dir), ['swiss-avalanche.json']);
});

test('load: a file over 1 MB is unreadable, even valid JSON, and left in place', async (t) => {
  const { dir, store } = await tempStore(t);
  const big = JSON.stringify({ usage: [], pad: 'x'.repeat(1024 * 1024) });
  await writeFile(join(dir, 'swiss-avalanche.json'), big);
  await assert.rejects(store.load(), /too large/);
  assert.deepEqual(await readdir(dir), ['swiss-avalanche.json']);
});

test('load: the size is checked before the file is read (a huge file never in memory)', async () => {
  let reads = 0;
  const fs = {
    open,
    stat: async () => ({ size: 500 * 1024 * 1024, isDirectory: () => false }),
    readFile: async () => {
      reads += 1;
      return '{}';
    },
    rename: async () => {},
  };
  await assert.rejects(new FileStore({ dir: '/nowhere', fs }).load(), /too large/);
  assert.equal(reads, 0);
});

test('load: torn JSON, an array or a number is moved to .bad and read as empty', async (t) => {
  for (const text of ['{"usage":[[1,2]', '[[1,2]]', '42']) {
    const { dir, store } = await tempStore(t);
    await writeFile(join(dir, 'swiss-avalanche.json'), text);
    assert.deepEqual(await store.load(), {}, text);
    assert.deepEqual(await readdir(dir), ['swiss-avalanche.json.bad'], text);
    assert.equal(await readFile(join(dir, 'swiss-avalanche.json.bad'), 'utf8'), text);
  }
});

test('load: a torn file that cannot be moved to .bad is unreadable (never overwritten)', async (t) => {
  const { dir } = await tempStore(t);
  await writeFile(join(dir, 'swiss-avalanche.json'), '{"torn');
  const fs = {
    open,
    readFile,
    stat,
    rename: async () => {
      throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
    },
  };
  const store = new FileStore({ dir, fs });
  await assert.rejects(
    store.load(),
    (err) => err instanceof StoreUnreadable && /EROFS/.test(err.message),
  );
  assert.equal(await readFile(join(dir, 'swiss-avalanche.json'), 'utf8'), '{"torn');
});

// --- The state read back: every part checked, nothing trusted --------------------

const NOW = Date.UTC(2026, 11, 20, 9);
const saved = (extra = {}) => ({
  id: 'b',
  lang: 'en',
  validFrom: NOW - 3_600_000,
  validTo: NOW + 3_600_000,
  nextUpdate: null,
  published: null,
  unscheduled: false,
  level: 3,
  reason: null,
  subdivision: 'plus',
  parts: [{ title: 'T', body: 'text\nmore' }],
  ...extra,
});
const reading = (extra = {}) => ({
  at: NOW - 1000,
  serverAt: NOW - 1000,
  lang: 'en',
  etag: '"x"',
  covered: ['CH-1', 'CH-2', 'CH-3', 'bad'],
  bulletins: {
    'CH-1': [saved()],
    'CH-2': [saved(), saved({ level: 9 })],
    'CH-9': [saved()],
  },
  unreadable: ['CH-3', 7],
  lost: 0,
  empty: false,
  ...extra,
});

test('normalizeMemory: junk dropped, future dates brought back, a damaged bulletin is not guessed', () => {
  const event = { key: 'danger_level_reached', data: { device: 'd', level: 3 } };
  const memory = normalizeMemory(
    {
      pause: { until: NOW + 99 * 3_600_000, streak: 3 },
      attempts: { en: NOW + 5000, fr: NOW - 5, xx: 1, de: 'x' },
      regions: { 'CH-1': 'Davos', 'x-1': 'no', 'CH-2': 7 },
      reading: reading(),
      outbox: {
        [`CH-1|${NOW}|3`]: { event, until: NOW, tries: 1 },
        [`CH-1|${NOW}|2`]: { event: { key: 'other', data: {} }, until: NOW, tries: 1 },
        [`CH-1|${NOW}|4`]: { event: { ...event, data: { a: null } }, until: NOW, tries: 1 },
        bad: { event, until: NOW, tries: 1 },
      },
      fired: { [`CH-1|${NOW}|2`]: NOW, 'CH-1|1|9': NOW, bad: NOW },
    },
    NOW,
  );
  assert.deepEqual(memory.pause, { until: NOW + 6 * 3_600_000, streak: 3 });
  assert.deepEqual(memory.attempts, { en: NOW, fr: NOW - 5 });
  assert.deepEqual([...memory.regions], [['CH-1', 'Davos']]);
  assert.deepEqual([...memory.reading.covered], ['CH-1', 'CH-3'], 'CH-2 damaged: read again');
  assert.deepEqual([...memory.reading.bulletins.keys()], ['CH-1']);
  assert.deepEqual([...memory.reading.unreadable], ['CH-3']);
  assert.deepEqual(Object.keys(memory.outbox), [`CH-1|${NOW}|3`]);
  assert.deepEqual(Object.keys(memory.fired), [`CH-1|${NOW}|2`]);
});

test('normalizeMemory: one field out of shape and the bulletin is not shown', () => {
  const bad = [
    { level: 0 },
    { level: null, reason: 'other' },
    { validTo: NOW - 9 * 3_600_000 },
    { validFrom: 'x' },
    { lang: 'nl' },
    { parts: 'x' },
    { parts: [{ title: 'T' }] },
    { parts: [{ title: 'T', body: 'x'.repeat(12_001) }] },
  ];
  for (const extra of bad) {
    const memory = normalizeMemory(
      { reading: reading({ covered: ['CH-1'], bulletins: { 'CH-1': [saved(extra)] } }) },
      NOW,
    );
    assert.equal(memory.reading.covered.size, 0, JSON.stringify(extra).slice(0, 80));
  }
  const kept = normalizeMemory(
    {
      reading: reading({ bulletins: { 'CH-1': [saved({ parts: [{ title: 'T', body: null }] })] } }),
    },
    NOW,
  );
  assert.equal(kept.reading.bulletins.get('CH-1')[0].parts[0].body, null, 'a part too long');
});

test('readingToSave: the regions kept only; back and forth unchanged', () => {
  const full = {
    ...reading(),
    complete: true,
    covered: new Set(),
    bulletins: new Map([
      ['CH-1', [saved()]],
      ['CH-9', [saved()]],
    ]),
    unreadable: new Set(['CH-3', 'CH-4']),
  };
  const out = readingToSave(full, new Set(['CH-1', 'CH-3']));
  assert.deepEqual(out.covered, ['CH-1', 'CH-3']);
  assert.deepEqual(Object.keys(out.bulletins), ['CH-1']);
  assert.deepEqual(out.unreadable, ['CH-3']);
  const back = normalizeMemory(JSON.parse(JSON.stringify({ reading: out })), NOW).reading;
  assert.deepEqual(back.bulletins.get('CH-1'), [saved()]);
  assert.equal(back.complete, false);
  assert.equal(readingToSave(null, new Set()), null);
});

test('normalizeMemory: nothing, or junk, is an empty state', () => {
  for (const raw of [null, {}, { reading: [], fired: 'x', regions: 3, pause: { until: 'x' } }]) {
    const memory = normalizeMemory(raw, NOW);
    assert.equal(memory.pause, null);
    assert.equal(memory.reading, null);
    assert.deepEqual(memory.attempts, {});
    assert.equal(memory.regions.size, 0);
    assert.deepEqual(memory.fired, {});
  }
});
