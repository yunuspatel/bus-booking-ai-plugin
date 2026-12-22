import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asciiDigits, matchOption, spokenToDigits, spokenToEmail, spokenToMobile, spokenToName, yesNo } from '../src/assistant/client/normalize.js';

test('asciiDigits converts Devanagari and Gujarati digits', () => {
  assert.equal(asciiDigits('९८७६'), '9876');
  assert.equal(asciiDigits('૯૮૭૬'), '9876');
  assert.equal(asciiDigits('abc 12'), 'abc 12');
});

test('spokenToDigits: English words, digits and double/triple', () => {
  assert.equal(spokenToDigits('nine eight seven six five four three two one zero'), '9876543210');
  assert.equal(spokenToDigits('98765 43210'), '9876543210');
  assert.equal(spokenToDigits('nine eight double seven six five four three two one'), '9877654321');
  assert.equal(spokenToDigits('triple nine one two'), '99912');
  assert.equal(spokenToDigits('double 5'), '55');
  assert.equal(spokenToDigits('uh nine eight please'), '98');
});

test('spokenToDigits: Hindi and Gujarati', () => {
  assert.equal(spokenToDigits('नौ आठ सात छह पांच चार तीन दो एक शून्य'), '9876543210');
  assert.equal(spokenToDigits('९८७६५४३२१०'), '9876543210');
  assert.equal(spokenToDigits('નવ આઠ સાત છ પાંચ ચાર ત્રણ બે એક શૂન્ય'), '9876543210');
  assert.equal(spokenToDigits('डबल सात'), '77');
});

test('spokenToDigits: a "double" before a non-digit does not leak onto the next digit', () => {
  assert.equal(spokenToDigits('double hello five'), '5');
});

test('spokenToMobile drops country code and leading zero', () => {
  assert.equal(spokenToMobile('plus 91 98765 43210'), '9876543210');
  assert.equal(spokenToMobile('09876543210'), '9876543210');
  assert.equal(spokenToMobile('9876543210'), '9876543210');
  assert.equal(spokenToMobile('12345'), '12345'); // left for validation to reject
});

test('spokenToEmail', () => {
  assert.equal(spokenToEmail('john dot smith at the rate gmail dot com'), 'john.smith@gmail.com');
  assert.equal(spokenToEmail('John Smith at gmail dot com'), 'johnsmith@gmail.com');
  assert.equal(spokenToEmail('a underscore b at example dot co dot in'), 'a_b@example.co.in');
  assert.equal(spokenToEmail('raj one two three at the rate yahoo dot com'), 'raj123@yahoo.com');
  assert.equal(spokenToEmail('info dash desk at the rate site dot org'), 'info-desk@site.org');
  assert.equal(spokenToEmail('raj@gmail.com'), 'raj@gmail.com');
  assert.equal(spokenToEmail('raj डॉट पटेल एट द रेट जीमेल डॉट कॉम'.replace(/जीमेल|कॉम/g, m => (m === 'जीमेल' ? 'gmail' : 'com'))), 'raj.पटेल@gmail.com');
});

test('spokenToEmail does not turn ambiguous words into digits', () => {
  assert.equal(spokenToEmail('go to for at the rate site dot com'), 'gotofor@site.com');
});

test('spokenToName tidies spacing and capitalises Latin words', () => {
  assert.equal(spokenToName('  asha   shah. '), 'Asha Shah');
  assert.equal(spokenToName("o'brien"), "O'brien");
  assert.equal(spokenToName('યુનુસ પટેલ'), 'યુનુસ પટેલ');
  // recognisers sometimes spell a name letter by letter
  assert.equal(spokenToName('M E E R A Shah'), 'Meera Shah');
  assert.equal(spokenToName('a s h a shah'), 'Asha Shah');
  assert.equal(spokenToName('J R'), 'J R'); // only 2 letters: leave alone (initials)
  assert.equal(spokenToName('Raj K Shah'), 'Raj K Shah');
});

test('yesNo in three languages', () => {
  for (const s of ['yes', 'Yes please', 'okay', 'haan', 'हाँ', 'हां जी', 'હા', 'proceed']) assert.equal(yesNo(s), 'yes', s);
  for (const s of ['no', 'nope', 'cancel', 'nahi', 'नहीं', 'ना', 'ના', 'નથી']) assert.equal(yesNo(s), 'no', s);
  for (const s of ['maybe', '', 'yes no', 'banana']) assert.equal(yesNo(s), null, s);
});

test('matchOption: number, ordinal, label', () => {
  const labels = ['VOLVO AC Seater', 'EXPRESS Non-AC', 'Gurjarnagri Sleeper'];
  assert.equal(matchOption('2', labels), 1);
  assert.equal(matchOption('number two', labels), 1);
  assert.equal(matchOption('option 3', labels), 2);
  assert.equal(matchOption('first', labels), 0);
  assert.equal(matchOption('पहला', labels), 0);
  assert.equal(matchOption('બીજો', labels), 1);
  assert.equal(matchOption('volvo', labels), 0);
  assert.equal(matchOption('the express one', labels), 1);
  assert.equal(matchOption('sleeper', labels), 2);
});

test('matchOption refuses to guess', () => {
  const labels = ['Ahmedabad Gita Mandir', 'Ahmedabad Paldi', 'Rajkot'];
  assert.equal(matchOption('ahmedabad', labels), -1); // ambiguous: two matches
  assert.equal(matchOption('surat', labels), -1); // no match
  assert.equal(matchOption('7', labels), -1); // out of range
  assert.equal(matchOption('', labels), -1);
});
