import type { SearchParams } from './types.js';

export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Normalise "4:30 PM", "04:30pm", "16:30" to "HH:MM" (24h). */
export function to24h(input: string): string {
  const m = input.trim().match(/^(\d{1,2})[:.](\d{2})\s*([ap]m)?$/i);
  if (!m) throw new Error(`Cannot parse time "${input}". Use e.g. "4:30 PM" or "16:30".`);
  let h = Number(m[1]);
  const min = m[2]!;
  const mer = m[3]?.toLowerCase();
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  if (h > 23 || Number(min) > 59) throw new Error(`Invalid time "${input}".`);
  return `${String(h).padStart(2, '0')}:${min}`;
}

export function parseDate(input: SearchParams['date']): { d: number; m: number; y: number } {
  let m = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return { y: +m[1]!, m: +m[2]!, d: +m[3]! };
  m = input.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) return { d: +m[1]!, m: +m[2]!, y: +m[3]! };
  throw new Error(`Cannot parse date "${input}". Use YYYY-MM-DD or DD-MM-YYYY.`);
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function validateContact(mobile: string, email: string) {
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error('Mobile must be a 10-digit Indian mobile number.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Email looks invalid.');
}
