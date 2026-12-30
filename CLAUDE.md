# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** of type `device`: a Node.js service
(Node 22+, ESM, no build step) in its own sandboxed Docker container, talking to
Gladys through `@gladysassistant/integration-sdk` (^0.16.1). It reads the open
avalanche bulletin of the **SLF** (aws.slf.ch, CAAML v5 as JSON, no key, CC BY 4.0)
and turns the bulletin of the warning regions typed in the configuration into
devices (level, name, whole text), a scene trigger, a scene action and a widget.
Unofficial: not affiliated with the SLF nor the WSL.

## Commands

```bash
npm install
npm test                       # node --test (gi test on the VM)
npm run lint
npm run format:check
npm run audit                  # npm audit --omit=dev
node scripts/mutants.mjs [i,j] # mutation check (one at a time, memcap)
node scripts/cover.mjs cover.png
```

Run `format:check`, `lint`, `test` and `audit` before every commit.

## Architecture

```
index.js          SDK wiring only (src/handlers.js, then connect())
src/handlers.js   every handler, shared with the tests
src/app.js        AvalancheApp: config, /data, the cycle (pace, pause), the
                  evaluation (in force, stale), states, scene events, status,
                  scene action, widget, buttons
src/model.js      the answer -> bulletins (every part, in order), the level of a
                  region now with its reason, the regions typed (pure)
src/time.js       ISO times with their offset, shown in Swiss time (pure)
src/http.js       the only network access (bounded HTTPS GET), errors
src/store.js      FileStore (/data/swiss-avalanche.json), repair of what it reads
src/config.js     the configuration, bounded (pure)
src/devices.js    devices, feature keys, external ids (pure)
src/triggers.js   the scene events (pure)
src/widget.js     the "bulletin" widget (pure)
src/publisher.js  states to Gladys within 300 a minute
src/i18n.js       texts in en, fr, de, it; joinParts; status ({ en, fr })
src/constants.js  URL, limits, timings, manifest keys
test/helpers/     a fake SLF (synthetic bulletins), virtual and real clocks
```

## Rules that must not regress

- **Safety information**: expired, absent, unreadable, not rated or not confirmed
  for max(3 h, 3 intervals), or not within 6 min of a restart = level -1 with its
  reason, and the old text is gone. The evaluation has its own timer and never
  waits for a reading, a write to /data or a scene event.
  Never 0, never "no danger". An HTML page, torn JSON, an answer without a
  `bulletins` list or with nothing readable in it are errors, not "no bulletin".
- **A bulletin is never cut in the middle**: `joinParts` leaves out whole parts and
  says so with the link; a part over its bound has a null body.
- **Attribution** "WSL Institute for Snow and Avalanche Research SLF, www.slf.ch,
  CC BY 4.0" + "laid out again" in every bulletin text, the widget, the
  configuration screen, the docs, README and THIRD_PARTY_NOTICES.md. No logo.
- **Pace**: one request at a time, one per interval and language, whatever the
  trigger (button, save, device, reconnection). Sooner only after a failure or an
  expired bulletin (5, 15, 30 min) and to confirm /data after a restart, never
  within 5 min of the last attempt. The attempt and the count of failures are saved
  in /data before the request. 429/5xx pause every language (Retry-After, 1 min
  doubled, 6 h max), kept in /data, and always win.
- **Clocks**: in force = clock of the SLF (`Date` header + `clock()`); staleness and
  pace = `clock()`: the monotonic clock plus the jumps ahead of the wall clock.
  Pauses and the 5 min floor = bare monotonic clock. No `Date.now` in a guard.
- **Scene events** go to the outbox of /data first, and are sent even when it cannot
  be written (said in the status, never repeated by the same process); marked sent
  only after Gladys took them; 401, 403, 408, 429, 5xx and network errors are tried
  again (50 tries), other 4xx given up and said until an event passes. An unknown
  level, or a bulletin of /data not confirmed since the start, sends nothing: they wait.
- **/data writes** are bounded (5 s), one at a time, tried again every minute.
- **/data** unreadable (EACCES, EIO, EISDIR, > 1 MB) is not empty: nothing is read
  nor written, tried again every 10 s; a torn file is moved to `.bad`.
- `getConfig()` failing (start and `connected`) is tried again without end.
- No version written in `src/` nor the tests (read from package.json). Test
  bulletins are synthetic, never a captured answer.
