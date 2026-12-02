// -----------------------------------------------------------------------------
// The integration on the SDK's fake Gladys, a virtual clock and a fake
// transport: sending (body, bounds, queue, gap, deadline, pause, answers),
// the end-to-end protection (never readable, salt and key in memory only),
// the refused token (kept, never sent again by a scene, lifted by a new token
// or the test button), the configuration retried, the stop, no secret anywhere.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD,
  SALT,
  TOKEN,
  TOPIC,
  drive,
  fakeTransport,
  makeApp,
  neverLeft,
  sentNoAnswer,
  status,
  user,
  within,
} from './helpers/app.js';
import { createMemoryStore } from '../src/store.js';
import { matchesMark, refusalMark } from '../src/refusal.js';
import { settle } from './kit/index.mjs';
import {
  MAX_CONTENT,
  MAX_TITLE,
  PAUSE_MIN,
  QUEUE_MAX,
  SALT_RETRY_MIN,
  SCENE_DEADLINE,
  SEND_GAP,
} from '../src/constants.js';

const NOTIFY = '/v1/notifications/json';
const USER = '/v1/user';

async function connected(options) {
  const ctx = makeApp(options);
  await within(ctx.gladys.connect());
  return ctx;
}

const scene = (fake, fields) =>
  fake.sceneAction('send_notification', typeof fields === 'string' ? { message: fields } : fields);

/** Everything a user or an admin can read: statuses, logs, /data, acks. */
const visible = (ctx, extra = []) =>
  JSON.stringify([ctx.fake.connectionStatuses, ctx.lines, ctx.store.data, ...extra]);

function assertNoSecret(ctx, extra = [], secrets = [TOKEN, PASSWORD, TOPIC, SALT]) {
  const all = visible(ctx, extra);
  for (const secret of secrets) assert.ok(!all.includes(secret.trim()), 'a secret is visible');
}

test('ready: the status says so, no secret shown', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  assert.equal(ctx.fake.connectionStatus.connected, true);
  assert.match(ctx.fake.connectionStatus.message.en, /topic of the configuration, with end-to-end/);
  assertNoSecret(ctx);
});

test('a scene sends title, message and priority with the token in its header', async () => {
  const ctx = await connected();
  const ack = await within(scene(ctx.fake, { title: 'Door', message: 'Opened', priority: '5' }));
  assert.equal(ack.success, true);
  const [call] = ctx.transport.calls;
  assert.equal(call.method, 'POST');
  assert.equal(call.path, NOTIFY);
  assert.equal(call.token, TOKEN);
  assert.deepEqual(call.api, { host: 'api.simplepu.sh', port: 443 });
  const { idempotencyKey, ...body } = call.json;
  assert.match(idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.deepEqual(body, { title: 'Door', content: 'Opened', priority: 5 });
  assertNoSecret(ctx, [ack]);
});

test('priority: default 3, anything else than 1..5 falls back to 3', async () => {
  const ctx = await connected();
  for (const priority of [undefined, '9', 'x', 2]) {
    const ack = await drive(ctx.clock, scene(ctx.fake, { message: 'm', priority }));
    assert.equal(ack.success, true);
  }
  assert.deepEqual(
    ctx.transport.notifications.map((n) => n.priority),
    [3, 3, 3, 2],
  );
});

test('a topic is sent; an empty message sends nothing', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: ` ${TOPIC} ` } });
  await within(scene(ctx.fake, 'hello'));
  assert.equal(ctx.transport.notifications[0].topic, TOPIC);
  const ack = await within(scene(ctx.fake, { message: '  \u0001 ' }));
  assert.equal(ack.success, false);
  assert.match(ack.error, /Nothing sent: the message is empty/);
  assert.equal(ctx.transport.calls.length, 1);
});

test('texts are bounded: title and content cut with an ellipsis, controls removed', async () => {
  const ctx = await connected();
  await within(
    scene(ctx.fake, {
      title: `a\nb${'t'.repeat(MAX_TITLE * 2)}`,
      message: `x\r\ny\u0007${'c'.repeat(MAX_CONTENT * 2)}`,
    }),
  );
  const [n] = ctx.transport.notifications;
  assert.equal([...n.title].length, MAX_TITLE);
  assert.ok(n.title.startsWith('a b') && n.title.endsWith('…'));
  assert.equal([...n.content].length, MAX_CONTENT);
  assert.ok(n.content.startsWith('x\nyc') && n.content.endsWith('…'));
});

test('protection with a topic: sealed fields, marker, the key derived once from (password, topic)', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  await within(scene(ctx.fake, { title: 'Alarm', message: 'Intrusion detected' }));
  await drive(ctx.clock, scene(ctx.fake, 'second'));
  assert.deepEqual(ctx.derive.calls, [[PASSWORD, TOPIC]]);
  assert.equal(ctx.transport.count(USER), 0, 'a topic is its own salt');
  const [n] = ctx.transport.notifications;
  assert.equal(n.topic, TOPIC);
  assert.equal(n.priority, 3);
  assert.equal(n.encryption.type, 'personal');
  assert.match(n.encryption.keyFingerprint, /^[A-Za-z0-9+/]{11}=$/);
  for (const field of [n.title, n.content]) {
    const blob = Buffer.from(field, 'base64');
    assert.ok(blob.length >= 24 + 16);
  }
  const raw = JSON.stringify(ctx.transport.notifications);
  assert.ok(!raw.includes('Intrusion') && !raw.includes('Alarm') && !raw.includes('second'));
  assertNoSecret(ctx, [], [TOKEN, PASSWORD, SALT]);
});

test('protection to your own devices: the account salt read once, kept in memory only', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, password: PASSWORD } });
  await within(scene(ctx.fake, 'one'));
  await drive(ctx.clock, scene(ctx.fake, 'two'));
  assert.equal(ctx.transport.count(USER), 1);
  assert.equal(ctx.transport.calls[0].path, USER);
  assert.equal(ctx.transport.calls[0].token, TOKEN);
  assert.equal(ctx.transport.calls[0].method, 'GET');
  assert.deepEqual(ctx.derive.calls, [[PASSWORD, SALT]]);
  assert.equal(ctx.transport.notifications[0].topic, undefined);
  assert.ok(ctx.transport.notifications.every((n) => n.encryption));
  assertNoSecret(ctx);
});

test('the account salt not readable (401): nothing sent, never readable, not a refused token', async () => {
  const transport = fakeTransport();
  transport.answers[USER].push(status(401, { error: 'authorization_error', msg: 'no' }));
  const ctx = await connected({ config: { api_token: TOKEN, password: PASSWORD }, transport });
  const ack = await within(scene(ctx.fake, 'secret text'));
  assert.equal(ack.success, false);
  assert.match(ack.error, /Nothing sent: the account settings .* could not be read/);
  assert.equal(transport.count(NOTIFY), 0, 'never sent without its protection');
  assert.doesNotMatch(JSON.stringify(ctx.fake.connectionStatus), /refused the API token/);
  // Spaced out: no new read within a minute.
  const again = await drive(ctx.clock, scene(ctx.fake, 'again'));
  assert.match(again.error, /could not be read recently/);
  assert.equal(transport.count(USER), 1);
  await ctx.clock.advance(SALT_RETRY_MIN);
  const later = await within(scene(ctx.fake, 'later'));
  assert.equal(later.success, true);
  assert.equal(transport.count(USER), 2);
  assert.equal(transport.count(NOTIFY), 1);
});

test('the account salt in a 503: the pause, nothing sent', async () => {
  const transport = fakeTransport();
  transport.answers[USER].push(
    status(503, { error: 'service_unavailable' }, { 'retry-after': '120' }),
  );
  const ctx = await connected({ config: { api_token: TOKEN, password: PASSWORD }, transport });
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /Nothing sent: Simplepush asked to slow down, sending resumes in 2 min/);
  assert.equal(transport.count(NOTIFY), 0);
  const next = await within(scene(ctx.fake, 'y'));
  assert.match(next.error, /slow down/);
  assert.equal(transport.calls.length, 1);
});

test('the key derivation failing: nothing sent, never readable', async () => {
  const ctx = makeApp({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  ctx.derive.fail = true;
  await within(ctx.gladys.connect());
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /protection could not be prepared/);
  assert.equal(ctx.transport.calls.length, 0);
  assert.match(ctx.fake.connectionStatus.message.en, /could not be prepared/);
});

test('a password of blanks only: refused, nothing sent, never readable', async () => {
  for (const blank of ['   ', '\u00a0\u3000']) {
    const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: blank } });
    assert.match(ctx.fake.connectionStatus.message.en, /password .* cannot be read/);
    const ack = await within(scene(ctx.fake, 'readable text'));
    assert.equal(ack.success, false);
    assert.equal(ctx.transport.calls.length, 0);
    assert.equal(ctx.derive.calls.length, 0);
  }
});

test('a pause that comes from the account read: the status is exact again when it ends', async () => {
  const transport = fakeTransport();
  transport.answers[USER].push(
    status(429, { error: 'request_limit_exceeded' }, { 'retry-after': '60' }),
  );
  const ctx = await connected({ config: { api_token: TOKEN, password: PASSWORD }, transport });
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /slow down/);
  assert.equal(ctx.fake.connectionStatus.connected, false);
  assert.match(ctx.fake.connectionStatus.message.en, /slow down .*no notification sent for 1 min/);
  await ctx.clock.advance(3 * 60_000);
  await settle();
  assert.equal(ctx.fake.connectionStatus.connected, true);
  assert.match(ctx.fake.connectionStatus.message.en, /topic|devices|Ready|ready/i);
  assert.doesNotMatch(ctx.fake.connectionStatus.message.en, /slow down/);
});

test('the key is derived at the configuration when a topic is set, once', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  await settle();
  assert.deepEqual(ctx.derive.calls, [[PASSWORD, TOPIC]], 'before any notification');
  await within(scene(ctx.fake, 'a'));
  assert.equal(ctx.derive.calls.length, 1);
  assert.equal(ctx.transport.notifications[0].encryption.type, 'personal');
  const noTopic = await connected({ config: { api_token: TOKEN, password: PASSWORD } });
  await settle();
  assert.equal(noTopic.derive.calls.length, 0, 'the account salt is read at the first send');
});

test('a notification sent while the key is still derived waits for that derivation', async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const calls = [];
  const derive = async (password, salt) => {
    calls.push([password, salt]);
    await gate;
    return { key: new Uint8Array(32).fill(7), fingerprint: 'AAAAAAAAAAA=' };
  };
  const ctx = await connected({
    config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD },
    derive,
  });
  const sent = scene(ctx.fake, 'x');
  await settle();
  release();
  assert.equal((await within(sent)).success, true);
  assert.equal(calls.length, 1, 'one derivation for the configuration and the send');
  assert.equal(ctx.transport.notifications[0].encryption.type, 'personal');
});

test('the sealing failing: nothing sent, never an empty or readable body', async () => {
  const derive = async () => ({ key: new Uint8Array(5), fingerprint: 'AAAAAAAAAAA=' });
  const ctx = await connected({
    config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD },
    derive,
  });
  const ack = await within(scene(ctx.fake, 'readable text'));
  assert.equal(ack.success, false);
  assert.match(ack.error, /protection could not be prepared/);
  assert.equal(ctx.transport.calls.length, 0);
});

test('the key is dropped when the password changes and at stop', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  await settle();
  assert.ok(ctx.app.keyCache, 'kept while the password stays');
  await within(ctx.fake.configUpdated({ api_token: TOKEN, password: 'other' }));
  assert.equal(ctx.app.keyCache, undefined, 'another password: the old key is dropped');
  await within(scene(ctx.fake, 'a'));
  assert.ok(ctx.app.keyCache && ctx.app.accountSalt);
  ctx.app.stop();
  assert.equal(ctx.app.keyCache, undefined);
  assert.equal(ctx.app.accountSalt, undefined);
});

test('a new password or a new topic derives a new key', async () => {
  const ctx = await connected({ config: { api_token: TOKEN, topic: TOPIC, password: PASSWORD } });
  await within(scene(ctx.fake, 'a'));
  await within(ctx.fake.configUpdated({ api_token: TOKEN, topic: TOPIC, password: 'other' }));
  await drive(ctx.clock, scene(ctx.fake, 'b'));
  await within(ctx.fake.configUpdated({ api_token: TOKEN, topic: 'T2', password: 'other' }));
  await drive(ctx.clock, scene(ctx.fake, 'c'));
  await within(ctx.fake.configUpdated({ api_token: TOKEN, topic: 'T2', password: '' }));
  await drive(ctx.clock, scene(ctx.fake, 'd'));
  assert.deepEqual(ctx.derive.calls, [
    [PASSWORD, TOPIC],
    ['other', TOPIC],
    ['other', 'T2'],
  ]);
  assert.equal(ctx.transport.notifications[3].content, 'd', 'no password: readable');
  assert.equal(ctx.transport.notifications[3].encryption, undefined);
});

test('a refused token (401 authorization_error): kept, scenes send nothing more', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(status(401, { error: 'authorization_error', msg: 'bad' }));
  const store = createMemoryStore();
  const ctx = await connected({ transport, store });
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /refused the API token/);
  assert.match(ctx.fake.connectionStatus.message.en, /no notification is sent until/);
  const next = await drive(ctx.clock, scene(ctx.fake, 'y'));
  assert.match(next.error, /Nothing sent: Simplepush refused the API token/);
  assert.equal(transport.calls.length, 1, 'never sent again by a scene');
  await settle();
  const mark = store.data.refused;
  assert.ok(matchesMark(mark, TOKEN));
  assert.ok(!JSON.stringify(store.data).includes(TOKEN));

  // A restart with the same token: still refused, nothing sent.
  const again = await connected({ transport, store });
  assert.match(again.fake.connectionStatus.message.en, /refused the API token/);
  const blocked = await within(scene(again.fake, 'z'));
  assert.match(blocked.error, /refused the API token/);
  assert.equal(transport.calls.length, 1);
});

test('the refusal is lifted by a new token (in memory, even if its marks match)', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(status(401, { error: 'authorization_error' }));
  const ctx = await connected({ transport });
  await within(scene(ctx.fake, 'x'));
  await settle();
  // A new token whose two marks match the kept ones (1 in 65 536).
  const salt = ctx.store.data.refused.salt;
  let other;
  for (let i = 0; !other; i += 1) {
    if (matchesMark(ctx.store.data.refused, `NewToken-${i}`)) other = `NewToken-${i}`;
  }
  assert.deepEqual(refusalMark(other, salt), ctx.store.data.refused);
  await within(ctx.fake.configUpdated({ api_token: other }));
  assert.equal(ctx.fake.connectionStatus.connected, true);
  const ack = await drive(ctx.clock, scene(ctx.fake, 'y'));
  assert.equal(ack.success, true);
  assert.equal(transport.calls.at(-1).token, other);
  await settle();
  assert.equal(ctx.store.data.refused, null);
});

test('after a restart, another token is tried; the same one typed again stays refused', async () => {
  const store = createMemoryStore({ refused: refusalMark(TOKEN), pauseLevel: 0 });
  const ctx = await connected({ store, config: { api_token: 'AnotherToken-123' } });
  assert.equal(ctx.fake.connectionStatus.connected, true);
  assert.equal((await within(scene(ctx.fake, 'x'))).success, true);
  await settle();
  assert.equal(store.data.refused, null);
});

test('the test button sends with a refused token, and its success lifts the refusal', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(status(401, { error: 'authorization_error' }));
  const ctx = await connected({ transport });
  await within(scene(ctx.fake, 'x'));
  const result = await drive(ctx.clock, ctx.fake.action('test_notification', {}));
  assert.equal(result.success, true);
  assert.match(result.data.message.en, /accepted by Simplepush/);
  assert.equal(transport.calls.length, 2);
  assert.equal(transport.notifications[1].title, 'Gladys');
  assert.equal(ctx.fake.connectionStatus.connected, true);
  assert.equal((await drive(ctx.clock, scene(ctx.fake, 'y'))).success, true);
  await settle();
  assert.equal(ctx.store.data.refused, null);
});

test('a 401 that is not authorization_error, a 403: refused notification, never a refused token', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(
    status(401, { error: 'write_protection_token_required' }),
    status(403, { error: 'not_topic_holder' }),
    status(400, { error: 'bad_request', msg: `contains ${TOKEN}` }),
  );
  const ctx = await connected({ transport, config: { api_token: TOKEN, topic: TOPIC } });
  const a = await within(scene(ctx.fake, 'a'));
  assert.match(a.error, /write-protected/);
  const b = await drive(ctx.clock, scene(ctx.fake, 'b'));
  assert.match(b.error, /does not hold the topic/);
  const c = await drive(ctx.clock, scene(ctx.fake, 'c'));
  assert.match(c.error, /HTTP 400 \(bad_request\)/);
  assert.equal((await drive(ctx.clock, scene(ctx.fake, 'd'))).success, true);
  assert.equal(transport.calls.length, 4);
  assertNoSecret(ctx, [a, b, c]);
});

test('a 429 pauses every send (Retry-After), kept in /data across a restart', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(
    status(429, { error: 'request_limit_exceeded' }, { 'retry-after': '300' }),
  );
  const store = createMemoryStore();
  const ctx = await connected({ transport, store });
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /answered HTTP 429: notification not sent, sending paused for 5 min/);
  const test2 = await within(ctx.fake.action('test_notification', {}));
  assert.match(test2.data.message.en, /slow down/);
  assert.equal(transport.calls.length, 1);
  await settle();
  const restarted = await connected({ transport, store, clock: ctx.clock });
  const blocked = await within(scene(restarted.fake, 'y'));
  assert.match(blocked.error, /slow down/);
  assert.equal(transport.calls.length, 1);
  await ctx.clock.advance(5 * 60_000);
  assert.equal((await within(scene(restarted.fake, 'z'))).success, true);
});

test('a 503 without Retry-After pauses one minute, doubled at the next', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(status(503), status(503));
  const ctx = await connected({ transport });
  assert.match((await within(scene(ctx.fake, 'x'))).error, /paused for 1 min/);
  await ctx.clock.advance(PAUSE_MIN);
  assert.match((await within(scene(ctx.fake, 'y'))).error, /paused for 2 min/);
});

test('sent without an answer: "without confirmation", never sent again', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(sentNoAnswer(), status(200, { odd: true }));
  const ctx = await connected({ transport });
  const a = await within(scene(ctx.fake, 'x'));
  assert.match(a.error, /Notification sent, without confirmation: api.simplepu.sh did not answer/);
  const b = await drive(ctx.clock, scene(ctx.fake, 'y'));
  assert.match(b.error, /without confirmation: the answer of api.simplepu.sh cannot be read/);
  assert.equal(transport.calls.length, 2);
});

test('never left: "nothing sent"; the next notification goes', async () => {
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(neverLeft(), status(302, ''));
  const ctx = await connected({ transport });
  assert.match(
    (await within(scene(ctx.fake, 'x'))).error,
    /Nothing sent: api.simplepu.sh cannot be reached/,
  );
  assert.match(ctx.fake.connectionStatus.message.en, /cannot be reached/);
  assert.match((await drive(ctx.clock, scene(ctx.fake, 'y'))).error, /redirection \(HTTP 302\)/);
  assert.equal((await drive(ctx.clock, scene(ctx.fake, 'z'))).success, true);
  assert.equal(ctx.fake.connectionStatus.connected, true);
});

test('a burst: one at a time, a second apart, all sent (5 scenes)', async () => {
  const ctx = await connected();
  const starts = [];
  const deliver = ctx.app.deliver.bind(ctx.app);
  ctx.app.deliver = (job) => {
    starts.push(ctx.app.lastStart);
    return deliver(job);
  };
  const acks = ['a', 'b', 'c', 'd', 'e'].map((m) => scene(ctx.fake, m));
  const all = await drive(ctx.clock, Promise.all(acks));
  assert.ok(all.every((a) => a.success));
  assert.deepEqual(
    ctx.transport.notifications.map((n) => n.content),
    ['a', 'b', 'c', 'd', 'e'],
  );
  for (let i = 1; i < starts.length; i += 1)
    assert.ok(starts[i] - starts[i - 1] >= SEND_GAP, String(starts));
});

test('queue full and deadline: nothing sent', async () => {
  const ctx = await connected();
  let release;
  ctx.transport.beforeAnswer = () => new Promise((resolve) => (release = resolve));
  const first = scene(ctx.fake, 'first');
  await settle();
  const waiting = Array.from({ length: QUEUE_MAX }, (_, i) => scene(ctx.fake, `w${i}`));
  const extra = await within(scene(ctx.fake, 'extra'));
  assert.match(extra.error, /too many notifications are waiting/);
  await ctx.clock.advance(SCENE_DEADLINE + 1);
  const late = await within(Promise.all(waiting));
  assert.ok(late.every((a) => /waited too long/.test(a.error)));
  release();
  assert.equal((await within(first)).success, true);
  assert.equal(ctx.transport.calls.length, 1);
});

test('the configuration changed while a notification waits for its key: nothing sent', async () => {
  // Without a topic: the key is derived at the send (with a topic, at the configuration).
  const ctx = makeApp({ config: { api_token: TOKEN, password: PASSWORD } });
  await within(ctx.gladys.connect());
  const original = ctx.derive;
  ctx.app.derive = async (...args) => {
    await within(ctx.fake.configUpdated({ api_token: TOKEN, password: 'new' }));
    return original(...args);
  };
  const ack = await within(scene(ctx.fake, 'x'));
  assert.match(ack.error, /the configuration changed/);
  assert.equal(ctx.transport.count(NOTIFY), 0);
});

test('missing or invalid configuration: nothing sent, the status says why', async () => {
  const ctx = await connected({ config: {} });
  assert.match(ctx.fake.connectionStatus.message.en, /Paste your Simplepush API token/);
  assert.match((await within(scene(ctx.fake, 'x'))).error, /Nothing sent: Paste/);
  await within(ctx.fake.configUpdated({ api_token: 'has space inside' }));
  assert.match(ctx.fake.connectionStatus.message.en, /cannot be read/);
  await within(ctx.fake.configUpdated({ api_token: TOKEN, password: 'a\u0000b' }));
  assert.match(ctx.fake.connectionStatus.message.en, /password .* cannot be read/);
  assert.equal(ctx.transport.calls.length, 0);
});

test('getConfig failing in `connected`: status says so, retried, then started', async () => {
  const ctx = makeApp();
  const original = ctx.gladys.getConfig.bind(ctx.gladys);
  // The first call is the SDK's own resync; the second is the integration's.
  let calls = 0;
  ctx.gladys.getConfig = async () => {
    calls += 1;
    if (calls === 2) throw Object.assign(new Error('boom'), { status: 500 });
    return original();
  };
  await within(ctx.gladys.connect());
  assert.match(ctx.fake.connectionStatus.message.en, /could not be read from Gladys yet/);
  assert.match((await within(scene(ctx.fake, 'x'))).error, /configuration is not read yet/);
  await ctx.clock.advance(5000);
  await settle();
  assert.equal(ctx.fake.connectionStatus.connected, true);
  assert.equal((await within(scene(ctx.fake, 'y'))).success, true);
});

test('/data unreadable: never written; a failing save never blocks a send', async () => {
  const store = createMemoryStore();
  store.broken = true;
  const transport = fakeTransport();
  transport.answers[NOTIFY].push(status(503));
  const ctx = await connected({ store, transport });
  await within(scene(ctx.fake, 'x'));
  await settle();
  assert.equal(store.saves, 0);

  const store2 = createMemoryStore();
  store2.failSave = true;
  const t2 = fakeTransport();
  t2.answers[NOTIFY].push(status(401, { error: 'authorization_error' }));
  const ctx2 = await connected({ store: store2, transport: t2 });
  assert.match((await within(scene(ctx2.fake, 'x'))).error, /refused the API token/);
  assert.match((await within(scene(ctx2.fake, 'y'))).error, /Nothing sent/);
  assert.equal(t2.calls.length, 1);
});

test('stop: waiting notifications dropped, nothing armed, nothing sent after', async () => {
  const ctx = await connected();
  await within(scene(ctx.fake, 'a'));
  const waiting = scene(ctx.fake, 'b');
  await settle();
  ctx.app.stop();
  assert.match((await within(waiting)).error, /integration is stopping/);
  assert.equal(ctx.clock.pending, 0, 'no timer armed after stop()');
  await ctx.clock.advance(10_000);
  assert.equal(ctx.transport.calls.length, 1);
});

test('the account salt follows the token', async () => {
  const transport = fakeTransport();
  transport.answers[USER].push(user('S1'), user('S2'));
  const ctx = await connected({ transport, config: { api_token: TOKEN, password: PASSWORD } });
  await within(scene(ctx.fake, 'a'));
  await within(ctx.fake.configUpdated({ api_token: 'OtherToken-99', password: PASSWORD }));
  await drive(ctx.clock, scene(ctx.fake, 'b'));
  assert.deepEqual(ctx.derive.calls, [
    [PASSWORD, 'S1'],
    [PASSWORD, 'S2'],
  ]);
  assert.equal(transport.calls.filter((c) => c.path === USER).at(-1).token, 'OtherToken-99');
});

test('a 503 while notifications wait: they are never sent during the pause', async () => {
  const transport = fakeTransport();
  let release;
  transport.answers[NOTIFY].push(() => new Promise((resolve) => (release = resolve)));
  const ctx = await connected({ transport });
  const first = scene(ctx.fake, 'a');
  await settle();
  const second = scene(ctx.fake, 'b');
  await settle();
  release(status(503));
  assert.match((await within(first)).error, /HTTP 503/);
  const late = await drive(ctx.clock, second);
  assert.match(late.error, /slow down/);
  assert.equal(transport.calls.length, 1);
});

test('a failed salt read of a previous token does not delay the new token', async () => {
  const transport = fakeTransport();
  transport.answers[USER].push(status(401, { error: 'authorization_error' }));
  const ctx = await connected({ transport, config: { api_token: TOKEN, password: PASSWORD } });
  assert.match((await within(scene(ctx.fake, 'a'))).error, /could not be read/);
  await within(ctx.fake.configUpdated({ api_token: 'OtherToken-99', password: PASSWORD }));
  const ack = await drive(ctx.clock, scene(ctx.fake, 'b'));
  assert.equal(ack.success, true);
  assert.equal(transport.count(USER), 2);
});
