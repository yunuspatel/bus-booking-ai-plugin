import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SearchParams } from './types.js';

/**
 * Where error screenshots go. They can show passenger details, so the default is a private temp folder,
 * not the current directory (an installed package may run with an unwritable or shared cwd). Override with BUS_ARTIFACTS_DIR.
 */
export function artifactsDir(): string {
  const dir = process.env.BUS_ARTIFACTS_DIR || join(tmpdir(), 'bus-booking-artifacts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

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

/** Package version: ../package.json in development (src/), ../../package.json in the build (dist/src/). */
export function pkgVersion(): string {
  for (const rel of ['../package.json', '../../package.json']) {
    const f = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(f)) return (JSON.parse(readFileSync(f, 'utf8')) as { version: string }).version;
  }
  return '0.0.0';
}
