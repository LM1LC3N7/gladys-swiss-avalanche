# gladys-swiss-avalanche

Unofficial [Gladys Assistant](https://gladysassistant.com) integration: the Swiss
**avalanche bulletin** of the SLF for the warning regions you choose. One device
per region with the danger level and the whole bulletin in force, a scene
trigger, a scene action and a dashboard widget. No account, no key.

**Not a safety system**: in the mountains, decide only with the
[official bulletin](https://www.slf.ch/en/avalanche-bulletin-and-snow-situation/)
and your own assessment on site. An unknown level is -1, which is not "no
danger".

Not affiliated with nor endorsed by the SLF or the WSL; their names are used only
to attribute the data, and no logo is used.

- Guide: [English](docs/en.md) · [Français](docs/fr.md)
- Changes: [CHANGELOG.md](CHANGELOG.md)

## Data and licence

Source: **WSL Institute for Snow and Avalanche Research SLF**,
[www.slf.ch](https://www.slf.ch/en/), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the text is laid out
again. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The code is under the Apache License 2.0 ([LICENSE](LICENSE)).

## Development

```bash
npm install
npm test               # node --test
npm run lint
npm run format:check
npm run audit          # npm audit --omit=dev
node scripts/mutants.mjs   # mutation check of the guards (slow, one at a time)
node scripts/cover.mjs cover.png
```

See [CLAUDE.md](CLAUDE.md) for the architecture and the rules of the project, and
[SECURITY.md](SECURITY.md) to report a vulnerability.
