# Simplepush for Gladys Assistant

A [Gladys Assistant](https://gladysassistant.com) external integration for
[Simplepush](https://simplepu.sh): scenes send push notifications to your phone, optionally with the
end-to-end protection of Simplepush (title and message sealed before they leave Gladys).

Unofficial, not affiliated with Simplepush. Written after the official developer guide
(developer.simplepu.sh); **never tested with a real Simplepush account yet** (fake servers only).

- User guide: [English](docs/en.md), [français](docs/fr.md).
- Changes: [CHANGELOG.md](CHANGELOG.md). Decisions and next steps: [TODO.md](TODO.md). Rules for
  contributors: [CLAUDE.md](CLAUDE.md).

## How it works

- Scene action "Send a Simplepush notification" (title, message, priority 1-5): `POST
https://api.simplepu.sh/v1/notifications/json` with the `API-Token` header, one at a time, one second apart,
  at most 10 waiting, each dropped when not started within 15 s. A 429 or 5xx pauses every send (1 min doubled
  up to 1 h, `Retry-After` honoured up to 6 h), kept in `/data`. A notification is never sent twice; one sent
  without a readable answer is reported "sent, without confirmation".
- End-to-end protection (a password typed): the key is derived like the official SDK (Argon2id 64 MiB, HKDF,
  XChaCha20-Poly1305 through libsodium), salted with the topic or the `passwordSalt` of the account
  (`GET /v1/user`, read once, memory only). The key cannot be prepared: nothing is sent, never readable.
- A 401 `authorization_error` is a refused token: scenes stop sending it (kept across restarts as two 8-bit
  marks), a new token or a successful test lifts it. A 401/403 on `/v1/user` is never a refused token.
- No device, no polling, no inbound traffic.

## Development

```bash
npm install
npm test               # node --test (fake Gladys, fake API, local HTTPS servers)
npm run lint && npm run format:check
npm run mutants        # mutation run of the guards (scripts/mutants.json), under memcap
npm run cover          # regenerates cover.png
```

The official SDK `@simplepush/sdk` is a development dependency only: the tests check that the port derives the
same key and that the SDK opens what the integration seals.

## License

Apache-2.0 (see [LICENSE](LICENSE)); third-party notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Simplepush and its logo are trademarks of Timm Schäuble. This integration is unofficial and is not affiliated with, endorsed or sponsored by Timm Schäuble.
