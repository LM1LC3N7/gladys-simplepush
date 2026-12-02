// -----------------------------------------------------------------------------
// A refused API token, kept in /data so that a restart does not send it again
// by itself: never the token, only two 8-bit marks of it (HMAC-SHA256 with a
// random salt and two labels). A token typed later is always tried: while the
// process runs, the refused value itself is compared (memory only); after a
// restart, a new token matches both marks once in 65 536 (then the test
// button, which always sends, lifts the refusal).
// -----------------------------------------------------------------------------

import { createHmac, randomBytes } from 'node:crypto';

const markOf = (salt, label, token) =>
  createHmac('sha256', Buffer.from(salt, 'hex')).update(`${label}:${token}`, 'utf8').digest()[0];

/** The marks of a refused token: { salt, a, b }. */
export function refusalMark(token, salt = randomBytes(16).toString('hex')) {
  return { salt, a: markOf(salt, 'a', token), b: markOf(salt, 'b', token) };
}

/** A mark read from /data, or undefined when it is not one of ours. */
export function readMark(value) {
  if (!value || typeof value !== 'object') return undefined;
  const { salt, a, b } = value;
  if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/.test(salt)) return undefined;
  if (![a, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return undefined;
  return { salt, a, b };
}

export function matchesMark(mark, token) {
  return (
    Boolean(mark) &&
    markOf(mark.salt, 'a', token) === mark.a &&
    markOf(mark.salt, 'b', token) === mark.b
  );
}
