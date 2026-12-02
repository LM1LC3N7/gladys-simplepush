// A SimplepushApp on the SDK's fake Gladys, a memory /data, a virtual clock, a
// fake transport (answers queued per path) and a fast fake key derivation
// (the real one is tested in crypto.test.js and http.test.js).

import { createHash } from 'node:crypto';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { createLogger } from '@gladysassistant/integration-sdk';
import { SimplepushApp } from '../../src/app.js';
import { registerHandlers } from '../../src/handlers.js';
import { ApiError, CODES } from '../../src/http.js';
import { createMemoryStore } from '../../src/store.js';
import { testClock } from '../kit/index.mjs';

export const TOKEN = 'SeCrEtApiToKeN-1234567890';
export const PASSWORD = 'Pa55word with space ';
export const TOPIC = 'MyPrivateTopic';
export const SALT = 'AccountSaltXyZ987';

export const ok = () => ({
  status: 200,
  headers: {},
  body: Buffer.from('{"groupId":"grpntf_1","createdAt":"x","groupWaitToken":"w","instances":[]}'),
});
export const user = (salt = SALT) => ({
  status: 200,
  headers: {},
  body: Buffer.from(JSON.stringify({ passwordSalt: salt, id: 'usr_1' })),
});
export const status = (code, body = {}, headers = {}) => ({
  status: code,
  headers,
  body: Buffer.from(JSON.stringify(body)),
});

/** A fake transport: `answers[path]` is a list of answers, errors or functions. */
export function fakeTransport() {
  const t = {
    calls: [],
    notifications: [],
    answers: { '/v1/notifications/json': [], '/v1/user': [] },
    async request(api, options) {
      const call = { api, ...options, json: options.body ? JSON.parse(options.body) : undefined };
      t.calls.push(call);
      if (call.json) t.notifications.push(call.json);
      if (t.beforeAnswer) await t.beforeAnswer(call);
      const queue = t.answers[options.path] ?? [];
      const next = queue.length ? queue.shift() : options.path === '/v1/user' ? user() : ok();
      const answer = typeof next === 'function' ? await next(call) : next;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    count: (path) => t.calls.filter((c) => c.path === path).length,
  };
  return t;
}

export const sentNoAnswer = () => new ApiError(CODES.TIMEOUT, 'No answer', { notSent: false });
export const neverLeft = () => new ApiError(CODES.UNREACHABLE, 'ENOTFOUND', { notSent: true });

/** Fast, deterministic stand-in for Argon2id (counted). */
export function fakeDerive() {
  const d = async (password, salt) => {
    d.calls.push([password, salt]);
    if (d.fail) throw new Error('no memory');
    const key = createHash('sha256').update(`${password}|${salt}`).digest();
    return { key: new Uint8Array(key), fingerprint: key.subarray(0, 8).toString('base64') };
  };
  d.calls = [];
  return d;
}

export function makeApp({
  config = { api_token: TOKEN },
  store = createMemoryStore(),
  clock = testClock(),
  transport = fakeTransport(),
  derive = fakeDerive(),
} = {}) {
  const gladys = createFakeGladys({ selector: 'simplepush', config });
  const lines = [];
  const logger = createLogger({ level: 'silent' });
  for (const level of ['debug', 'info', 'warn', 'error']) {
    logger[level] = (...args) => lines.push(`${level} ${args.map(String).join(' ')}`);
  }
  const app = new SimplepushApp({
    gladys,
    logger,
    store,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    request: transport.request,
    derive,
  });
  registerHandlers(gladys, app, logger);
  return { app, gladys, fake: gladys.fake, store, clock, transport, derive, lines };
}

/** Rejects past `ms` of real time: a test fails, never hangs. */
export function within(promise, ms = 5000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`not settled within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Advances the virtual clock until `promise` settles (bounded: fails, never hangs). */
export async function drive(clock, promise, { step = 100, max = 2000 } = {}) {
  let done = false;
  const tracked = promise.finally(() => (done = true));
  for (let i = 0; i < max && !done; i += 1) {
    await clock.advance(step);
  }
  return within(tracked, 1000);
}
