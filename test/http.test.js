// -----------------------------------------------------------------------------
// The transport on REAL sockets (127.0.0.1, the kit's HTTPS server, its
// certificate as the only authority): headers, bounded answers, a deadline, no
// redirect followed, a certificate refused before the body leaves; the
// answers of the API read; then the whole app against a fake Simplepush, with
// the real key derivation and the official SDK opening what was sent.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { decrypt, deriveKey as sdkDerive } from '@simplepush/sdk';
import { SimplepushApp } from '../src/app.js';
import { CODES, apiRequest } from '../src/http.js';
import { createMemoryStore } from '../src/store.js';
import { errorCode, interpretNotify, interpretUser, retryAfterMs } from '../src/simplepush.js';
import { blackhole, certs, httpsServer, refusePort, reply } from './kit/index.mjs';
import { within } from './helpers/app.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const TOKEN = 'TestToken-abcdef123456';
const api = (port) => ({ host: '127.0.0.1', port, servername: 'device', ca: certs.device.cert });
const options = (extra = {}) => ({
  method: 'POST',
  path: '/v1/notifications/json',
  token: TOKEN,
  body: Buffer.from('{"content":"hello"}'),
  timeout: 3000,
  maxBytes: 16 * 1024,
  ...extra,
});
const GROUP = { groupId: 'grpntf_1', createdAt: 'now', groupWaitToken: 'w', instances: [] };

test('a request: token header, JSON body, user agent, the answer read', async (t) => {
  const srv = await httpsServer({ routes: { 'POST /v1/notifications/json': () => GROUP } });
  t.after(() => srv.close());
  const answer = await within(apiRequest(api(srv.port), options()));
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.body), GROUP);
  const [request] = srv.requests;
  assert.equal(request.headers['api-token'], TOKEN);
  assert.equal(request.headers['content-type'], 'application/json');
  assert.equal(request.headers.accept, 'application/json');
  assert.match(
    request.headers['user-agent'],
    new RegExp(`^gladys-simplepush/${pkg.version.replaceAll('.', '\\.')} \\(\\+https://github`),
  );
  assert.deepEqual(request.json, { content: 'hello' });
});

test('a certificate the authorities do not know: refused, nothing sent', async (t) => {
  const srv = await httpsServer({ cert: certs.impostor, routes: { '/v1/user': {} } });
  t.after(() => srv.close());
  await assert.rejects(
    within(apiRequest(api(srv.port), options())),
    (err) => err.code === CODES.CERTIFICATE && err.notSent === true && !err.message.includes(TOKEN),
  );
  assert.equal(srv.requests.length, 0);
  // The real target never turns the check off.
  const source = readFileSync(new URL('../src/http.js', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*)/.test(line))
    .join('\n');
  assert.doesNotMatch(source, /rejectUnauthorized\s*:/);
});

test('the answer size is capped; a redirect is returned, never followed', async (t) => {
  const srv = await httpsServer({
    routes: {
      'POST /v1/notifications/json': () => ({ x: 'y'.repeat(40_000) }),
      'GET /v1/user': () => reply(302, '', { location: 'https://elsewhere.example/' }),
    },
  });
  t.after(() => srv.close());
  await assert.rejects(
    within(apiRequest(api(srv.port), options())),
    (err) => err.code === CODES.TOO_LARGE,
  );
  const redirect = await within(
    apiRequest(api(srv.port), options({ method: 'GET', path: '/v1/user', body: undefined })),
  );
  assert.equal(redirect.status, 302);
  assert.equal(srv.requests.length, 2);
});

test('no TLS answer within the deadline: timeout, nothing sent; a refused port: nothing sent', async (t) => {
  const hole = await blackhole();
  t.after(() => hole.close());
  await assert.rejects(
    within(apiRequest(api(hole.port), options({ timeout: 300 }))),
    (err) => err.code === CODES.TIMEOUT && err.notSent === true,
  );
  const port = await refusePort();
  await assert.rejects(
    within(apiRequest(api(port), options())),
    (err) => err.code === CODES.UNREACHABLE && err.notSent === true,
  );
});

test('a silent API after the request: timeout, sent without confirmation', async (t) => {
  const srv = await httpsServer({ routes: { 'POST /v1/notifications/json': 'silent' } });
  t.after(() => srv.close());
  await assert.rejects(
    within(apiRequest(api(srv.port), options({ timeout: 500 }))),
    (err) => err.code === CODES.TIMEOUT && err.notSent === false,
  );
});

test('the answers of the API', () => {
  const r = (status, body, headers = {}) => ({
    status,
    headers,
    body: Buffer.from(JSON.stringify(body)),
  });
  assert.deepEqual(interpretNotify(r(200, GROUP), 0), { kind: 'ok' });
  assert.deepEqual(interpretNotify(r(200, { notificationId: 'ntf_1' }), 0), { kind: 'ok' });
  assert.deepEqual(interpretNotify(r(200, { groupId: 7 }), 0), { kind: 'unconfirmed' });
  assert.deepEqual(interpretNotify(r(201, []), 0), { kind: 'unconfirmed' });
  assert.deepEqual(interpretNotify(r(401, { error: 'authorization_error' }), 0), {
    kind: 'token_refused',
  });
  assert.deepEqual(interpretNotify(r(403, { error: 'authorization_error' }), 0), {
    kind: 'refused',
    status: 403,
    code: 'authorization_error',
  });
  assert.deepEqual(interpretNotify(r(401, 'x'), 0), { kind: 'refused', status: 401, code: null });
  assert.deepEqual(interpretNotify(r(429, {}, { 'retry-after': '30' }), 0), {
    kind: 'pause',
    status: 429,
    retryAfter: 30_000,
  });
  assert.deepEqual(interpretNotify(r(503, {}), 0), {
    kind: 'pause',
    status: 503,
    retryAfter: undefined,
  });
  assert.deepEqual(interpretNotify(r(301, {}), 0), { kind: 'redirect', status: 301 });
  assert.deepEqual(interpretUser(r(200, { passwordSalt: 'abc' }), 0), {
    kind: 'salt',
    salt: 'abc',
  });
  assert.deepEqual(interpretUser(r(200, { passwordSalt: '' }), 0), { kind: 'unread', status: 200 });
  assert.deepEqual(interpretUser(r(200, { passwordSalt: 'x'.repeat(257) }), 0), {
    kind: 'unread',
    status: 200,
  });
  assert.deepEqual(interpretUser(r(401, { error: 'authorization_error' }), 0), {
    kind: 'unread',
    status: 401,
  });
  assert.equal(interpretUser(r(502, {}), 0).kind, 'pause');
  assert.equal(errorCode(Buffer.from('{"error":"Bad Code With Spaces"}')), null);
  assert.equal(retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.UTC(2015, 9, 21, 7, 27)), 60_000);
  assert.equal(retryAfterMs('99999999', 0), 6 * 60 * 60_000);
  assert.equal(retryAfterMs('soon', 0), undefined);
  assert.equal(retryAfterMs('0', 0), undefined);
});

test('the whole app against a fake Simplepush: protected, opened by the official SDK', async (t) => {
  const salt = 'srv-salt-1234';
  const srv = await httpsServer({
    routes: {
      'GET /v1/user': { id: 'usr_1', passwordSalt: salt },
      'POST /v1/notifications/json': () => GROUP,
    },
  });
  t.after(() => srv.close());
  const password = 'correct horse';
  const gladys = createFakeGladys({
    selector: 'simplepush',
    config: { api_token: TOKEN, password },
  });
  const app = new SimplepushApp({ gladys, store: createMemoryStore(), api: api(srv.port) });
  t.after(() => app.stop());
  gladys.onSceneAction('send_notification', (f) => app.sceneSend(f));
  gladys.on('connected', () => app.onConnected());
  await within(gladys.connect());
  const ack = await within(
    gladys.fake.sceneAction('send_notification', {
      title: 'Alarm',
      message: 'Intrusion',
      priority: '4',
    }),
    15_000,
  );
  assert.equal(ack.success, true);
  assert.equal(srv.count('GET /v1/user'), 1);
  const sent = srv.requests.find((r) => r.method === 'POST').json;
  const { symmetricKey, fingerprint } = await sdkDerive(password, salt);
  assert.equal(sent.encryption.keyFingerprint, fingerprint);
  assert.equal(await decrypt(symmetricKey, sent.title), 'Alarm');
  assert.equal(await decrypt(symmetricKey, sent.content), 'Intrusion');
  assert.equal(sent.priority, 4);
  const raw = JSON.stringify(srv.requests.map((r) => r.body));
  assert.ok(!raw.includes('Intrusion') && !raw.includes(password) && !raw.includes(salt));
  assert.ok(!JSON.stringify(gladys.fake.connectionStatuses).includes(salt));
});
