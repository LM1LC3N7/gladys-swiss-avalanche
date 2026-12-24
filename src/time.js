// -----------------------------------------------------------------------------
// Times of the bulletin: the SLF writes them with their offset (UTC). Read
// strictly, shown in Swiss time whatever the zone of the Gladys machine. Pure.
// -----------------------------------------------------------------------------

const FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Zurich',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * An ISO time with its offset -> ms since the epoch; null when absent or
 * unreadable (never "now", never 0; a time without an offset is unreadable).
 */
export function parseTime(value) {
  const m = typeof value === 'string' ? ISO.exec(value) : null;
  if (!m) return null;
  const [year, month, day] = m.slice(1, 4).map(Number);
  // 31 April and the like: Date.parse would move them to the next month.
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** "2026-12-23 17:00" in Swiss time; "?" when there is no time. */
export function formatZurich(ms) {
  if (!Number.isFinite(ms)) return '?';
  const p = {};
  for (const { type, value } of FORMAT.formatToParts(new Date(ms))) p[type] = value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
