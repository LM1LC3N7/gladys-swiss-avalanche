// -----------------------------------------------------------------------------
// The SLF bulletin (CAAML v5 as JSON) turned into plain objects, and the level
// of a region at a given time. Safety information: what is absent, expired or
// unreadable gives an UNKNOWN level with its reason, never a low one. Pure.
//
// A bulletin here:
//   { id, lang, validFrom, validTo, nextUpdate, published, unscheduled,
//     level (1-5 or null), reason, subdivision, parts: [{ title, body }] }
// `body: null` = a part too long to be shown (replaced by the link).
// -----------------------------------------------------------------------------

import { DAY, LANGUAGES, LEVELS, LIMITS } from './constants.js';
import { textsOf } from './i18n.js';
import { SlfError } from './http.js';
import { formatZurich, parseTime } from './time.js';

export const REGION_ID = /^CH-\d{1,6}$/;
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  deg: '°',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  agrave: 'à',
  acirc: 'â',
  ccedil: 'ç',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  icirc: 'î',
  iuml: 'ï',
  igrave: 'ì',
  ocirc: 'ô',
  ograve: 'ò',
  ugrave: 'ù',
  ucirc: 'û',
  Eacute: 'É',
  Egrave: 'È',
  Agrave: 'À',
};

/** Characters a card or a log must not hold (controls but the line feed, invisible ones). */
const CONTROL = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

function decodeEntity(whole, name) {
  if (name[0] !== '#') return ENTITIES[name] ?? whole;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return valid ? String.fromCodePoint(code) : ' ';
}

/** The HTML of the SLF as plain text: headings and paragraphs on lines, lists with "- ". */
export function htmlToText(html) {
  if (typeof html !== 'string') return '';
  return (
    html
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<br\b[^>]*>|<\/?(?:p|div|ul|ol|h[1-6]|tr|table)\b[^>]*>/gi, '\n')
      // A tag only: "<" before a digit or a space is the text itself ("< 2000 m").
      .replace(/<\/?[a-z][^>]*>|<!--.*?-->/gi, '')
      .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, decodeEntity)
      .replace(/\p{Zs}/gu, ' ')
      .replace(CONTROL, '')
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .filter((line) => line && line !== '-')
      .join('\n')
  );
}

/** One line of at most `max` characters, or null: names, codes (never the bulletin text). */
export function shortText(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = htmlToText(String(value)).replace(/\n/g, ' ');
  return text && text.length <= max ? text : null;
}

// ---- The danger level ---------------------------------------------------------------

/**
 * The level of the bulletin: the HIGHEST of its ratings (elevations, parts of
 * the day). One value this version does not know, or one part not rated -> no
 * level at all: it might be the highest.
 */
export function readLevel(ratings) {
  const all = list(ratings);
  if (!all.length) return { level: null, subdivision: null, reason: 'not_rated' };
  let best = null;
  let noSnow = false;
  let unrated = false;
  for (const rating of all) {
    const value = rating?.mainValue;
    if (value === 'no_snow') noSnow = true;
    else if (value === 'no_rating') unrated = true;
    else {
      const level = Object.hasOwn(LEVELS, value) ? LEVELS[value] : null;
      if (level === null) return { level: null, subdivision: null, reason: 'unreadable' };
      const mark = rating.customData?.CH?.subdivision;
      const subdivision = ['minus', 'neutral', 'plus'].includes(mark) ? mark : null;
      const rank = level * 4 + ['minus', 'neutral', 'plus'].indexOf(subdivision);
      if (!best || rank > best.rank) best = { level, subdivision, rank };
    }
  }
  if (best && !unrated) {
    return { level: best.level, subdivision: best.subdivision, reason: null };
  }
  return { level: null, subdivision: null, reason: noSnow && !best ? 'no_snow' : 'not_rated' };
}

// ---- The text -----------------------------------------------------------------------

const colon = (t) => t.colon ?? ':';
const PERIODS = ['all_day', 'earlier', 'later'];
const periodText = (t, period) => (PERIODS.includes(period) ? t[period] : shortText(period, 60));

function elevationText(t, elevation) {
  const bound = (value) => {
    const text = shortText(value, 40);
    return text && /^\d+$/.test(text) ? `${text} m` : text;
  };
  const lower = bound(elevation?.lowerBound);
  const upper = bound(elevation?.upperBound);
  return [lower && `${t.above} ${lower}`, upper && `${t.below} ${upper}`]
    .filter(Boolean)
    .join(', ');
}

const levelText = (t, value) =>
  Object.hasOwn(LEVELS, value ?? '')
    ? `${LEVELS[value]} – ${t.levels[LEVELS[value] - 1]}`
    : shortText(value, 60);

/** One rating or problem on one line: level, period, elevation, aspects, zone text. */
function detailLine(t, item, value) {
  const aspects = list(item?.aspects)
    .map((aspect) => t.aspect[aspect] ?? shortText(aspect, 10))
    .filter(Boolean);
  const extra = (label, text) => (text ? `${label}${colon(t)} ${text}` : null);
  const zone = htmlToText(item?.customData?.CH?.coreZoneText);
  return [
    levelText(t, value),
    periodText(t, item?.validTimePeriod),
    extra(t.elevation, elevationText(t, item?.elevation)),
    extra(t.aspects, aspects.join(', ')),
    extra(t.stability, shortText(item?.snowpackStability, 60)),
    extra(t.frequency, shortText(item?.frequency, 60)),
    extra(t.size, shortText(item?.avalancheSize, 60)),
    zone || null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The text of a section: highlights then comment, both whole. */
const sectionText = (section) =>
  typeof section === 'string'
    ? htmlToText(section)
    : [htmlToText(section?.highlights), htmlToText(section?.comment)].filter(Boolean).join('\n');

function problemParts(t, problems) {
  // Two problems can share one text: it is shown once, under both.
  const groups = new Map();
  for (const problem of list(problems)) {
    if (!isObject(problem)) continue;
    const comment = htmlToText(problem.comment);
    const type = problem.problemType;
    const name = t.problems[type] ?? shortText(type, 60) ?? '?';
    const group = groups.get(comment) ?? { names: [], lines: [], comment };
    if (!group.names.includes(name)) group.names.push(name);
    const detail = detailLine(t, problem, problem.dangerRatingValue);
    const line = `${name}${detail ? `${colon(t)} ${detail}` : ''}`;
    if (!group.lines.includes(line)) group.lines.push(line);
    groups.set(comment, group);
  }
  return [...groups.values()].map(({ names, lines, comment }) => ({
    title: `${t.problem}${colon(t)} ${names.join(', ')}`,
    body: [...lines.map((line) => `- ${line}`), comment].filter(Boolean).join('\n'),
  }));
}

function tendencyParts(t, raw) {
  return (Array.isArray(raw.tendency) ? raw.tendency : [raw.tendency])
    .filter((tendency) => isObject(tendency) || typeof tendency === 'string')
    .map((tendency) => {
      const from = parseTime(tendency.validTime?.startTime);
      const to = parseTime(tendency.validTime?.endTime);
      const kind = shortText(tendency.tendencyType, 60);
      const when = from && to ? `${formatZurich(from)} – ${formatZurich(to)}` : null;
      return {
        title: t.tendency,
        body: [[kind, when].filter(Boolean).join(' · '), sectionText(tendency)]
          .filter(Boolean)
          .join('\n'),
      };
    });
}

/** Every text of the bulletin, in reading order; a part too long keeps its title (body null). */
export function readParts(raw, lang) {
  const t = textsOf(lang);
  const ratings = list(raw.dangerRatings).filter(isObject);
  const parts = [{ title: t.highlights, body: sectionText(raw.highlights) }];
  // One rating for the whole period: the title says it already.
  const plain = (r) => !r.elevation && !list(r.aspects).length && r.validTimePeriod === 'all_day';
  if (ratings.length > 1 || (ratings.length === 1 && !plain(ratings[0]))) {
    parts.push({
      title: t.periods,
      body: ratings.map((rating) => `- ${detailLine(t, rating, rating.mainValue)}`).join('\n'),
    });
  }
  parts.push(...problemParts(t, raw.avalancheProblems));
  for (const key of ['avalancheActivity', 'snowpackStructure', 'travelAdvisory']) {
    parts.push({ title: t[key], body: sectionText(raw[key]) });
  }
  parts.push(...tendencyParts(t, raw));
  for (const key of ['weatherReview', 'weatherForecast']) {
    parts.push({ title: t[key], body: sectionText(raw[key]) });
  }
  const shown = parts
    .filter(({ body }) => body)
    .map(({ title, body }) => ({ title, body: body.length > LIMITS.part ? null : body }));
  if (shown.length <= LIMITS.parts) return shown;
  // Never seen: the parts beyond are one part "too long", with the link.
  return [...shown.slice(0, LIMITS.parts - 1), { title: '…', body: null }];
}

// ---- The answer ---------------------------------------------------------------------

/** One bulletin, or null when its period is unreadable: it cannot be said current. */
export function readBulletin(raw, asked) {
  const validFrom = parseTime(raw.validTime?.startTime);
  const validTo = parseTime(raw.validTime?.endTime);
  if (validFrom === null || validTo === null) return null;
  if (validTo <= validFrom || validTo - validFrom > 7 * DAY) return null;
  const given = typeof raw.lang === 'string' ? raw.lang.slice(0, 2).toLowerCase() : asked;
  const lang = LANGUAGES.includes(given) ? given : asked;
  return {
    id: shortText(raw.bulletinID, 100),
    lang,
    validFrom,
    validTo,
    nextUpdate: parseTime(raw.nextUpdate),
    published: parseTime(raw.publicationTime),
    unscheduled: raw.unscheduled === true,
    ...readLevel(raw.dangerRatings),
    parts: readParts(raw, lang),
  };
}

/**
 * The whole answer:
 * - bulletins: Map region id -> [bulletin]
 * - unreadable: Set of the regions with a bulletin that could not be read
 * - lost: bulletins of which not even the region could be read
 * - regions: Map id -> name
 * An answer without a `bulletins` list, or with nothing readable in it, is an
 * error: never "no bulletin".
 */
export function parseAnswer(json, asked) {
  if (!isObject(json) || !Array.isArray(json.bulletins)) {
    throw new SlfError('bad_response', 'no bulletin list');
  }
  if (json.bulletins.length > LIMITS.bulletins) {
    throw new SlfError('bad_response', 'too many bulletins');
  }
  const bulletins = new Map();
  const unreadable = new Set();
  const regions = new Map();
  let lost = 0;
  for (const raw of json.bulletins) {
    const places = isObject(raw)
      ? list(raw.regions).filter((r) => REGION_ID.test(r?.regionID ?? ''))
      : [];
    if (!places.length || places.length !== raw.regions.length) lost += 1;
    if (!places.length) continue;
    const bulletin = readBulletin(raw, asked);
    for (const { regionID: id, name } of places) {
      if (regions.size >= LIMITS.regions && !regions.has(id)) {
        lost += 1;
        continue;
      }
      regions.set(id, shortText(name, 80) ?? regions.get(id) ?? '');
      if (!bulletin) {
        unreadable.add(id);
        continue;
      }
      bulletins.set(id, [...(bulletins.get(id) ?? []), bulletin]);
    }
  }
  if (json.bulletins.length && !bulletins.size) {
    throw new SlfError('bad_response', 'no readable bulletin');
  }
  return { bulletins, unreadable, regions, lost, empty: json.bulletins.length === 0 };
}

// ---- The level now ------------------------------------------------------------------

const newest = (a, b) =>
  (b.published ?? b.validFrom) - (a.published ?? a.validFrom) || (b.level ?? 9) - (a.level ?? 9);

/**
 * What to show for a region at `now` (the time of the SLF, app.js):
 * { id, name, level, subdivision, reason, bulletin, readAt }. `bulletin` is
 * set only when it is in force: an old text is never shown as current.
 * `reading`: null, or { bulletins, unreadable, lost, empty, complete, covered, at }.
 * `doubt`: why the reading itself cannot be trusted ('stale', 'unconfirmed'), or null.
 */
export function viewRegion({ id, name = '', reading, now, doubt = null }) {
  const base = { id, name, level: null, subdivision: null, bulletin: null, readAt: null };
  const unknown = (reason) => ({ ...base, readAt: reading?.at ?? null, reason });
  if (!reading) return unknown('not_read');
  if (!reading.complete && !reading.covered.has(id)) return unknown('not_read');
  if (doubt) return unknown(doubt);
  // Part of the bulletins of this region could not be read: it might be the current one.
  if (reading.unreadable.has(id)) return unknown('unreadable');
  const all = reading.bulletins.get(id) ?? [];
  if (!all.length) {
    if (reading.empty) return unknown('none');
    return unknown(reading.lost ? 'unreadable' : 'absent');
  }
  const [bulletin] = all.filter((b) => b.validFrom <= now && now < b.validTo).sort(newest);
  if (!bulletin) return unknown(all.some((b) => b.validFrom > now) ? 'future' : 'expired');
  const { level, subdivision, reason } = bulletin;
  return { ...base, level, subdivision, reason, bulletin, readAt: reading.at };
}

/** The next time a view can change by itself (start or end of a bulletin), or null. */
export function nextChange(reading, ids, now) {
  let next = null;
  for (const id of ids) {
    for (const { validFrom, validTo } of reading?.bulletins.get(id) ?? []) {
      for (const at of [validFrom, validTo]) {
        if (at > now && (next === null || at < next)) next = at;
      }
    }
  }
  return next;
}

// ---- The region a user typed ----------------------------------------------------------

/** Lower case, without accents, one kind of apostrophe and of dash: for comparing names. */
export const normalizeName = (name) =>
  String(name)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’´`]/g, "'")
    .replace(/[‐‑–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/** The regions whose name or code holds the text, sorted by name. */
export function searchRegions(regions, text) {
  const wanted = normalizeName(text);
  return [...regions]
    .filter(([id, name]) => normalizeName(name).includes(wanted) || id.toLowerCase() === wanted)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The typed entries -> { found: [id], unknown: [entry], ambiguous: [{ entry, matches }],
 * partial: [{ entry, id, name }] (one region only, but not its exact name), waiting }.
 * A code is accepted as is while the list of the regions is not known.
 */
export function resolveRegions(entries, regions) {
  const found = new Set();
  const unknown = [];
  const ambiguous = [];
  const partial = [];
  let waiting = 0;
  for (const entry of entries) {
    const id = entry.toUpperCase();
    if (REGION_ID.test(id)) {
      if (!regions.size || regions.has(id)) found.add(id);
      else unknown.push(entry);
      continue;
    }
    if (!regions.size) {
      waiting += 1;
      continue;
    }
    const matches = searchRegions(regions, entry);
    const exact = matches.filter(({ name }) => normalizeName(name) === normalizeName(entry));
    const kept = exact.length ? exact : matches;
    if (kept.length === 1) {
      found.add(kept[0].id);
      if (!exact.length) partial.push({ entry, ...kept[0] });
    } else if (kept.length) ambiguous.push({ entry, matches: kept });
    else unknown.push(entry);
  }
  return { found: [...found], unknown, ambiguous, partial, waiting };
}
