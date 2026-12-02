// -----------------------------------------------------------------------------
// The end-to-end protection against the official SDK (@simplepush/sdk, a dev
// dependency only): the same key and fingerprint for the same password and
// salt, and a sealed field the SDK opens. Real Argon2id (64 MiB, ~0.3 s).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decrypt, deriveKey as sdkDerive } from '@simplepush/sdk';
import { deriveKey, sealText } from '../src/crypto.js';
import { notificationBody } from '../src/simplepush.js';

test('the key and its fingerprint are the ones of the official SDK', async () => {
  for (const [password, salt] of [
    ['hunter2', 'my-topic'],
    ['pässwörd with spaces ', 'Sel-du-compte-ÀÉ'],
  ]) {
    const ours = await deriveKey(password, salt);
    const theirs = await sdkDerive(password, salt);
    assert.deepEqual(Buffer.from(ours.key), Buffer.from(theirs.symmetricKey));
    assert.equal(ours.fingerprint, theirs.fingerprint);
  }
  const a = await deriveKey('hunter2', 'my-topic');
  const b = await deriveKey('hunter2', 'my-topic2');
  assert.notEqual(a.fingerprint, b.fingerprint);
});

test('a sealed field opens with the official SDK; a fresh nonce each time', async () => {
  const { key } = await deriveKey('hunter2', 'my-topic');
  const text = 'Porte d’entrée ouverte 🚪\nligne 2';
  const one = await sealText(key, text);
  const two = await sealText(key, text);
  assert.notEqual(one, two);
  assert.equal(await decrypt(key, one), text);
  assert.equal(await decrypt(key, two), text);
});

test('a sealed notification body: routing readable, texts and marker as the SDK reads them', async () => {
  const seal = await deriveKey('hunter2', 'alerts');
  const body = JSON.parse(
    await notificationBody(
      { topic: 'alerts', title: 'Alarm', content: 'Intrusion', priority: 4 },
      seal,
    ),
  );
  assert.equal(body.topic, 'alerts');
  assert.equal(body.priority, 4);
  assert.deepEqual(body.encryption, { type: 'personal', keyFingerprint: seal.fingerprint });
  assert.equal(await decrypt(seal.key, body.title), 'Alarm');
  assert.equal(await decrypt(seal.key, body.content), 'Intrusion');
});

test('a rejected sodium.ready is not kept: the next call tries again', async () => {
  const { default: sodiumModule } = await import('libsodium-wrappers-sumo');
  // A fresh instance of the module: its cache is empty.
  const { sodium } = await import('../src/crypto.js?rejected-ready');
  const real = sodiumModule.ready;
  sodiumModule.ready = Promise.reject(new Error('wasm failed'));
  try {
    await assert.rejects(sodium(), /wasm failed/);
  } finally {
    sodiumModule.ready = real;
  }
  assert.equal(typeof (await sodium()).crypto_pwhash, 'function');
});
