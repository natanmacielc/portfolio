import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scan } from '../pii-guard.mjs';

// Fixtures are assembled at run time so this file never contains a phone-shaped literal itself.
const n = (...parts) => parts.join('');
const mobile = n('11', '9', '8765', '4321');

test('finds Brazilian phone numbers in their common spellings', () => {
  for (const text of [
    `call ${n('+55 ', '11 ', '9', '8765-4321')}`,
    `call ${n('+55', '(11)', '98765', '4321')}`,
    `call ${n('(11) ', '98765-4321')}`,
    `call ${n('11 ', '98765-4321')}`,
    `https://wa.me/${n('55', mobile)}`,
    `api.whatsapp.com/send?phone=${n('55', mobile)}`,
    `digits ${mobile} only`,
  ]) assert.equal(scan(text).filter((f) => f.kind === 'phone').length, 1, text);
});

test('leaves numbers that are not phones alone', () => {
  for (const text of ['epoch 1733616000000 ms', 'year 2026-12-08', 'id 12345678901', 'regex /\\+\\s?55[\\s().-]*\\d{2}/',
    'price US$ 1.000,00', 'version 22.23.4']) assert.deepEqual(scan(text), [], text);
});

test('the fraction of a decimal number is not a phone, but the same digits on their own still are', () => {
  // three.js ships `#define GOLDEN_ANGLE 2.399963229…` in a shader; the build's minified chunk keeps 11 of the digits.
  const fraction = n('39', '9', '96322', '973');
  assert.deepEqual(scan(`#define GOLDEN_ANGLE 2.${fraction}`), []);
  assert.equal(scan(`call ${fraction}`).length, 1);
  assert.equal(scan(`call ${mobile}.`).length, 1, 'a full stop after a phone is still a phone');
});

test('allows the public contact address, the site domain and documentation domains only', () => {
  const contact = n('someone', '@', 'mail', '.test.org');
  assert.deepEqual(scan(`write to ${contact}`, [contact]), []);
  for (const ok of ['hello@natancavalcanti.dev', 'hello@nimbos.solutions', 'ada@example.com', 'ada.l+jobs@mail.example.co.uk', 'icon@2x.png', 'b@x.io']) {
    assert.deepEqual(scan(ok), [], ok);
  }
  const personal = n('jane.doe', '@', 'gmail', '.com');
  const [f] = scan(`reach me at ${personal}`);
  assert.equal(f.kind, 'email');
  assert.ok(!f.sample.includes('doe@gmail'), 'the report redacts the match');
});

test('a line marked pii-allow is skipped, with its line number reported otherwise', () => {
  assert.deepEqual(scan(`fixture ${mobile} // pii-allow`), []);
  assert.equal(scan(`a\nb ${mobile}`)[0].line, 2);
});
