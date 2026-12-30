# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2026-12-30

### Added

- The Swiss avalanche bulletin of the SLF for up to 10 warning regions typed by
  name or code: one device per region with the danger level (-1: unknown), its
  name and the whole bulletin in force, in English, French, German or Italian.
- The scene trigger "Avalanche danger level reached" (once per bulletin period
  and level), the scene action "Avalanche bulletin" and a dashboard widget.
- The buttons "Test" and "Search a region".
- An expired, missing, unreadable or unconfirmed bulletin gives an unknown level
  with its reason, and its old text is not shown.
- A failed reading, or a bulletin not published yet, is read again after 5, 15 and
  30 minutes, then at every interval.

[Unreleased]: https://github.com/LM1LC3N7/gladys-swiss-avalanche/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-swiss-avalanche/releases/tag/v0.1.1
