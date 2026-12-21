import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadManifest, platformsDir } from './manifest.js';
import type { PlatformAdapter, SessionOptions } from './session.js';

/**
 * Convention over configuration: platforms/<id>/adapter.ts must export
 * `createSession(opts?: SessionOptions): PlatformAdapter`. No registry to edit when onboarding a platform.
 * Constructing a session does not open a browser.
 */
export async function createSession(id: string, opts: SessionOptions = {}): Promise<PlatformAdapter> {
  loadManifest(id); // validates the id and the manifest before building any path from it
  const file = `${platformsDir}${id}/adapter.ts`;
  if (!existsSync(file)) throw new Error(`platforms/${id}/adapter.ts is missing.`);
  const mod = await import(pathToFileURL(file).href) as { createSession?: (o?: SessionOptions) => PlatformAdapter };
  if (typeof mod.createSession !== 'function') throw new Error(`platforms/${id}/adapter.ts must export createSession().`);
  return mod.createSession(opts);
}
