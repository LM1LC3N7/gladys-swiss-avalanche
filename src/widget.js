// -----------------------------------------------------------------------------
// The dashboard widget "bulletin" of a region: the level in its colour, the
// validity, then one card per part of the bulletin. A part is shown whole or
// replaced by the link (Gladys shows 2000 characters in a card); the parts
// beyond 8 cards are counted, with the link. Pure.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { LIMITS } from './constants.js';
import {
  attributionLine,
  bulletinParts,
  levelName,
  levelWord,
  textsOf,
  validityLine,
} from './i18n.js';
import { formatZurich } from './time.js';

const { NEUTRAL, SUCCESS, WARNING, DANGER } = WIDGET_COLORS;
const COLORS = [NEUTRAL, SUCCESS, WARNING, WARNING, DANGER, DANGER];
/** An unknown level is grey: never the green of a low one. */
export const colorOf = (level) => COLORS[level ?? 0] ?? NEUTRAL;

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const text = (value) => ({ type: 'text', text: value, variant: 'body' });

export function bulletinWidget(view, language) {
  const { bulletin, level } = view;
  const t = textsOf(language);
  const { link } = bulletinParts(view, language);
  const components = [
    { type: 'text', text: cut(view.name || view.id, 40), variant: 'heading' },
    {
      type: 'value',
      value: level === null ? cut(t.unknown, 12) : `${level} / 5`,
      label: cut(level === null ? t.danger : levelWord(language, level), 24),
      icon: level !== null && level >= 3 ? 'alert-triangle' : 'info',
      color: colorOf(level),
    },
  ];
  if (level === null) {
    components.push(text(cut(`${levelName(language, view)}. ${t.notNoDanger}`, 300)));
  }
  if (!bulletin) {
    components.push(text(`${t.see} ${link}`));
    return { ttl_seconds: 300, components };
  }
  const update =
    bulletin.nextUpdate === null ? '' : `. ${t.next} ${formatZurich(bulletin.nextUpdate)}`;
  components.push(text(`${validityLine(language, bulletin)}${update}`));
  const cards = bulletin.parts.map(({ title, body }) => {
    const whole = body !== null && body.length <= LIMITS.cardText;
    return {
      title: cut(title, 60),
      description: whole ? body : `${t.tooLong} ${link}`,
      links: [{ url: link, label: t.see.replace(/ ?:$/, '') }],
    };
  });
  if (cards.length) {
    components.push({ type: 'card-list', display: 'list', items: cards.slice(0, LIMITS.cards) });
  }
  if (cards.length > LIMITS.cards) {
    components.push(text(`${t.left(cards.length - LIMITS.cards)} ${link}`));
  }
  components.push(text(cut(`${attributionLine(language)} ${t.decide} ${link}`, 500)));
  return { ttl_seconds: 300, components };
}
