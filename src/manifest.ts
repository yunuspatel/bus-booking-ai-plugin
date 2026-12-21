// Platform manifest: the data half of a platform (platforms/<id>/platform.json).
// Everything generated without AI (skills, Copilot/Codex instructions, CLI aliases, MCP config) comes from this file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Booking stages in the order they must be automated. Each maps to one adapter method. */
export const STAGES = ['search', 'seats', 'points', 'passenger', 'payment'] as const;
export type StageName = (typeof STAGES)[number];

/** MCP tool name suffix per stage: the tool is `<toolPrefix>_<suffix>`. */
export const TOOL_SUFFIX: Record<StageName, string> = {
  search: 'search_buses',
  seats: 'select_bus_and_seats',
  points: 'set_points_and_continue',
  passenger: 'fill_passenger_details',
  payment: 'proceed_to_payment',
};

/** Short, URL- and shell-safe. Used in folder names, tool prefixes and npm script names. */
export const ID_PATTERN = /^[a-z][a-z0-9]{1,23}$/;

const nonEmpty = z.string().trim().min(1);

export const manifestSchema = z.object({
  id: z.string().regex(ID_PATTERN, 'id must be 2-24 chars: lowercase letters/digits, starting with a letter'),
  name: nonEmpty.describe('Human name, e.g. "Tanna Travels"'),
  /** draft = some stages are not automated yet. stable = all five are. */
  status: z.enum(['stable', 'draft']),
  baseUrl: z.url(),
  /** One line for skill/prompt descriptions. A default is derived when omitted. */
  description: nonEmpty.optional(),
  mcp: z.object({
    serverName: nonEmpty.optional(),
    toolPrefix: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
  }).default({}),
  places: z.object({
    /** city = the site's place boxes take cities. station = they autocomplete individual stations/stops. */
    granularity: z.enum(['city', 'station']),
  }),
  /** Example values used in docs, CLI prompts and the smoke test. */
  examples: z.object({ from: nonEmpty, to: nonEmpty, time: nonEmpty, seat: nonEmpty }),
  passengerForm: z.object({
    hasAgeField: z.boolean(),
    genders: z.array(nonEmpty).min(1).default(['Male', 'Female', 'Other']),
  }),
  /** Optional site features the playbook, CLI and MCP tools should expose. */
  features: z.object({
    /** The search form has a "Single Lady" option (one woman travelling alone). */
    singleLady: z.boolean().default(false),
  }).default({ singleLady: false }),
  /** Steps only the human can do on this site (login, OTP, CAPTCHA...). Never automated. */
  humanCheckpoints: z.array(nonEmpty).default([]),
  /** Platform quirks the agent must know. Shown in the generated playbook. */
  notes: z.array(nonEmpty).default([]),
  /** Selector cheat-sheet for agents using a generic browser tool (one line each, markdown allowed). */
  siteMap: z.array(nonEmpty).default([]),
  /** Known limits, shown in the README table. */
  limits: z.array(nonEmpty).default([]),
  implemented: z.object({
    search: z.boolean(), seats: z.boolean(), points: z.boolean(), passenger: z.boolean(), payment: z.boolean(),
  }),
  /** Route used by `npm run smoke`. Pick a route that always has buses. */
  smoke: z.object({ from: nonEmpty, to: nonEmpty, daysAhead: z.number().int().min(1).max(60).default(4) }),
}).superRefine((m, ctx) => {
  // Stages build on each other: you can't have passenger details without seats and points.
  let gap: StageName | undefined;
  for (const s of STAGES) {
    if (!m.implemented[s]) gap ??= s;
    else if (gap) ctx.addIssue({ code: 'custom', path: ['implemented', s], message: `"${s}" is marked implemented but earlier stage "${gap}" is not` });
  }
  if (m.status === 'stable' && gap) ctx.addIssue({ code: 'custom', path: ['status'], message: `status "stable" needs every stage implemented ("${gap}" is not)` });
  if (m.status === 'draft' && !gap) ctx.addIssue({ code: 'custom', path: ['status'], message: 'all stages are implemented: set status to "stable"' });
});

export type Manifest = z.infer<typeof manifestSchema>;

export interface Derived {
  host: string;
  serverName: string;
  toolPrefix: string;
  skillName: string;
  promptName: string;
  description: string;
  /** Stages that are automated, in order. */
  stages: StageName[];
  /** Stages that are not. */
  missing: StageName[];
  /** An agent-usable platform has at least search. A bare scaffold is not published to any tool. */
  usable: boolean;
}

export function derive(m: Manifest): Derived {
  const stages = STAGES.filter(s => m.implemented[s]);
  const host = new URL(m.baseUrl).host;
  return {
    host,
    serverName: m.mcp.serverName ?? `${m.id}-bus-booking`,
    toolPrefix: m.mcp.toolPrefix ?? m.id,
    skillName: `bus-booking-${m.id}`,
    promptName: `book-bus-${m.id}`,
    description: m.description
      ?? `Book a bus ticket on ${m.name} (${host}) and stop at the payment page so the user pays manually. Use when the user wants to book a ${m.name} bus.`,
    stages,
    missing: STAGES.filter(s => !m.implemented[s]),
    usable: m.implemented.search,
  };
}

export const repoRoot = fileURLToPath(new URL('../', import.meta.url));
export const platformsDir = `${repoRoot}platforms/`;

/** Platform ids on disk (folders with a platform.json; "_template" and other "_" folders are ignored). */
export function listPlatformIds(): string[] {
  return readdirSync(platformsDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith('_') && existsSync(`${platformsDir}${d.name}/platform.json`))
    .map(d => d.name)
    .sort();
}

export function loadManifest(id: string): Manifest {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid platform id "${id}".`);
  const file = `${platformsDir}${id}/platform.json`;
  if (!existsSync(file)) throw new Error(`Unknown platform "${id}". Known: ${listPlatformIds().join(', ') || 'none'}.`);
  const parsed = manifestSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    const issues = parsed.error.issues.map(i => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`platforms/${id}/platform.json is invalid:\n${issues}`);
  }
  if (parsed.data.id !== id) throw new Error(`platforms/${id}/platform.json has id "${parsed.data.id}"; it must match the folder name.`);
  return parsed.data;
}

export const loadAllManifests = (): Manifest[] => listPlatformIds().map(loadManifest);
