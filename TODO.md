# TODO — Simplepush v1

Handoff document: what is done, what was decided, what comes next. Keep it up
to date at the end of every milestone.

## Working method

- One milestone at a time, one commit per milestone, tests green before moving on.
- After each milestone: `gi ci` (Prettier, ESLint, tests on Node 22 and 24,
  Docker build), `npm audit --omit=dev`, `npm run mutants` (one at a time,
  under `memcap`), the store validator, then README, `docs/en.md`,
  `docs/fr.md`, `CHANGELOG.md` and this file.
- The `gladys-assistant-integration` topic is added at the first real release only.

## Status

- [x] **Milestone 1 — notifications from scenes** (2026-12-02): scene action
      "Send a Simplepush notification" (title, message, priority), topic or own
      devices, optional end-to-end protection, queue, gap, deadline, pause
      after 429/5xx kept in /data, refused token kept, test button, docs en/fr.
      Tested against fake servers on the loopback interface and against the
      official SDK (key and sealing), never with a real Simplepush account.
- [ ] **Milestone 2 — real account** (testers). To check first:
  - that the API token of the app works on `/v1/notifications/json` and
    `/v1/user` (the field `passwordSalt` is read from the SDK, not from the
    guide);
  - a sealed notification opens on the phone (Personal Password and topic
    password), and the key derivation time on a Raspberry Pi;
  - the limits of title and content (not documented: 200 / 2000 chosen);
  - the real answer of a 429 (Retry-After?) and of the daily allowance.

## Decisions

- **Version 0.1.0** set by hand in package.json, the lock, the manifest and
  `docker_image` (`ghcr.io/lm1lc3n7/gladys-simplepush:0.1.0`).
- **Manifest**: `type: "provider"`, `categories: ["notifications"]`,
  `transports: ["cloud"]`, `gladys_version: ">=5.1.0"` (scene actions), no
  `countries` (worldwide), no `keywords`.
- **The new API** (`api.simplepu.sh/v1`, `API-Token`), the only one the
  official guide documents (2026-12-02): `simplepush.io/api` now redirects to
  it. The old `api.simplepush.io/send` (6-character key, AES-CBC) still
  answers but is not documented any more: not used.
- **End-to-end protection ported, not depended on**: `src/crypto.js` is a port
  of `crypto.ts` of `@simplepush/sdk` 0.12.0 (MIT OR Apache-2.0, notice in
  THIRD_PARTY_NOTICES.md) on `libsodium-wrappers-sumo` (ISC, the library the
  SDK uses). The SDK itself is a dev dependency (interop tests): at runtime it
  would open a WebSocket hub and retry by itself, without our bounds.
- **Salt**: the topic name (topic password) or `passwordSalt` of `GET /v1/user`
  (Personal Password, self-sends), as the SDK. Read once per token, memory
  only; a 401/403 there is never a refused token (secondary route): next read
  after 1 min, doubled up to 1 h; a 429/5xx there starts the pause.
- **Key**: derived once per password and salt (Argon2id 64 MiB, synchronous in
  WebAssembly: ~0.25 s on the VM, blocks the event loop that long), memory
  only, dropped at stop and when the password changes (tests on both).
  Derived right after the configuration when a topic is set (the salt is
  known), so the delay stays out of a scene ack; with the account salt, at the
  first notification. About 64 MB of WebAssembly memory stay taken after the
  derivation (measured: RSS 83 then 137 MB, stable; 138 MB in a 256 MB
  container, the Gladys limit): it holds. A reconnection to Gladys during the
  derivation rebuilds the configuration: the notification in flight answers
  "configuration changed" (nothing sent, lost).
- **A new token lifts the previous 429/5xx pause** (intended; a limit per IP
  would not be bypassed by a token). A pause read on `/v1/user` is never kept as
  an error: the status goes back to "Ready" when it ends.
- **A password of blanks only** (spaces, Unicode blanks) is refused
  (`password_invalid`), never taken for "no password": nothing is sent.
- **Never readable when a password is set**: no salt, a derivation error, a
  configuration changed in between: nothing sent.
- **Refused token**: only a 401 with `error: "authorization_error"` on the
  notification route. Kept in /data as two 8-bit HMAC marks (random salt,
  labels a/b), never the token; in memory the refused value itself is
  compared, so another token is always tried; after a restart a different
  token collides once in 65 536 (the test button, which always sends, lifts
  it). A 401 `write_protection_token_required` or a 403 `not_topic_holder` is a
  refused notification, not a refused token.
- **No retry of a notification**: one sent without a readable answer is
  reported "sent, without confirmation" (the idempotency key would allow a
  retry, but a scene must not wait for it).
- **Bounds**: title 200 characters (one line), content 2000, topic 100,
  password 256, salt 256, answers 16 KiB, 10 s a request, 45 s for the scene
  action and the button (queue 15 s + salt read 10 s + request 10 s + margin).
- **Priority**: a select "1".."5", default "3"; anything else falls back to 3.
  Level 5 (critical alert) is allowed: a notification, nothing physical.
- **Not in v1**: images, audio, links, inputs/answers, tasks, write-protected
  topics (`Topic-Auth-Token`), organization accounts (`Api-Key`).
- Logo (2026-12-09): none. The header of simplepu.sh is the plain text "Simplepush" (no logo image) and https://simplepu.sh/terms keeps its name and logo to the owner. Owner read in https://simplepu.sh/impressum (Timm Schäuble, § 5 DDG).

## Next patch

- (none yet)

## Next patch

- Review r2 minors (`_lots/lot26/reviews/simplepush-r2.md`): tests for the key cache (stale key kept in memory, `keyPending` not cleared, a derivation in flight reused without comparing the salt): three surviving mutants, no cleartext risk.
