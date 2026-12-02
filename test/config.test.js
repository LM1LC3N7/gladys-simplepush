// -----------------------------------------------------------------------------
// The configuration normalized: token, topic and password checked, the
// password kept exactly as typed, every error a code (never the value).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, sameConfig, sendBlocker } from '../src/config.js';
import { prepareMessage, prepareText, priorityOf } from '../src/simplepush.js';

test('the token: trimmed, printable, 8 to 512 characters, no space', () => {
  assert.deepEqual(normalizeConfig({ api_token: '  abcdefgh  ' }).token, { value: 'abcdefgh' });
  assert.deepEqual(normalizeConfig({}).token, { error: 'token_missing' });
  for (const bad of [
    'short',
    'with space inside',
    'a\r\nInjected: x',
    'é'.repeat(10),
    'x'.repeat(513),
  ]) {
    assert.deepEqual(normalizeConfig({ api_token: bad }).token, { error: 'token_invalid' }, bad);
  }
});

test('the topic: trimmed, optional, bounded, no control character', () => {
  assert.equal(normalizeConfig({ topic: ' family ' }).topic.value, 'family');
  assert.equal(normalizeConfig({ topic: '' }).topic.value, '');
  assert.equal(normalizeConfig({ topic: 42 }).topic.value, '');
  assert.equal(normalizeConfig({ topic: 'a\nb' }).topic.error, 'topic_invalid');
  assert.equal(normalizeConfig({ topic: 'é'.repeat(101) }).topic.error, 'topic_invalid');
  assert.equal(normalizeConfig({ topic: 'é'.repeat(100) }).topic.value, 'é'.repeat(100));
});

test('the password: kept exactly as typed, only nothing is none, blanks and controls refused', () => {
  assert.equal(normalizeConfig({ password: ' pw ' }).password.value, ' pw ');
  assert.equal(normalizeConfig({ password: '' }).password.value, '');
  for (const blank of ['   ', '\t', '\u00a0', '\u3000 \u2003']) {
    const { password } = normalizeConfig({ password: blank });
    assert.equal(password.error, 'password_invalid');
    assert.equal(password.value, undefined);
  }
  assert.equal(normalizeConfig({}).password.value, '');
  assert.equal(normalizeConfig({ password: 'a\u0085b' }).password.error, 'password_invalid');
  assert.equal(normalizeConfig({ password: 'x'.repeat(257) }).password.error, 'password_invalid');
});

test('the blocker and the comparison never carry a value', () => {
  assert.equal(sendBlocker(normalizeConfig({ api_token: 'abcdefgh' })), '');
  assert.equal(
    sendBlocker(normalizeConfig({ api_token: 'abcdefgh', topic: 'a\u0000' })),
    'topic_invalid',
  );
  assert.equal(
    sendBlocker(normalizeConfig({ api_token: 'abcdefgh', password: 'a\u0000' })),
    'password_invalid',
  );
  const a = normalizeConfig({ api_token: 'abcdefgh', password: 'p' });
  assert.ok(sameConfig(a, normalizeConfig({ api_token: 'abcdefgh', password: 'p' })));
  assert.ok(!sameConfig(a, normalizeConfig({ api_token: 'abcdefgh', password: 'q' })));
  assert.ok(!sameConfig(a, normalizeConfig({ api_token: 'abcdefgi', password: 'p' })));
});

test('texts and priority', () => {
  assert.equal(prepareText(null, 10), '');
  assert.equal(prepareText(12, 10), '12');
  assert.equal(prepareText('a\tb', 10), 'a\tb');
  assert.equal(prepareText('a\tb', 10, { lines: false }), 'a b');
  assert.equal(prepareText('abcdefghijkl', 5), 'abcd…');
  assert.equal(prepareText('😀😀😀😀😀😀', 5), '😀😀😀😀…');
  assert.equal(priorityOf('5', '3'), 5);
  assert.equal(priorityOf(1, '3'), 1);
  assert.equal(priorityOf('0', '3'), 3);
  assert.equal(priorityOf('4.5', '3'), 3);
  assert.deepEqual(prepareMessage({ content: ' hi ' }, '3'), {
    title: '',
    content: 'hi',
    priority: 3,
  });
});

test('a refused token: two marks, both needed, never the token', async () => {
  const { matchesMark, readMark, refusalMark } = await import('../src/refusal.js');
  const mark = refusalMark('the-refused-token');
  assert.ok(matchesMark(mark, 'the-refused-token'));
  assert.ok(!JSON.stringify(mark).includes('refused-token'));
  assert.deepEqual(readMark(mark), mark);
  assert.equal(readMark({ ...mark, a: 256 }), undefined);
  assert.equal(readMark({ ...mark, salt: 'zz' }), undefined);
  assert.equal(readMark(null), undefined);
  // A token matching the first mark only is not the refused one.
  let half;
  for (let i = 0; !half; i += 1) {
    const other = refusalMark(`t-${i}`, mark.salt);
    if (other.a === mark.a && other.b !== mark.b) half = `t-${i}`;
  }
  assert.ok(!matchesMark(mark, half));
  assert.ok(!matchesMark(undefined, 'the-refused-token'));
});
