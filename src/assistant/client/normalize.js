// Pure helpers that turn what a speech recogniser returns into what a form field needs.
// Plain JavaScript on purpose: this file is BOTH unit-tested in Node and pasted into the browser page by bridge.ts
// (no imports; every top-level `export` is stripped when injected).

const NUMBER_WORDS = {
  // English (incl. common mis-hearings inside digit strings)
  zero: 0, oh: 0, o: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9,
  // Hindi (Devanagari + common romanised)
  'शून्य': 0, 'ज़ीरो': 0, 'जीरो': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'छे': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'नव': 9,
  shunya: 0, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chah: 6, saat: 7, aath: 8, nau: 9,
  // Gujarati
  'શૂન્ય': 0, 'એક': 1, 'બે': 2, 'ત્રણ': 3, 'ચાર': 4, 'પાંચ': 5, 'છ': 6, 'સાત': 7, 'આઠ': 8, 'નવ': 9,
  be: 2, tran: 3, chha: 6, nav: 9,
};
const MULTIPLIERS = { double: 2, dubble: 2, triple: 3, 'डबल': 2, 'ट्रिपल': 3, 'ડબલ': 2, 'ટ્રિપલ': 3 };
const ORDINALS = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  'पहला': 1, 'पहली': 1, 'दूसरा': 2, 'दूसरी': 2, 'तीसरा': 3, 'तीसरी': 3, 'चौथा': 4, 'चौथी': 4,
  'પહેલો': 1, 'પહેલી': 1, 'પહેલું': 1, 'બીજો': 2, 'બીજી': 2, 'બીજું': 2, 'ત્રીજો': 3, 'ત્રીજી': 3, 'ત્રીજું': 3, 'ચોથો': 4,
};
const YES_WORDS = ['yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'sure', 'correct', 'confirm', 'confirmed', 'proceed', 'haan', 'han', 'ha', 'haa', 'ji', 'theek', 'thik',
  'हाँ', 'हां', 'हा', 'जी', 'ठीक', 'हाँजी', 'હા', 'જી', 'ઠીક', 'બરાબર'];
const NO_WORDS = ['no', 'nope', 'cancel', 'stop', 'nahi', 'nahin', 'nai', 'na', 'नहीं', 'नही', 'ना', 'नहि', 'ના', 'નહીં', 'નહિ', 'નથી'];
const FILLER_WORDS = ['number', 'option', 'choice', 'the', 'one', 'नंबर', 'नम्बर', 'ऑप्शन', 'विकल्प', 'નંબર', 'ઓપ્શન', 'વિકલ્પ'];

/** Hindi (Devanagari) and Gujarati digits -> ASCII digits. */
export function asciiDigits(text) {
  return String(text).replace(/[\u0966-\u096F]/g, c => String(c.charCodeAt(0) - 0x0966)).replace(/[\u0AE6-\u0AEF]/g, c => String(c.charCodeAt(0) - 0x0AE6));
}

function tokens(text) {
  return asciiDigits(String(text).toLowerCase()).split(/[\s,.\-_/]+/).filter(Boolean);
}

/**
 * "nine eight double seven six five four three two one" -> "9877654321" (digits only, no spaces).
 * Unknown words are dropped. Understands English, Hindi and Gujarati number words and "double"/"triple".
 */
export function spokenToDigits(text) {
  let out = '';
  let repeat = 1;
  for (const tok of tokens(text)) {
    if (Object.prototype.hasOwnProperty.call(MULTIPLIERS, tok)) { repeat = MULTIPLIERS[tok]; continue; }
    let digits = '';
    if (/^\d+$/.test(tok)) digits = tok;
    else if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, tok)) digits = String(NUMBER_WORDS[tok]);
    else { repeat = 1; continue; }
    // "double" applies to the next single digit: "double seven" -> 77. For a multi-digit token, repeat its last digit.
    out += repeat > 1 ? digits.slice(0, -1) + digits.slice(-1).repeat(repeat) : digits;
    repeat = 1;
  }
  return out;
}

/** Mobile numbers: digits only, drops a leading +91 / 91 / 0 when the rest is 10 digits. */
export function spokenToMobile(text) {
  let d = spokenToDigits(text);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

const EMAIL_DIGITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const EMAIL_PHRASES = [
  [/\b(at the rate of|at the rate|at sign|at symbol)\b/g, '@'],
  [/(एट द रेट|एट दी रेट|एट)/g, '@'],
  [/(અટ ધ રેટ|અટ ધી રેટ|અટ)/g, '@'],
  [/\b(dot|period|full stop)\b/g, '.'],
  [/(डॉट|डोट)/g, '.'],
  [/(ડોટ|ડૉટ)/g, '.'],
  [/\b(under ?score|underscore)\b/g, '_'],
  [/\b(dash|hyphen|minus)\b/g, '-'],
];

/** "john dot smith at the rate gmail dot com" -> "john.smith@gmail.com". A bare " at " is treated as "@" only if no "@" is present yet. */
export function spokenToEmail(text) {
  let s = ' ' + asciiDigits(String(text).toLowerCase()).trim() + ' ';
  for (const [re, rep] of EMAIL_PHRASES) s = s.replace(re, ' ' + rep + ' ');
  if (!s.includes('@')) s = s.replace(/\sat\s/, ' @ ');
  // Spelled-out digits only; ambiguous mis-hearings ("to", "for") are NOT converted inside an email.
  s = s.split(/\s+/).filter(Boolean).map(w => (Object.prototype.hasOwnProperty.call(EMAIL_DIGITS, w) ? String(EMAIL_DIGITS[w]) : w)).join('');
  return s.replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '');
}

/** Names: tidy spacing, join letters the recogniser spelled out ("M E E R A" -> "Meera") and capitalise Latin words. Other scripts are left as spoken. */
export function spokenToName(text) {
  const words = String(text).trim().replace(/[.!?]+$/g, '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length;) {
    let j = i;
    while (j < words.length && /^[A-Za-z]$/.test(words[j])) j++;
    if (j - i >= 3) { out.push(words.slice(i, j).join('').toLowerCase()); i = j; } // 3+ single letters in a row = spelled out
    else { out.push(words[i]); i++; }
  }
  return out.join(' ')
    .replace(/\b([a-z])([a-z']*)/g, (_, a, b) => a.toUpperCase() + b);
}

/** 'yes' | 'no' | null for a spoken (or typed) reply in English, Hindi or Gujarati. */
export function yesNo(text) {
  const toks = tokens(text);
  const yes = toks.some(t => YES_WORDS.includes(t));
  const no = toks.some(t => NO_WORDS.includes(t));
  if (yes && !no) return 'yes';
  if (no && !yes) return 'no';
  return null;
}

const squash = s => asciiDigits(String(s).toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Which option did the user mean? Accepts "2", "number two", "second", or part of a label ("volvo").
 * Returns the index, or -1 when nothing matches or more than one option matches (never guess).
 */
export function matchOption(text, labels) {
  const toks = tokens(text).filter(t => !FILLER_WORDS.includes(t) || /^\d+$/.test(t));
  if (toks.length === 1 && Object.prototype.hasOwnProperty.call(ORDINALS, toks[0])) {
    const n = ORDINALS[toks[0]];
    return n >= 1 && n <= labels.length ? n - 1 : -1;
  }
  const spoken = text.toLowerCase();
  const numOnly = toks.length > 0 && toks.every(t => /^\d+$/.test(t) || Object.prototype.hasOwnProperty.call(NUMBER_WORDS, t) || Object.prototype.hasOwnProperty.call(MULTIPLIERS, t));
  if (numOnly) {
    const n = Number(spokenToDigits(toks.join(' ')));
    if (Number.isInteger(n) && n >= 1 && n <= labels.length) return n - 1;
  }
  const q = squash(spoken);
  if (!q) return -1;
  const norm = labels.map(squash);
  const exact = norm.map((l, i) => (l === q ? i : -1)).filter(i => i >= 0);
  if (exact.length === 1) return exact[0];
  const qTokens = q.split(' ').filter(t => t.length > 1 && !FILLER_WORDS.includes(t));
  const hits = norm.map((l, i) => (l.includes(q) || (qTokens.length > 0 && qTokens.every(t => l.includes(t))) ? i : -1)).filter(i => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}
