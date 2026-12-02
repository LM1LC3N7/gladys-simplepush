# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** for Simplepush: scenes send push
notifications through the API of Simplepush (`api.simplepu.sh/v1`), optionally
sealed end to end with the scheme of Simplepush. A Node.js service (Node 22+,
ESM, no build step) that runs in its own sandboxed Docker container and talks to
Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js)
(v0.16). Runtime dependencies: the SDK and `libsodium-wrappers-sumo` (Argon2id,
XChaCha20-Poly1305); the HTTP client is `node:https`. Decisions are recorded in
`TODO.md`.

## Commands

```bash
npm install
npm test                                  # node --test --test-timeout=60000
node --test test/app.test.js              # one file
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run mutants                           # mutation run (scripts/mutants.json), under memcap
npm run cover                             # regenerates cover.png
npx github:GladysAssistant/integration-store .   # store admission checks
```

The CI (`.github/workflows/ci.yml`) runs `format:check`, `lint` and `test` on
Node 22 and 24, and builds the Docker image.

## Architecture

```
index.js                          SDK wiring only (src/handlers.js registers before connect())
src/handlers.js                   every SDK handler -> SimplepushApp (shared with the tests)
src/app.js                        send queue, pause, refused token, salt and key cache, status
src/http.js                       one HTTPS request to the API, bounded, certificate checked by Node
src/simplepush.js                 texts, JSON body, answers of the API (pure)
src/crypto.js                     key derivation and sealing (port of @simplepush/sdk crypto.ts)
src/refusal.js                    the 8-bit marks of a refused token
src/store.js                      /data/simplepush-state.json (pause, refused-token marks)
src/i18n.js                       every text the user reads (en, fr)
src/constants.js                  frozen keys, limits, timings
src/config.js                     DEFAULT_CONFIG (mirrors the manifest defaults) + normalization
gladys-assistant-integration.json manifest: config_schema, test button, scene action
docs/en.md, docs/fr.md            user documentation, re-hosted by Gladys (mandatory)
test/                             node --test, fake Gladys, fake API, local HTTPS servers (test/kit/)
scripts/mutants.mjs               mutation run of the guards
.github/scripts/release.mjs       release helpers (manifest bump, changelog), tested in test/
```

## Rules

- **Keys are forever.** The manifest keys users store (`config_schema`, the
  button, the scene action `send_notification` and its fields `title`,
  `message`, `priority`) are never renamed.
- **Secrets.** The API token, the password, the topic (the salt of a topic
  key), the account salt and the key never go to a log, a status, an error
  message nor `/data`. Tests check it.
- **Never readable with a password.** When the key cannot be prepared, nothing
  is sent.
- **A refused token** is only a 401 `authorization_error` on the notification
  route; it is never sent again by a scene.
- **Certificate.** Never `rejectUnauthorized: false`.
- **Tests fail, never hang**: every wait is bounded (`within`, `drive`), and
  nothing is armed after `stop()`.
- **The container rootfs is read-only.** Write only under `/data`. Never write
  "encrypted" about a stored value or a field: Gladys keeps the configuration
  in clear in its database; the feature is "end-to-end protection".
- **Versions belong to the Release workflow** (Actions → Release), except the
  first one (0.1.0, set by hand). `test/manifest.test.js` checks they agree.
- **Changelog.** Every user-visible change adds a line under `## [Unreleased]`
  in `CHANGELOG.md`. Never write a version heading.
- **Manifest.** Texts are multi-language objects `{ "en": ..., "fr": ... }`.
  `test/manifest.test.js` ties the manifest to the code: change both sides
  together.
- **User-facing text** is bilingual (English and French), kept in sync.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network beyond 127.0.0.1.
