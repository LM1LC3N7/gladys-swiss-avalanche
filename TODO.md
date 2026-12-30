# TODO

## Before announcing

- [ ] Install on a real Gladys 5.3+: `gi install` was **not run** (the sandbox was
      unstable on 2026-12-24). Check Discovery, the device cards (level -1 to 5 and
      the long text), the widget, the trigger and the action in a message.
- [ ] Follow a change of bulletin live at 17:00: German first, translations by
      18:00, and what the API answers between the two.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store.

## Limits (not seen live)

- [ ] Read live on 2026-12-24 only (135 regions, levels of that day): no level 5,
      no "no snow", no two-part day, no unscheduled edition, no summer answer.
- [ ] The answer outside winter (`bulletins: []`) follows the documentation.
- [ ] `highlights`, `travelAdvisory` and `avalancheActivity`: shapes read from the
      CAAML schema.
- [ ] A 429 or a 5xx of the SLF: tested on a fake server only.

## Decisions

- **Version 0.1.0** by hand (package.json, lock, manifest, `docker_image`).
- **Unknown is -1, never 0** (0 reads as "no danger"), with its reason in the name
  feature. "Below 3" is true for -1: the docs give the two right ways to write the
  condition (core: one box = OR, boxes one after the other = AND).
- **The level is the highest rating** of the bulletin; a rating value this version
  does not know, or "no rating" next to a level, makes the level unknown (it might
  be the highest). A rise during the day given only in the text is not guessed:
  said in the docs and in the description of the trigger.
- **An old bulletin is not shown again** once expired, not even "as a reminder".
  Unknown too when the SLF has not confirmed it for max(3 h, 3 intervals), or
  within 6 min of a restart (the clock of the machine may be late).
- **In force** is decided on the clock of the SLF (`Date` header moved on by the
  monotonic clock, plus the jumps ahead of the wall clock: a sleep of the machine,
  a clock set right). Evaluated every minute at least, on a timer of its own.
- **Pace**: one request for the whole country per interval and language (60 min,
  30 to 120), moved to 1-4 min (random, per run) after the end of a bulletin or its
  announced update. ETag sent back (304). After a failure, or a bulletin expired
  with no new one: 5, 15, 30 min, then every interval; the count is in /data. After
  a restart: a confirmation, 5 min after the last attempt at least. A pause (429,
  5xx) always wins, and a 429, another 4xx or a file too large skips the short waits.
- **Memory**: the whole country stays in memory (a region added later needs no
  request); /data keeps only the regions followed or offered.
- **A part is never cut**: too long, it is replaced by the link. Bounds: 12,000
  characters per part, 16,000 in the text feature, 9000 in the scene action, 2000
  per card, 1000 in a scene event.
- **Avalanche problems with the same text** are shown once, under both names.
- **One language** for the bulletin and the device names; the widget's own labels
  follow the user's language.
- **Scene event key** = region, end of the period, level: the morning update (same
  end) does not fire again. Saved to an outbox before it is sent; dropped when the
  bulletin ends or the level falls; waits while the level is unknown. If /data
  cannot be written, it is sent all the same (an alert matters more than a double),
  once per process: a restart may send it once more. Said in the status.
- **Device names**: 30 characters; a longer name, or one shared by two regions,
  gives way to the start of the name and the code of the region.
- **Widget colors**: the SDK has too few for 5 levels (2 = 3, 4 = 5): said in the
  docs, the number and the word tell them apart.
- **Outside winter** (no bulletin at all): connected, levels -1.
- **No logo**: CC BY 4.0 gives no right on trademarks. The cover has none; not
  official, not affiliated, not endorsed is said in the store description, the
  configuration screen, README, docs and THIRD_PARTY_NOTICES.md.
- **No brand as a display name** (a test checks it): SLF only in the attribution,
  the links and the explanations.
- **No `keywords`** in the manifest (rule of the lots). Search words for the store
  text: avalanche, SLF, snow, Switzerland, neige, Suisse, Lawine, valanghe.
- `countries: ["CH"]`, `gladys_version: ">=5.3.0"`, categories `environment`,
  `security`.

## Ideas

- The evolution of the danger (`dangerRatingEvolution`) once documented.
- The snow and weather measurements of the SLF stations (another API).

## Next patch

Next patch: document that an event Gladys accepted but whose answer was lost may be sent twice
