// -----------------------------------------------------------------------------
// The scene trigger "danger_level_reached". Pure.
//
// When the level in force of a region is 2 or more, one event per level mark
// reached, once per bulletin period (its END: the morning update of the SLF
// replaces the evening bulletin with the same end, and does not fire the same
// mark again). The trigger field `min_level` is matched by equality, so "at
// least 3" is the event of mark 3. A level that rises sends the marks newly
// reached; an unknown level sends nothing.
// -----------------------------------------------------------------------------

import { DAY, LIMITS, SCENE_TRIGGERS } from './constants.js';
import { bulletinParts, joinParts, levelName } from './i18n.js';

const FIRST_MARK = 2;

/** "CH-1234|<end>|3" -> { region, validTo, mark }. */
export function parseKey(key) {
  const [region, validTo, mark] = key.split('|');
  return { region, validTo: Number(validTo), mark: Number(mark) };
}

/** [{ key (to save first), until (end of the period), event: { key, data } }]. */
export function levelEvents({ deviceId, view, sent, language }) {
  const { bulletin, level } = view;
  if (!bulletin || level === null) return [];
  const content = bulletinParts(view, language);
  const out = [];
  for (let mark = FIRST_MARK; mark <= level; mark += 1) {
    const key = `${view.id}|${bulletin.validTo}|${mark}`;
    if (sent[key]) continue;
    out.push({
      key,
      until: bulletin.validTo,
      event: {
        key: SCENE_TRIGGERS.LEVEL,
        data: {
          device: deviceId,
          min_level: String(mark),
          level,
          level_name: levelName(language, view),
          region: view.name || view.id,
          title: content.title,
          text: joinParts(content, LIMITS.eventText, language),
          valid_from: new Date(bulletin.validFrom).toISOString(),
          valid_to: new Date(bulletin.validTo).toISOString(),
          link: content.link,
        },
      },
    });
  }
  return out;
}

/** Keys of periods that ended more than a day ago are forgotten. */
export const pruneFired = (fired, now) =>
  Object.fromEntries(Object.entries(fired).filter(([key]) => parseKey(key).validTo > now - DAY));
