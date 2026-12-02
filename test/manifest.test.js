// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code, so a key renamed on one side only fails here.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  ACK_MARGIN,
  ACTIONS,
  DEFAULT_PRIORITY,
  MAX_CONTENT,
  MAX_TITLE,
  PRIORITIES,
  REQUEST_TIMEOUT,
  SCENE_ACTIONS,
  SCENE_DEADLINE,
  TEST_DEADLINE,
  USER_AGENT,
  VERSION,
} from '../src/constants.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const handlers = read('src/handlers.js');
const app = read('src/app.js');

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, entry] of node.entries()) yield* texts(entry, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

const allFields = [
  ...manifest.config_schema,
  ...manifest.actions.flatMap((a) => a.fields ?? []),
  ...manifest.scene_actions.flatMap((a) => a.fields ?? []),
];

test('the store basics: one version everywhere, never pinned', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'provider');
  assert.equal(manifest.gladys_version, '>=5.1.0');
  assert.equal(manifest.countries, undefined, 'worldwide: no countries');
  assert.equal(manifest.keywords, undefined);
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.name, 'gladys-simplepush');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(VERSION, pkg.version);
  assert.ok(
    USER_AGENT.startsWith(`gladys-simplepush/${pkg.version} (+https://github.com/LM1LC3N7/`),
  );
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/gladys-simplepush:${manifest.version}`);
  assert.equal(pkg.scripts.test, 'node --test --test-timeout=60000');
  assert.match(pkg.dependencies['@gladysassistant/integration-sdk'], /^\^0\.16\./);
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), [
    '@gladysassistant/integration-sdk',
    'libsodium-wrappers-sumo',
  ]);
  assert.equal(pkg.dependencies['@simplepush/sdk'], undefined, 'the official SDK: tests only');
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/LM1LC3N7/gladys-simplepush/main/cover.png',
  );
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.categories, ['notifications']);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    const docs = read(`docs/${lang}.md`);
    assert.ok(docs.length >= 300);
    assert.match(docs, /not\s+affiliated\s+with\s+Simplepush|sans\s+lien\s+avec\s+Simplepush/i);
    assert.match(
      docs,
      /never\s+been\s+tested\s+with\s+a\s+real\s+Simplepush|jamais\s+été\s+testée\s+avec\s+un\s+vrai\s+compte\s+Simplepush/i,
    );
  }
});

test('every text is in English and French', () => {
  for (const [path, text] of texts(manifest)) {
    for (const lang of ['en', 'fr']) assert.ok(text[lang]?.trim(), `${path} needs ${lang}`);
  }
  for (const field of allFields.filter((f) => f.placeholder !== undefined)) {
    assert.equal(typeof field.placeholder, 'object', `${field.key}: placeholder`);
  }
});

test('no network capture, no extra container, no device, no webhook', () => {
  for (const key of ['network_discovery', 'network_wake', 'containers', 'widgets', 'webhooks']) {
    assert.equal(manifest[key], undefined, key);
  }
  assert.equal(manifest.scene_triggers, undefined);
});

test('the configuration matches the code; secrets without default; no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.deepEqual(fields[key]?.default, value, key);
  }
  for (const field of manifest.config_schema.filter((f) => f.default !== undefined)) {
    assert.ok(field.key in DEFAULT_CONFIG, `${field.key} has no default in the code`);
  }
  for (const field of allFields) assert.doesNotMatch(field.key, /^gladys_/, field.key);
  assert.deepEqual(
    manifest.config_schema.filter((f) => f.type === 'secret').map((f) => f.key),
    ['api_token', 'password'],
  );
  for (const secret of manifest.config_schema.filter((f) => f.type === 'secret')) {
    assert.equal(secret.default, undefined, secret.key);
    assert.equal(secret.placeholder, undefined, secret.key);
    assert.match(secret.description.fr, /[Gg]ardé par Gladys dans sa base, jamais réaffiché/);
    assert.match(secret.description.en, /[Kk]ept by Gladys in its database, never shown again/);
  }
  assert.match(fields.password.description.en, /never sent anywhere/);
  assert.equal(fields.api_token.required, true);
  assert.equal(fields.password.required, false);
  assert.equal(fields.topic.type, 'string');
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    assert.equal(
      section.required ?? section.default ?? section.placeholder,
      undefined,
      section.key,
    );
    for (const lang of ['en', 'fr']) {
      assert.ok(section.description[lang].length <= 1000, `${section.key}.${lang}`);
    }
    assert.ok((section.links ?? []).every((l) => l.url.startsWith('https://')));
  }
});

test('the button and the scene action are the ones the code handles, with room for their work', () => {
  assert.deepEqual(
    manifest.actions.map((a) => a.key),
    Object.values(ACTIONS),
  );
  assert.ok(handlers.includes('onAction(ACTIONS.TEST'));
  // Queue + salt read + request + key derivation and ack, under the ack delay.
  const budget = (deadline) => deadline + 2 * REQUEST_TIMEOUT + ACK_MARGIN;
  assert.ok(manifest.actions[0].timeout_seconds * 1000 >= budget(TEST_DEADLINE));

  assert.deepEqual(
    manifest.scene_actions.map((a) => a.key),
    Object.values(SCENE_ACTIONS),
  );
  assert.ok(handlers.includes('onSceneAction(SCENE_ACTIONS.SEND'));
  const send = manifest.scene_actions[0];
  assert.ok(send.timeout_seconds * 1000 >= budget(SCENE_DEADLINE));
  assert.ok(send.timeout_seconds <= 120);
  assert.ok(send.description.en.includes(String(MAX_CONTENT)));
  assert.ok(send.description.en.includes(String(MAX_TITLE)));
  assert.equal(send.outputs, undefined);
  // The field keys the code reads.
  assert.deepEqual(
    send.fields.map((f) => f.key),
    ['title', 'message', 'priority'],
  );
  assert.ok(app.includes('fields.title') && app.includes('fields.message'));
  assert.ok(app.includes('fields.priority'));
  assert.deepEqual(
    manifest.actions[0].fields.map((f) => f.key),
    ['message'],
  );
  // A required field of a published action needs a default or stays as published.
  assert.deepEqual(
    send.fields.filter((f) => f.required).map((f) => f.key),
    ['message'],
  );
});

test('select options follow the rules of the core', () => {
  const priority = manifest.scene_actions[0].fields.find((f) => f.key === 'priority');
  assert.equal(priority.type, 'select');
  assert.equal(priority.default, DEFAULT_PRIORITY);
  assert.deepEqual(
    priority.options.map((o) => o.value),
    PRIORITIES,
  );
  for (const field of allFields.filter((f) => f.options)) {
    const values = field.options.map((o) => o.value);
    assert.equal(new Set(values).size, values.length, `${field.key}: unique values`);
    for (const option of field.options) {
      assert.deepEqual(Object.keys(option).sort(), ['label', 'value']);
      assert.equal(typeof option.value, 'string');
      assert.ok(option.value.length > 0);
      for (const lang of ['en', 'fr']) {
        const label = option.label[lang];
        assert.equal(typeof label, 'string');
        assert.ok(
          label.length > 0 && label === label.trim(),
          `${field.key}.${option.value}.${lang}`,
        );
      }
    }
  }
});

test('the image ships the license and the notices', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY [^\n]*LICENSE[^\n]*THIRD_PARTY_NOTICES\.md/);
  assert.match(dockerfile, /npm ci --omit=dev --ignore-scripts/);
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /@simplepush\/sdk/);
  assert.match(notices, /libsodium/);
  assert.match(notices, /MIT License/);
  assert.match(notices, /ISC/);
});
