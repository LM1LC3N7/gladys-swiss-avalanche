// -----------------------------------------------------------------------------
// A bulletin is never cut in the middle: a part that does not fit is replaced
// by a line with the link to the official bulletin, the others stay whole.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulletinParts, joinParts } from '../src/i18n.js';
import { readBulletin, readParts } from '../src/model.js';
import { LANGUAGES, LIMITS } from '../src/constants.js';
import { START, bulletin } from './helpers/app.js';

const ID = 'CH-5123';
const long = (word, length) => `${`${word} `.repeat(Math.ceil(length / (word.length + 1)))}END`;
const viewOf = (raw) => {
  const b = readBulletin(raw, 'en');
  return {
    id: ID,
    name: 'Davos',
    level: b.level,
    subdivision: null,
    reason: null,
    bulletin: b,
    readAt: START,
  };
};
const raw = (snow, weather) =>
  bulletin([ID], 'considerable', {
    snowpackStructure: { comment: `<p>${snow}</p>` },
    weatherReview: { comment: `<p>${weather}</p>` },
  });

test('whatever the size, every part is whole or replaced; the text fits and keeps the warning', () => {
  for (const lang of LANGUAGES) {
    for (let size = 200; size <= 13_000; size += 640) {
      const [snow, weather] = [long('alpha', size), long('omega', size)];
      const content = bulletinParts(viewOf(raw(snow, weather)), lang);
      for (const max of [LIMITS.eventText, LIMITS.actionText, LIMITS.stateText]) {
        const text = joinParts(content, max, lang);
        assert.ok(text.length <= max, `${lang} ${size} ${max}: ${text.length}`);
        for (const part of [snow, weather]) {
          const first = part.slice(0, 12);
          assert.ok(!text.includes(first) || text.includes(part), `${lang} ${size} ${max}: cut`);
        }
        assert.ok(text.includes('https://www.slf.ch/'), 'the link stays');
      }
    }
  }
});

test('the parts left out are counted, with the link, before the source', () => {
  const link = 'https://example.org/';
  const parts = ['head', 'a'.repeat(300), 'b'.repeat(300), 'c'.repeat(300), 'source'];
  const text = joinParts({ parts, link }, 500, 'en');
  assert.equal(
    text,
    `head\n\n${parts[1]}\n\n2 more part(s) of this bulletin do not fit here. Read all of it: ${link}\n\nsource`,
  );
});

test('in the largest text everything is there, in every language', () => {
  for (const lang of LANGUAGES) {
    const content = bulletinParts(viewOf(raw(long('alpha', 3000), long('omega', 3000))), lang);
    const text = joinParts(content, LIMITS.stateText, lang);
    assert.ok(text.includes(long('alpha', 3000)) && text.includes(long('omega', 3000)));
    assert.match(text, /Synthetic forecast\./);
  }
});

test('a part longer than its bound keeps its title with a null body; too many parts: said', () => {
  const parts = readParts(raw(long('alpha', 12_100), 'x'), 'en');
  assert.equal(parts.find((p) => p.title === 'Snowpack')?.body ?? null, null);
  assert.equal(parts.filter((p) => p.body === null).length, 1);
  const problems = Array.from({ length: 80 }, (_, i) => ({
    problemType: 'wind_slab',
    comment: `text ${i}`,
  }));
  const many = readParts({ avalancheProblems: problems }, 'en');
  assert.equal(many.length, LIMITS.parts);
  assert.equal(many.at(-1).body, null);
});

test('two problems with the same text: shown once under both; French spacing before the colon', () => {
  const problem = (problemType) => ({
    problemType,
    comment: 'Shared text.',
    dangerRatingValue: 'high',
  });
  const avalancheProblems = [problem('wind_slab'), problem('new_snow')];
  const [part, ...rest] = readParts({ avalancheProblems }, 'fr');
  assert.equal(rest.length, 0);
  assert.match(part.title, / : .*, /);
  assert.equal(part.body.split('Shared text.').length, 2);
  assert.equal(part.body.split('\n').length, 3);
});
