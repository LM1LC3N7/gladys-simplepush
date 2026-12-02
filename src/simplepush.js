// -----------------------------------------------------------------------------
// The Simplepush protocol, from the official guide (developer.simplepu.sh,
// "curl" and "Sending notifications", read 2026-12-02) and the JSON shapes of
// the official SDK `@simplepush/sdk` 0.12.0. Pure: no I/O.
//
// POST /v1/notifications/json, header `API-Token`, a JSON body
// `{ idempotencyKey, topic?, title?, content?, priority?, encryption? }`.
// 2xx: `{ groupId, ... }` (the default, one instance per device) or
// `{ notificationId, ... }`. Errors: `{ "error": "<code>", "msg": "..." }`,
// 401 `authorization_error` (the token), 401 `write_protection_token_required`
// (a write-protected topic), 403 `not_topic_holder`, 429
// `request_limit_exceeded`, 503 `service_unavailable` (with Retry-After).
// -----------------------------------------------------------------------------

import { randomUUID } from 'node:crypto';
import { MAX_CONTENT, MAX_SALT, MAX_TITLE, PRIORITIES, RETRY_AFTER_MAX } from './constants.js';
import { sealText } from './crypto.js';

// eslint-disable-next-line no-control-regex
const CONTROL_BUT_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** A text as sent: controls removed, trimmed, cut at `max` characters (an ellipsis marks the cut). */
export function prepareText(value, max, { lines = true } = {}) {
  if (value === undefined || value === null) return '';
  const raw = typeof value === 'string' ? value : String(value);
  const clean = (
    lines ? raw.replace(/\r\n?/g, '\n').replace(CONTROL_BUT_LINES, '') : raw.replace(CONTROL, ' ')
  ).trim();
  const chars = [...clean];
  if (chars.length <= max) return clean;
  return `${chars
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`;
}

/** The priority of a scene field: '1'..'5' (a number is accepted), else the default. */
export function priorityOf(value, fallback) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  return PRIORITIES.includes(text.trim()) ? Number(text.trim()) : Number(fallback);
}

/**
 * The message of a scene: { title, content, priority }, '' fields dropped
 * later. `content` is required by the action; a title alone is accepted too.
 */
export function prepareMessage({ title, content, priority }, fallbackPriority) {
  return {
    title: prepareText(title, MAX_TITLE, { lines: false }),
    content: prepareText(content, MAX_CONTENT),
    priority: priorityOf(priority, fallbackPriority),
  };
}

/**
 * The JSON body of one notification. With `seal` ({ key, fingerprint }) the
 * title and the content are sealed and the marker added; the topic and the
 * priority stay readable (the routing data, as in the official SDK).
 */
export async function notificationBody({ topic, title, content, priority }, seal) {
  const field = seal ? (text) => sealText(seal.key, text) : async (text) => text;
  const body = { idempotencyKey: randomUUID() };
  if (topic) body.topic = topic;
  if (title) body.title = await field(title);
  if (content) body.content = await field(content);
  body.priority = priority;
  if (seal) body.encryption = { type: 'personal', keyFingerprint: seal.fingerprint };
  return Buffer.from(JSON.stringify(body), 'utf8');
}

/** Retry-After (seconds or an HTTP date) in ms, capped; undefined when unreadable. */
export function retryAfterMs(header, wallNow) {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const value = raw.trim();
  let ms;
  if (/^\d{1,9}$/.test(value)) {
    ms = Number(value) * 1000;
  } else {
    const at = Date.parse(value);
    if (!Number.isFinite(at)) return undefined;
    ms = at - wallNow;
  }
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(ms, RETRY_AFTER_MAX);
}

function parseJson(body) {
  try {
    const parsed = JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : String(body ?? ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The error code of an answer, only when it is a short snake_case word (never the `msg`). */
export function errorCode(body) {
  const code = parseJson(body)?.error;
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(code) ? code : null;
}

/**
 * What the answer to a notification means:
 *   { kind: 'ok' }
 *   { kind: 'pause', status, retryAfter? }  429 or 5xx: nothing more until the pause ends
 *   { kind: 'token_refused' }              401 authorization_error: the API token
 *   { kind: 'refused', status, code }      another 4xx (topic, write protection...)
 *   { kind: 'redirect', status }           never followed
 *   { kind: 'unconfirmed' }                2xx, but not the expected JSON
 */
export function interpretNotify({ status, headers = {}, body }, wallNow) {
  if (status === 429 || (status >= 500 && status <= 599)) {
    return { kind: 'pause', status, retryAfter: retryAfterMs(headers['retry-after'], wallNow) };
  }
  if (status >= 300 && status <= 399) return { kind: 'redirect', status };
  if (status < 200 || status > 299) {
    const code = errorCode(body);
    if (status === 401 && code === 'authorization_error') return { kind: 'token_refused' };
    return { kind: 'refused', status, code };
  }
  const parsed = parseJson(body);
  const id = parsed?.groupId ?? parsed?.notificationId;
  if (typeof id !== 'string' || !/^(grpntf|ntf)_/.test(id)) return { kind: 'unconfirmed' };
  return { kind: 'ok' };
}

/**
 * The answer to GET /v1/user: { kind: 'salt', salt } or what went wrong
 * ('pause' on 429/5xx; anything else 'unread', never a refused token: a
 * secondary route).
 */
export function interpretUser({ status, headers = {}, body }, wallNow) {
  if (status === 429 || (status >= 500 && status <= 599)) {
    return { kind: 'pause', status, retryAfter: retryAfterMs(headers['retry-after'], wallNow) };
  }
  if (status < 200 || status > 299) return { kind: 'unread', status };
  const salt = parseJson(body)?.passwordSalt;
  if (typeof salt !== 'string' || !salt || salt.length > MAX_SALT) {
    return { kind: 'unread', status };
  }
  return { kind: 'salt', salt };
}
