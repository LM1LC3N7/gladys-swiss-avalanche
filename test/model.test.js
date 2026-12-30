// -----------------------------------------------------------------------------
// The bulletin read and the level of a region: absent, expired, unreadable
// is unknown with its reason, never a low level.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  htmlToText,
  nextChange,
  parseAnswer,
  readBulletin,
  readLevel,
  resolveRegions,
  searchRegions,
  shortText,
  viewRegion,
} from '../src/model.js';
import { DAY, END, START, bulletin, rating } from './helpers/app.js';

const ID = 'CH-5123';
const reading = (bulletins, extra = {}) => ({
  ...parseAnswer({ bulletins }, 'en'),
  complete: true,
  covered: new Set(),
  at: START,
  ...extra,
});
const view = (r, now = START, extra = {}) => viewRegion({ id: ID, reading: r, now, ...extra });

test('the level: the highest rating; an unknown value or none is no level', () => {
  const of = (...ratings) => {
    const { level, reason } = readLevel(ratings);
    return [level, reason];
  };
  const values = ['low', 'moderate', 'considerable', 'high', 'very_high'];
  values.forEach((value, i) => assert.deepEqual(of(rating(value)), [i + 1, null]));
  assert.deepEqual(of(rating('low'), rating('high'), rating('moderate')), [4, null]);
  assert.deepEqual(of(rating('high'), rating('extreme')), [null, 'unreadable']);
  assert.deepEqual(of(rating('toString')), [null, 'unreadable']);
  assert.deepEqual(of({}), [null, 'unreadable']);
  assert.deepEqual(of(null), [null, 'unreadable']);
  assert.deepEqual(of(rating('no_rating')), [null, 'not_rated']);
  assert.deepEqual(of(rating('low'), rating('no_rating')), [null, 'not_rated']);
  assert.deepEqual(of(rating('no_snow')), [null, 'no_snow']);
  assert.deepEqual(of(rating('no_snow'), rating('low')), [1, null]);
  assert.deepEqual(of(), [null, 'not_rated']);
  assert.equal(readLevel('x').level, null);
  const plus = rating('low', { customData: { CH: { subdivision: 'plus' } } });
  assert.equal(readLevel([rating('low'), plus]).subdivision, 'plus');
  assert.equal(readLevel([{ mainValue: 'low' }]).subdivision, null);
});

test('in force from its start to its end, excluded; then expired, before: future', () => {
  const r = reading([bulletin([ID], 'low')]);
  assert.equal(view(r, END - DAY).level, 1);
  assert.equal(view(r, END - 1).level, 1);
  for (const [now, reason] of [
    [END, 'expired'],
    [END - DAY - 1, 'future'],
  ]) {
    const v = view(r, now);
    assert.deepEqual([v.level, v.reason, v.bulletin], [null, reason, null]);
  }
  assert.equal(nextChange(r, [ID], START), END);
  assert.equal(nextChange(r, [ID], END), null);
  assert.equal(nextChange(null, [ID], START), null);
});

test('two bulletins in force: the last published; the higher level on a tie', () => {
  const at = (publicationTime) => ({ publicationTime });
  const older = bulletin([ID], 'high', at('2026-12-23T16:00:00Z'));
  const newer = bulletin([ID], 'low', at('2026-12-24T07:00:00Z'));
  assert.equal(view(reading([older, newer])).level, 1);
  assert.equal(view(reading([newer, older])).level, 1);
  const tie = bulletin([ID], 'low', at('2026-12-23T16:00:00Z'));
  assert.equal(view(reading([tie, older])).level, 4);
});

test('every way of not knowing has its reason', () => {
  const ok = reading([bulletin([ID], 'low')]);
  assert.equal(view(null).reason, 'not_read');
  assert.equal(view({ ...ok, complete: false }).reason, 'not_read', 'not covered by /data');
  assert.equal(view(ok, START, { doubt: 'stale' }).reason, 'stale');
  assert.equal(view(reading([])).reason, 'none');
  assert.equal(view(reading([bulletin(['CH-1'])])).reason, 'absent');
  assert.equal(view(reading([bulletin(['CH-1']), { regions: 7 }])).reason, 'unreadable');
  const broken = bulletin([ID], 'low', { validTime: { startTime: 'x' } });
  assert.equal(view(reading([bulletin([ID]), broken])).reason, 'unreadable');
  for (const r of [null, reading([])]) assert.equal(view(r).level, null);
});

test('a period unreadable, reversed or longer than a week: no bulletin', () => {
  const period = (startTime, endTime) =>
    readBulletin(bulletin([ID], 'low', { validTime: { startTime, endTime } }), 'en');
  assert.ok(period('2026-12-23T16:00:00Z', '2026-12-24T16:00:00Z'));
  assert.equal(period('2026-12-24T16:00:00Z', '2026-12-23T16:00:00Z'), null);
  assert.equal(period('2026-12-23T16:00:00', '2026-12-24T16:00:00'), null, 'no offset');
  assert.equal(period('2026-12-01T16:00:00Z', '2026-12-24T16:00:00Z'), null);
  assert.equal(readBulletin({}, 'en'), null);
});

test('an answer without a list, or with nothing readable, is an error', () => {
  const many = Array.from({ length: 1001 }, () => ({}));
  for (const json of [null, [], {}, { bulletins: {} }, { bulletins: [{}] }, { bulletins: many }]) {
    assert.throws(
      () => parseAnswer(json, 'en'),
      (err) => err.kind === 'bad_response',
    );
  }
  assert.equal(parseAnswer({ bulletins: [] }, 'en').empty, true);
  assert.equal(parseAnswer({ bulletins: [null, bulletin([ID])] }, 'en').lost, 1);
});

test('HTML to text: paragraphs, lists, entities; "<" of the text and nothing invisible', () => {
  const zero = String.fromCodePoint(0x200b);
  assert.equal(
    htmlToText(
      `<h1>T</h1><p>a&nbsp;&lt; b<br/>c ${zero}d</p><ul><li>x</li><li></li><li>y</li></ul>`,
    ),
    'T\na < b\nc d\n- x\n- y',
  );
  assert.equal(
    htmlToText('snow < 2000 m &#176; &#xE9; &unknown; &#xD800;'),
    'snow < 2000 m ° é &unknown;',
  );
  assert.equal(htmlToText('&amp;lt;b&amp;gt;'), '&lt;b&gt;', 'decoded once');
  assert.equal(htmlToText(undefined), '');
  assert.equal(shortText('a'.repeat(11), 10), null);
  assert.equal(shortText({}, 10), null);
});

test('regions: by code, exact name, part of a name, without accents; ambiguous is not guessed', () => {
  const regions = new Map([
    ['CH-1', 'Davos'],
    ['CH-2', 'Val Müstair'],
    ['CH-3', 'Val Test'],
    ['CH-4', 'Val Test Sud'],
  ]);
  const r = resolveRegions(['ch-1', 'mustair', 'val test', 'val', 'CH-9', 'nope'], regions);
  assert.deepEqual(r.found, ['CH-1', 'CH-2', 'CH-3']);
  assert.deepEqual(r.unknown, ['CH-9', 'nope']);
  assert.deepEqual(
    r.ambiguous.map((a) => [a.entry, a.matches.length]),
    [['val', 3]],
  );
  assert.deepEqual(r.partial, [{ entry: 'mustair', id: 'CH-2', name: 'Val Müstair' }]);
  const blind = resolveRegions(['CH-9', 'Davos'], new Map());
  assert.deepEqual([blind.found, blind.waiting], [['CH-9'], 1]);
  assert.deepEqual(
    searchRegions(regions, 'TEST').map((x) => x.id),
    ['CH-3', 'CH-4'],
  );
});
