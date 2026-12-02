// -----------------------------------------------------------------------------
// The end-to-end protection of Simplepush, ported from the official TypeScript
// SDK `@simplepush/sdk` 0.12.0 (src/crypto.ts, MIT OR Apache-2.0, see
// THIRD_PARTY_NOTICES.md) on the same library (libsodium, ISC):
//
//   key   = HKDF-SHA256-Expand(Argon2id(password, SHA-256(salt)[0..16],
//           3 passes, 64 MiB, 64 bytes), "symmetric-key", 32 bytes)
//   mark  = base64(SHA-256(key)[0..8])  (the `keyFingerprint` the API carries)
//   field = base64(nonce(24) || XChaCha20-Poly1305(text))
//
// The salt is the topic name for a topic password, the `passwordSalt` of the
// account (GET /v1/user) for the Personal Password (a send to your own
// devices). Neither the password, the salt nor the key ever leaves this
// module in a log, a status or /data. `test/crypto.test.js` checks the
// result against the official SDK.
// -----------------------------------------------------------------------------

import { createHash, createHmac } from 'node:crypto';
import sodiumModule from 'libsodium-wrappers-sumo';

const ARGON2_MEMORY_BYTES = 64 * 1024 * 1024;
const ARGON2_ITERATIONS = 3;
const ARGON2_OUTPUT_LEN = 64;
const KEY_LEN = 32;
const NONCE_BYTES = 24;
const HKDF_INFO = Buffer.from('symmetric-key', 'utf8');

let ready;
/** libsodium, loaded once (its WebAssembly is compiled at the first use). */
export function sodium() {
  ready ??= sodiumModule.ready.then(
    () => sodiumModule,
    (err) => {
      // Not kept: the next call tries again.
      ready = undefined;
      throw err;
    },
  );
  return ready;
}

/**
 * The key of a password and its salt. Synchronous Argon2id in WebAssembly:
 * about 0.25 s here, a few seconds on a small board; the caller keeps the
 * result (once per password and salt).
 * @returns {Promise<{ key: Uint8Array, fingerprint: string }>}
 */
export async function deriveKey(password, salt) {
  const s = await sodium();
  const saltBytes = createHash('sha256').update(salt, 'utf8').digest();
  const master = s.crypto_pwhash(
    ARGON2_OUTPUT_LEN,
    password,
    saltBytes.subarray(0, s.crypto_pwhash_SALTBYTES),
    ARGON2_ITERATIONS,
    ARGON2_MEMORY_BYTES,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
  // HKDF-Expand, one block: HMAC(prk, info || 0x01).
  const key = new Uint8Array(
    createHmac('sha256', master)
      .update(Buffer.concat([HKDF_INFO, Buffer.from([1])]))
      .digest()
      .subarray(0, KEY_LEN),
  );
  master.fill(0);
  const fingerprint = createHash('sha256').update(key).digest().subarray(0, 8).toString('base64');
  return { key, fingerprint };
}

/** One text field sealed under `key`: base64(nonce || ciphertext || tag). */
export async function sealText(key, text) {
  const s = await sodium();
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const sealed = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    Buffer.from(text, 'utf8'),
    null,
    null,
    nonce,
    key,
  );
  return Buffer.concat([nonce, sealed]).toString('base64');
}
