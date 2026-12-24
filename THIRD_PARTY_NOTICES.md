# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`).

## The data: SLF, under CC BY 4.0

The avalanche bulletin comes from the open service of the
**WSL Institute for Snow and Avalanche Research SLF**, <https://www.slf.ch>
(`https://aws.slf.ch/api/bulletin/caaml/v5/{language}/json`), licensed under the
Creative Commons Attribution 4.0 International licence (CC BY 4.0),
<https://creativecommons.org/licenses/by/4.0/>. Terms read on 2026-12-23.

Attribution shown with the data (status texts apart):
"Source: WSL Institute for Snow and Avalanche Research SLF, www.slf.ch", the licence, and the mention that
the text was laid out again by an unofficial integration.

Changes made to the data: the parts of a bulletin are put one after the other
under headings of this integration, HTML becomes plain text, two avalanche
problems with the same text are shown once, and a part too long for a bound of
Gladys is replaced by the link to the official bulletin. The licence gives the
data without warranty.

SLF and WSL are names of their owner. This integration is unofficial, not
affiliated with nor endorsed by them. CC BY 4.0 gives no right on trademarks: no
logo is used.

## Code

This integration contains **no code from another project**: the field names and
their meaning follow the public documentation of the service and its answers.
`src/store.js` (the /data file) and `test/helpers/clock.js` come from other
integrations of the same author (Apache-2.0). The bulletins of the tests are
synthetic.

Runtime dependency: `@gladysassistant/integration-sdk` (Apache-2.0), with its own
notices in its package.
