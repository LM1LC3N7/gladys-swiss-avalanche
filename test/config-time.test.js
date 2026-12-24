// The configuration as Gladys gives it, and the times of the bulletin.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, normalizeConfig } from '../src/config.js';
import { formatZurich, parseTime } from '../src/time.js';

test('configuration: defaults, bounds, separators, duplicates, junk', () => {
  for (const raw of [undefined, {}, { language: 'xx', poll_minutes: 'abc', regions: 7 }]) {
    const config = normalizeConfig(raw);
    assert.equal(config.language, DEFAULTS.language);
    assert.equal(config.pollMs, DEFAULTS.poll_minutes * 60_000);
  }
  assert.equal(normalizeConfig({ poll_minutes: 1 }).pollMs, 30 * 60_000);
  assert.equal(normalizeConfig({ poll_minutes: 999 }).pollMs, 120 * 60_000);
  assert.equal(normalizeConfig({ poll_minutes: '45' }).pollMs, 45 * 60_000);
  const { regions } = normalizeConfig({ regions: ' Davos;CH-7112\nBernina, davos ,, ' });
  assert.deepEqual(regions, ['Davos', 'CH-7112', 'Bernina']);
  const many = Array.from({ length: 100 }, (_, i) => `CH-${i + 1}`).join(',');
  const capped = normalizeConfig({ regions: many });
  assert.ok(capped.regions.length < 100 && capped.dropped === 100 - capped.regions.length);
});

test('times: with their offset only; shown in Swiss time, summer and winter', () => {
  assert.equal(parseTime('2026-12-23T16:00:00Z'), Date.UTC(2026, 11, 23, 16));
  assert.equal(parseTime('2026-12-23T17:00:00.000+01:00'), Date.UTC(2026, 11, 23, 16));
  for (const bad of [null, 0, '', '2026-12-23', '2026-12-23T16:00:00', '2026-02-30T10:00:00Z']) {
    assert.equal(parseTime(bad), null, String(bad));
  }
  assert.equal(formatZurich(Date.UTC(2026, 11, 23, 16)), '2026-12-23 17:00');
  assert.equal(formatZurich(Date.UTC(2026, 6, 1, 22)), '2026-07-02 00:00');
  assert.equal(formatZurich(null), '?');
  assert.equal(formatZurich(NaN), '?');
});
