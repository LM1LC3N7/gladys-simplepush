// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized: the
// rest of the code never deals with `undefined` or a raw string from a form.
//
// The API token and the password are secrets: checked here, never logged nor
// shown, and an error about them never repeats them. The topic is the salt of
// the key of a topic password: never logged either.
// -----------------------------------------------------------------------------

import { MAX_PASSWORD, MAX_TOPIC } from './constants.js';

/** The defaults of the manifest (`test/manifest.test.js` ties both). */
export const DEFAULT_CONFIG = {};

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The API token: printable ASCII, no space (it goes in a header). */
export function parseToken(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return { error: 'token_missing' };
  if (!/^[\x21-\x7e]{8,512}$/.test(raw)) return { error: 'token_invalid' };
  return { value: raw };
}

/** The topic: '' sends to your own devices. */
export function parseTopic(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return { value: '' };
  if (CONTROL.test(raw) || [...raw].length > MAX_TOPIC) return { error: 'topic_invalid' };
  return { value: raw };
}

/**
 * The password of the end-to-end protection, kept exactly as typed (a space
 * may be part of it); '' when none (nothing typed). A password made only of
 * spaces or Unicode blanks is refused: a typed password is never ignored. Never trimmed: a trimmed password would
 * derive another key, and the phone could not read the notification.
 */
export function parsePassword(value) {
  if (typeof value !== 'string' || value === '') return { value: '' };
  // Typed but blank: refused, never taken for "no password" (it would go readable).
  if (!value.trim() || CONTROL.test(value) || [...value].length > MAX_PASSWORD) {
    return { error: 'password_invalid' };
  }
  return { value };
}

export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    token: parseToken(source.api_token),
    topic: parseTopic(source.topic),
    password: parsePassword(source.password),
  };
}

/** What stops a notification from being sent, '' when nothing does. */
export function sendBlocker(config) {
  return config.token.error ?? config.topic.error ?? config.password.error ?? '';
}

/** The same target and the same secrets (compared by value, in memory only). */
export function sameConfig(a, b) {
  return (
    a.token.value === b.token.value &&
    a.token.error === b.token.error &&
    a.topic.value === b.topic.value &&
    a.topic.error === b.topic.error &&
    a.password.value === b.password.value &&
    a.password.error === b.password.error
  );
}
