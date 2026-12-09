# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.2] - 2026-12-09

### Changed

- Trademark notice (owner named, unofficial, not affiliated; no logo on the cover)

## [0.1.1] - 2026-12-02

### Added

- Scene action "Send a Simplepush notification" (title, message, priority 1 to
  5), to your own devices or to a topic of your account: one notification a
  second, at most 10 waiting, paused after a 429 or 5xx of Simplepush (kept
  across restarts), never sent twice.
- Optional end-to-end protection with the scheme of Simplepush (Personal
  Password, or the password of the topic): nothing is sent when the key cannot
  be prepared.
- A refused API token is never sent again by a scene, even after a restart,
  until a new token is typed or the test button succeeds.
- "Send a test notification" button; documentation in English and French.

[Unreleased]: https://github.com/LM1LC3N7/gladys-simplepush/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/LM1LC3N7/gladys-simplepush/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-simplepush/releases/tag/v0.1.1
