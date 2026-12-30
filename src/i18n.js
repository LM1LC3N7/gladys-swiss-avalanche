// -----------------------------------------------------------------------------
// Texts in the four languages of the SLF (bulletin, devices, scenes, cards),
// and the {en, fr} messages of the status and of the buttons. Pure.
// -----------------------------------------------------------------------------

import { ATTRIBUTION, UNKNOWN_LEVEL, linkOf } from './constants.js';
import { formatZurich } from './time.js';

const T = {
  en: {
    device: 'Avalanche – ',
    level: 'Danger level (-1: unknown)',
    levelName: 'Danger level (name)',
    bulletin: 'Avalanche bulletin',
    levels: ['low', 'moderate', 'considerable', 'high', 'very high'],
    unknown: 'Unknown',
    danger: 'Danger level',
    valid: 'Valid',
    from: 'from',
    to: 'to',
    published: 'Published',
    next: 'Next update announced',
    unscheduled: 'Unscheduled edition',
    zone: '(Swiss time)',
    periods: 'Danger levels in the period',
    problem: 'Avalanche problem',
    all_day: 'whole period',
    earlier: 'earlier part of the period',
    later: 'later part of the period',
    above: 'above',
    below: 'below',
    elevation: 'Elevation',
    aspects: 'Aspects',
    stability: 'Snowpack stability',
    frequency: 'Frequency',
    size: 'Avalanche size',
    highlights: 'Highlights',
    snowpackStructure: 'Snowpack',
    avalancheActivity: 'Avalanche activity',
    travelAdvisory: 'Travel advisory',
    tendency: 'Tendency (after this period)',
    weatherReview: 'Weather review',
    weatherForecast: 'Weather forecast',
    problems: {
      new_snow: 'new snow',
      wind_slab: 'wind slab',
      persistent_weak_layers: 'persistent weak layers',
      wet_snow: 'wet snow',
      gliding_snow: 'gliding snow',
      favourable_situation: 'favourable situation',
      no_distinct_avalanche_problem: 'no distinct avalanche problem',
    },
    aspect: { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SW', W: 'W', NW: 'NW' },
    otherLanguage:
      'This bulletin is not in the chosen language (not given by the SLF, or not read yet).',
    tooLong: 'This part is too long to be shown here. Read it in the official bulletin:',
    left: (n) => `${n} more part(s) of this bulletin do not fit here. Read all of it:`,
    source: 'Source',
    edited: 'CC BY 4.0, text laid out again by an unofficial integration',
    read: 'Read',
    decide: 'Decide only with the official bulletin and your own assessment on site:',
    notNoDanger: 'This does not mean “no danger”.',
    see: 'Official bulletin:',
    reasons: {
      expired: 'the last bulletin has expired',
      future: 'the bulletin is not in force yet',
      none: 'no bulletin in force (usual outside winter)',
      absent: 'no bulletin in force for this region',
      unreadable: 'the bulletin of this region could not be read',
      not_rated: 'the SLF gives no danger level, or not for the whole region or period',
      no_snow: 'the SLF reports no snow, without a danger level',
      stale: 'the SLF has not been reachable for hours',
      unconfirmed: 'the bulletin kept before the restart is not confirmed by the SLF yet',
      not_read: 'the bulletin has not been read yet',
    },
  },
  fr: {
    // A space before the colon in French.
    colon: ' :',
    device: 'Avalanches – ',
    level: 'Niveau de danger (-1 inconnu)',
    levelName: 'Niveau de danger (texte)',
    bulletin: "Bulletin d'avalanches",
    levels: ['faible', 'limité', 'marqué', 'fort', 'très fort'],
    unknown: 'Inconnu',
    danger: 'Niveau de danger',
    valid: 'Valable',
    from: 'du',
    to: 'au',
    published: 'Publié',
    next: 'Prochaine mise à jour annoncée',
    unscheduled: "Édition hors de l'horaire habituel",
    zone: '(heure suisse)',
    periods: 'Niveaux de danger sur la période',
    problem: 'Problème avalancheux',
    all_day: 'toute la période',
    earlier: 'première partie de la période',
    later: 'seconde partie de la période',
    above: 'au-dessus de',
    below: 'au-dessous de',
    elevation: 'Altitude',
    aspects: 'Expositions',
    stability: 'Stabilité du manteau neigeux',
    frequency: 'Fréquence',
    size: "Taille d'avalanche",
    highlights: 'En bref',
    snowpackStructure: 'Manteau neigeux',
    avalancheActivity: 'Activité avalancheuse',
    travelAdvisory: 'Conseils de déplacement',
    tendency: 'Tendance (après cette période)',
    weatherReview: 'Rétrospective météo',
    weatherForecast: 'Prévisions météo',
    problems: {
      new_snow: 'neige fraîche',
      wind_slab: 'neige soufflée',
      persistent_weak_layers: 'couches fragiles persistantes',
      wet_snow: 'neige mouillée',
      gliding_snow: 'neige glissante',
      favourable_situation: 'situation favorable',
      no_distinct_avalanche_problem: 'pas de problème avalancheux marqué',
    },
    aspect: { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SO', W: 'O', NW: 'NO' },
    otherLanguage:
      "Ce bulletin n'est pas dans la langue choisie (non fournie par le SLF, ou pas encore lue).",
    tooLong: "Cette partie est trop longue pour s'afficher ici. À lire dans le bulletin officiel :",
    left: (n) => `${n} autre(s) partie(s) de ce bulletin ne tiennent pas ici. Tout lire :`,
    source: 'Source',
    edited: 'CC BY 4.0, texte remis en page par une intégration non officielle',
    read: 'Lu',
    decide: 'Ne décidez que sur le bulletin officiel et votre propre évaluation sur place :',
    notNoDanger: 'Cela ne veut pas dire « aucun danger ».',
    see: 'Bulletin officiel :',
    reasons: {
      expired: 'le dernier bulletin a expiré',
      future: "le bulletin n'est pas encore en vigueur",
      none: 'aucun bulletin en vigueur (habituel hors hiver)',
      absent: 'aucun bulletin en vigueur pour cette région',
      unreadable: "le bulletin de cette région n'a pas pu être lu",
      not_rated:
        'le SLF ne donne pas de niveau de danger, ou pas pour toute la région ou la période',
      no_snow: "le SLF signale l'absence de neige, sans niveau de danger",
      stale: 'le SLF est injoignable depuis des heures',
      unconfirmed: "le bulletin gardé avant le redémarrage n'est pas encore confirmé par le SLF",
      not_read: "le bulletin n'a pas encore été lu",
    },
  },
  de: {
    device: 'Lawinen – ',
    level: 'Gefahrenstufe (-1 unbekannt)',
    levelName: 'Gefahrenstufe (Text)',
    bulletin: 'Lawinenbulletin',
    levels: ['gering', 'mässig', 'erheblich', 'gross', 'sehr gross'],
    unknown: 'Unbekannt',
    danger: 'Gefahrenstufe',
    valid: 'Gültig',
    from: 'von',
    to: 'bis',
    published: 'Veröffentlicht',
    next: 'Nächste Aktualisierung angekündigt',
    unscheduled: 'Ausserplanmässige Ausgabe',
    zone: '(Schweizer Zeit)',
    periods: 'Gefahrenstufen im Zeitraum',
    problem: 'Lawinenproblem',
    all_day: 'ganzer Zeitraum',
    earlier: 'erster Teil des Zeitraums',
    later: 'zweiter Teil des Zeitraums',
    above: 'oberhalb von',
    below: 'unterhalb von',
    elevation: 'Höhenlage',
    aspects: 'Expositionen',
    stability: 'Schneedeckenstabilität',
    frequency: 'Häufigkeit',
    size: 'Lawinengrösse',
    highlights: 'Das Wichtigste',
    snowpackStructure: 'Schneedecke',
    avalancheActivity: 'Lawinenaktivität',
    travelAdvisory: 'Verhaltenshinweise',
    tendency: 'Tendenz (nach diesem Zeitraum)',
    weatherReview: 'Wetterrückblick',
    weatherForecast: 'Wetterprognose',
    problems: {
      new_snow: 'Neuschnee',
      wind_slab: 'Triebschnee',
      persistent_weak_layers: 'Altschnee',
      wet_snow: 'Nassschnee',
      gliding_snow: 'Gleitschnee',
      favourable_situation: 'günstige Situation',
      no_distinct_avalanche_problem: 'kein ausgeprägtes Lawinenproblem',
    },
    aspect: { N: 'N', NE: 'NO', E: 'O', SE: 'SO', S: 'S', SW: 'SW', W: 'W', NW: 'NW' },
    otherLanguage:
      'Dieses Bulletin ist nicht in der gewählten Sprache (vom SLF nicht geliefert oder noch nicht gelesen).',
    tooLong: 'Dieser Teil ist zu lang für die Anzeige. Im offiziellen Bulletin lesen:',
    left: (n) => `${n} weitere(r) Teil(e) dieses Bulletins passen hier nicht. Alles lesen:`,
    source: 'Quelle',
    edited: 'CC BY 4.0, Text von einer inoffiziellen Integration neu dargestellt',
    read: 'Gelesen',
    decide: 'Nur mit dem offiziellen Bulletin und eigener Beurteilung vor Ort entscheiden:',
    notNoDanger: 'Das heisst nicht «keine Gefahr».',
    see: 'Offizielles Bulletin:',
    reasons: {
      expired: 'das letzte Bulletin ist abgelaufen',
      future: 'das Bulletin ist noch nicht gültig',
      none: 'kein gültiges Bulletin (ausserhalb des Winters üblich)',
      absent: 'kein gültiges Bulletin für diese Region',
      unreadable: 'das Bulletin dieser Region war nicht lesbar',
      not_rated:
        'das SLF gibt keine Gefahrenstufe an, oder nicht für die ganze Region oder den ganzen Zeitraum',
      no_snow: 'das SLF meldet keinen Schnee, ohne Gefahrenstufe',
      stale: 'das SLF ist seit Stunden nicht erreichbar',
      unconfirmed: 'das vor dem Neustart gespeicherte Bulletin ist vom SLF noch nicht bestätigt',
      not_read: 'das Bulletin wurde noch nicht gelesen',
    },
  },
  it: {
    device: 'Valanghe – ',
    level: 'Grado di pericolo (-1 ignoto)',
    levelName: 'Grado di pericolo (testo)',
    bulletin: 'Bollettino valanghe',
    levels: ['debole', 'moderato', 'marcato', 'forte', 'molto forte'],
    unknown: 'Sconosciuto',
    danger: 'Grado di pericolo',
    valid: 'Valido',
    from: 'dal',
    to: 'al',
    published: 'Pubblicato',
    next: 'Prossimo aggiornamento annunciato',
    unscheduled: "Edizione fuori dall'orario abituale",
    zone: '(ora svizzera)',
    periods: 'Gradi di pericolo nel periodo',
    problem: 'Problema valanghivo',
    all_day: 'tutto il periodo',
    earlier: 'prima parte del periodo',
    later: 'seconda parte del periodo',
    above: 'sopra',
    below: 'sotto',
    elevation: 'Quota',
    aspects: 'Esposizioni',
    stability: 'Stabilità del manto nevoso',
    frequency: 'Frequenza',
    size: 'Dimensione delle valanghe',
    highlights: 'In breve',
    snowpackStructure: 'Manto nevoso',
    avalancheActivity: 'Attività valanghiva',
    travelAdvisory: 'Consigli di comportamento',
    tendency: 'Tendenza (dopo questo periodo)',
    weatherReview: 'Retrospettiva meteo',
    weatherForecast: 'Previsioni meteo',
    problems: {
      new_snow: 'neve fresca',
      wind_slab: 'neve ventata',
      persistent_weak_layers: 'strati deboli persistenti',
      wet_snow: 'neve bagnata',
      gliding_snow: 'valanghe di slittamento',
      favourable_situation: 'situazione favorevole',
      no_distinct_avalanche_problem: 'nessun problema valanghivo evidente',
    },
    aspect: { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SO', W: 'O', NW: 'NO' },
    otherLanguage:
      'Questo bollettino non è nella lingua scelta (non fornita dall’SLF o non ancora letta).',
    tooLong:
      'Questa parte è troppo lunga per essere mostrata. Da leggere nel bollettino ufficiale:',
    left: (n) => `Altre ${n} parti di questo bollettino non stanno qui. Leggere tutto:`,
    source: 'Fonte',
    edited: 'CC BY 4.0, testo reimpaginato da un’integrazione non ufficiale',
    read: 'Letto',
    decide: 'Decidere solo con il bollettino ufficiale e la propria valutazione sul posto:',
    notNoDanger: 'Questo non significa «nessun pericolo».',
    see: 'Bollettino ufficiale:',
    reasons: {
      expired: "l'ultimo bollettino è scaduto",
      future: 'il bollettino non è ancora in vigore',
      none: "nessun bollettino in vigore (normale fuori dall'inverno)",
      absent: 'nessun bollettino in vigore per questa regione',
      unreadable: 'il bollettino di questa regione non è leggibile',
      not_rated:
        "l'SLF non indica alcun grado di pericolo, o non per tutta la regione o tutto il periodo",
      no_snow: "l'SLF segnala assenza di neve, senza grado di pericolo",
      stale: "l'SLF non è raggiungibile da ore",
      unconfirmed: "il bollettino salvato prima del riavvio non è ancora confermato dall'SLF",
      not_read: 'il bollettino non è ancora stato letto',
    },
  },
};

export const textsOf = (language) => T[language] ?? T.en;

const NAME_MAX = 30;

/**
 * The name of a device: 30 characters at most. A region whose name does not
 * fit, or whose name another region has too (`twin`), keeps its code: two
 * regions never get the same device name.
 */
export function deviceName(language, { id, name }, twin = false) {
  const full = `${textsOf(language).device}${name || id}`;
  if (full.length <= NAME_MAX && !(twin && name)) return full;
  const coded = `${name} ${id}`;
  if (coded.length <= NAME_MAX) return coded;
  return `${name.slice(0, NAME_MAX - id.length - 2).trimEnd()}… ${id}`;
}

const SUBDIVISION = { minus: '-', neutral: '=', plus: '+' };

/** "3 – considerable (3=)"; "Unknown – <reason>" without a level. */
export function levelName(language, { level, subdivision = null, reason = null }) {
  const t = textsOf(language);
  if (level === null) return `${t.unknown} – ${t.reasons[reason] ?? t.reasons.unreadable}`;
  const mark = SUBDIVISION[subdivision];
  return `${level} – ${t.levels[level - 1]}${mark ? ` (${level}${mark})` : ''}`;
}

/** "considerable", for a tile. */
export const levelWord = (language, level) =>
  level === null ? textsOf(language).unknown : textsOf(language).levels[level - 1];

export const attributionLine = (language) => {
  const t = textsOf(language);
  return `${t.source}${t.colon ?? ':'} ${ATTRIBUTION}, www.slf.ch, ${t.edited}.`;
};

/** "Valid from 2026-12-23 17:00 to 2026-12-24 17:00 (Swiss time)". */
export function validityLine(language, { validFrom, validTo }) {
  const t = textsOf(language);
  return `${t.valid} ${t.from} ${formatZurich(validFrom)} ${t.to} ${formatZurich(validTo)} ${t.zone}`;
}

export const regionLabel = ({ id, name }) => (name ? `${name} (${id})` : id);

/**
 * The parts of the bulletin of a region, first the title: never one of them
 * is cut. Without a current level: why, that it is not "no danger", the link.
 * `view`: { id, name, level, subdivision, reason, bulletin, readAt } (model.js).
 */
export function bulletinParts(view, language) {
  const { bulletin } = view;
  // The headings follow the language of the text the SLF gave.
  const lang = bulletin?.lang ?? language;
  const t = textsOf(lang);
  const link = linkOf(lang);
  const title = `${t.danger} ${levelName(lang, view)} – ${regionLabel(view)}`;
  if (!bulletin) {
    return { title, link, parts: [title, `${t.notNoDanger} ${t.see} ${link}`] };
  }
  const head = [
    title,
    validityLine(lang, bulletin),
    bulletin.published === null ? null : `${t.published} ${formatZurich(bulletin.published)}`,
    bulletin.nextUpdate === null ? null : `${t.next} ${formatZurich(bulletin.nextUpdate)}`,
    bulletin.unscheduled ? t.unscheduled : null,
    lang === language ? null : textsOf(language).otherLanguage,
    view.level === null ? t.notNoDanger : null,
  ];
  const parts = [head.filter(Boolean).join('\n')];
  for (const { title: name, body } of bulletin.parts) {
    parts.push(`${name}\n${body ?? `${t.tooLong} ${link}`}`);
  }
  parts.push(
    [
      `${t.decide} ${link}`,
      attributionLine(lang),
      Number.isFinite(view.readAt) ? `${t.read} ${formatZurich(view.readAt)} ${t.zone}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return { title, link, parts };
}

/**
 * Whole parts joined, `max` characters at most. The last part (source, link)
 * is always kept; the parts that do not fit are counted in a note with the
 * link, never cut.
 */
export function joinParts({ parts, link }, max, language) {
  const note = (n) => `${textsOf(language).left(n)} ${link}`;
  const whole = parts.join('\n\n');
  if (whole.length <= max) return whole;
  const last = parts.length > 2 ? parts.at(-1) : null;
  const body = last === null ? parts : parts.slice(0, -1);
  for (let n = body.length - 1; n > 0; n -= 1) {
    const text = [...body.slice(0, n), note(body.length - n), last].filter(Boolean).join('\n\n');
    if (text.length <= max) return text;
  }
  // Not even the head and the source: the head and the note, or the note.
  const short = `${parts[0]}\n\n${note(parts.length - 1)}`;
  return short.length <= max ? short : note(parts.length);
}

/** The value of the level feature. */
export const levelState = (level) => level ?? UNKNOWN_LEVEL;

// ---- Status and buttons, {en, fr} ---------------------------------------------------

/** Joins {en, fr} messages with a space, the empty ones left out. */
export const both = (...messages) => {
  const kept = messages.filter(Boolean);
  return { en: kept.map((m) => m.en).join(' '), fr: kept.map((m) => m.fr).join(' ') };
};

const ERRORS = {
  timeout: { en: 'the SLF does not answer in time', fr: 'le SLF ne répond pas à temps' },
  network: { en: 'the SLF cannot be reached', fr: 'le SLF est injoignable' },
  rate_limited: { en: 'the SLF asks to slow down', fr: 'le SLF demande de ralentir' },
  unavailable: { en: 'the SLF service is down', fr: 'le service du SLF est en panne' },
  http: { en: 'unexpected answer of the SLF', fr: 'réponse inattendue du SLF' },
  size: { en: 'the answer of the SLF is too large', fr: 'la réponse du SLF est trop grosse' },
  bad_response: {
    en: 'the answer of the SLF is unreadable',
    fr: 'la réponse du SLF est illisible',
  },
};

/** Why a read failed. */
export function errorText(err) {
  const known = ERRORS[err?.kind] ?? { en: 'unexpected error', fr: 'erreur inattendue' };
  const more = err?.status ? ` (HTTP ${err.status})` : '';
  return { en: known.en + more, fr: known.fr + more };
}

const minutes = (ms) => {
  const n = Math.max(1, Math.ceil(ms / 60_000));
  return n < 90 ? `${n} min` : `${Math.ceil(n / 60)} h`;
};
const names = (matches) =>
  matches.slice(0, 5).map(regionLabel).join(', ') + (matches.length > 5 ? '…' : '');

const SEARCH = {
  en: 'The "Search a region" button gives the names and the codes.',
  fr: 'Le bouton « Chercher une région » donne les noms et les codes.',
};

export const S = {
  configUnread: {
    en: 'The configuration could not be read from Gladys: tried again shortly.',
    fr: "La configuration n'a pas pu être lue dans Gladys : nouvel essai sous peu.",
  },
  storeUnreadable: {
    en: 'The memory of the integration (/data) cannot be read: nothing is read from the SLF until it can. Tried again every 10 seconds.',
    fr: "La mémoire de l'intégration (/data) est illisible : rien n'est lu au SLF d'ici là. Nouvel essai toutes les 10 secondes.",
  },
  noRegion: {
    en:
      'No region yet: type one or more warning regions of the SLF (name or code, e.g. Davos). ' +
      SEARCH.en,
    fr:
      'Aucune région : saisissez une ou plusieurs régions du SLF (nom ou code, ex. Davos). ' +
      SEARCH.fr,
  },
  noDevice: (n) => ({
    en: `${n} region(s) found: add them in the Discovery tab.`,
    fr: `${n} région(s) trouvée(s) : ajoutez-les dans l'onglet Découverte.`,
  }),
  notRead: {
    en: 'The bulletin has not been read yet.',
    fr: "Le bulletin n'a pas encore été lu.",
  },
  unconfirmed: {
    en: 'The bulletin kept before the restart is not confirmed by the SLF yet: the levels are unknown.',
    fr: "Le bulletin gardé avant le redémarrage n'est pas encore confirmé par le SLF : les niveaux sont inconnus.",
  },
  storeNotSaved: {
    en: 'The memory of the integration (/data) cannot be written: the levels and the scene events go on, but a restart may send a scene event again. Tried again every minute.',
    fr: "La mémoire de l'intégration (/data) ne peut pas être écrite : les niveaux et les événements de scène continuent, mais un redémarrage peut renvoyer un événement de scène. Nouvel essai chaque minute.",
  },
  ok: (n, at) => ({
    en: `Bulletin read ${formatZurich(at)} (Swiss time), ${n} region(s) followed.`,
    fr: `Bulletin lu ${formatZurich(at)} (heure suisse), ${n} région(s) suivie(s).`,
  }),
  offSeason: {
    en: 'The SLF has no bulletin in force: usual outside winter. The levels are unknown, which is not "no danger".',
    fr: "Le SLF n'a aucun bulletin en vigueur : habituel hors hiver. Les niveaux sont inconnus, ce qui ne veut pas dire « aucun danger ».",
  },
  unknownLevels: (n) => ({
    en: `No current level for ${n} region(s): the bulletin text says why.`,
    fr: `Pas de niveau actuel pour ${n} région(s) : le texte du bulletin dit pourquoi.`,
  }),
  failing: (err, at, stale) => ({
    en:
      `Reading failed since ${formatZurich(at)} (Swiss time): ${err.en}. ` +
      (stale
        ? 'The levels are unknown.'
        : 'The last bulletin read is shown as long as it is in force.'),
    fr:
      `Lecture en échec depuis ${formatZurich(at)} (heure suisse) : ${err.fr}. ` +
      (stale
        ? 'Les niveaux sont inconnus.'
        : 'Le dernier bulletin lu est affiché tant qu’il est en vigueur.'),
  }),
  paused: (ms) => ({
    en: `Next try in ${minutes(ms)} at the earliest.`,
    fr: `Prochain essai dans ${minutes(ms)} au plus tôt.`,
  }),
  unknown: (entry) => ({
    en: `"${entry}" is not a warning region of the SLF. ${SEARCH.en}`,
    fr: `« ${entry} » n'est pas une région du SLF. ${SEARCH.fr}`,
  }),
  ambiguous: (entry, matches) => ({
    en: `"${entry}" matches several regions: ${names(matches)}. Type the code.`,
    fr: `« ${entry} » correspond à plusieurs régions : ${names(matches)}. Saisissez le code.`,
  }),
  partial: ({ entry, id, name }) => ({
    en: `"${entry}" was read as ${regionLabel({ id, name })}.`,
    fr: `« ${entry} » a été compris comme ${regionLabel({ id, name })}.`,
  }),
  waiting: (n) => ({
    en: `${n} name(s) not checked yet: the list of the regions comes with the first bulletin (outside winter there may be none; a code works at once).`,
    fr: `${n} nom(s) pas encore vérifié(s) : la liste des régions vient avec le premier bulletin (hors hiver il peut ne pas y en avoir ; un code marche tout de suite).`,
  }),
  invalid: (entries) => ({
    en: `Not a region name: ${entries.join(', ')}.`,
    fr: `Pas un nom de région : ${entries.join(', ')}.`,
  }),
  dropped: (n) => ({
    en: `${n} region(s) beyond the limit of 10 are left out.`,
    fr: `${n} région(s) au-delà de la limite de 10 sont laissées de côté.`,
  }),
  eventRefused: (status) => ({
    en: `Gladys refused a scene event (HTTP ${status}).`,
    fr: `Gladys a refusé un événement de scène (HTTP ${status}).`,
  }),
  tooSoon: {
    en: '(Same answer as a moment ago.)',
    fr: "(Même réponse qu'il y a un instant.)",
  },
  region: (view, language) => {
    const line = (lang) => `${regionLabel(view)}: ${levelName(lang, view)}.`;
    return { en: line(language), fr: line(language) };
  },
  regionsKnown: (n) => ({ en: `${n} regions known.`, fr: `${n} régions connues.` }),
  searchEmpty: {
    en: 'The list of the regions is not known yet: it comes with the first bulletin read. Outside winter there may be none.',
    fr: "La liste des régions n'est pas encore connue : elle vient avec le premier bulletin lu. Hors hiver il peut ne pas y en avoir.",
  },
  searchNone: (text) => ({
    en: `No region with "${text}" in its name.`,
    fr: `Aucune région avec « ${text} » dans son nom.`,
  }),
  searchMore: (n) => ({
    en: `… and ${n} more: type more letters.`,
    fr: `… et ${n} de plus : saisissez plus de lettres.`,
  }),
  pickDevice: {
    en: 'Pick a region in the settings of the widget (its device must be added in the Discovery tab first).',
    fr: "Choisissez une région dans les réglages du widget (son appareil doit d'abord être ajouté dans l'onglet Découverte).",
  },
};
