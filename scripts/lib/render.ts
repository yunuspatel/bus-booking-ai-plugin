// Pure functions: manifests + playbook/core.md -> text. No I/O besides reading core.md, no AI.
import { readFileSync } from 'node:fs';
import { derive, TOOL_SUFFIX, type Manifest } from '../../src/manifest.js';

/** `voice: false` drops everything about the browser assistant tools (a Custom GPT has no MCP tools, and its instructions are size-limited). */
const core = (voice = true) => {
  const text = readFileSync('playbook/core.md', 'utf8').trim();
  return voice ? text : text.replace(/## Talking to the user[\s\S]*?(?=## Flow)/, '').replace(/ \(in voice mode:[^)]*\)/, '');
};

const INTRO = (target: string) =>
  `You help the user book a bus ticket on ${target}. You automate the browsing and form-filling.\n` +
  '**The user always enters payment details and pays themselves.** You never type card, UPI, net-banking or OTP details.';

/** The platform-specific half of a playbook: facts, human steps, and how to drive the site. */
export type Target = 'repo' | 'plugin';

export function platformSection(m: Manifest, target: Target = 'repo', voice = true): string {
  const d = derive(m);
  const P = d.toolPrefix;
  const L: string[] = [`## Platform: ${m.name} (\`${m.id}\`)`, '', `Site: ${m.baseUrl}`];

  if (m.status === 'draft') {
    L.push('', `> **DRAFT platform.** Automated: ${d.stages.join(', ')}. Not automated yet: ${d.missing.join(', ')}. ` +
      'After the last automated step, stop, tell the user what remains, and leave the browser window to them. ' +
      "Don't guess selectors for the missing steps: ask whether to continue by hand or to finish onboarding with the `onboard-platform` skill.");
  }

  L.push('', '### Facts');
  L.push(m.places.granularity === 'station'
    ? `- Place boxes autocomplete **stations/stops**, not cities (e.g. \`${m.examples.from}\`). If the user's text matches several stations, list them and ask which one. Never choose for them.`
    : `- Place boxes take **cities** (e.g. \`${m.examples.from}\` to \`${m.examples.to}\`).`);
  if (m.features.singleLady) L.push(`- The site has a **Single Lady** option (one woman travelling alone; it forces 1 seat and 1 passenger). Ask the user whether this is a single-lady booking; if yes, search with \`singleLady: true\` (CLI: \`--single-lady\`) and the passenger must be Female.`);
  L.push(`- Example seat label: \`${m.examples.seat}\`. Example departure time: ${m.examples.time}.`);
  // Only state what has been verified: the passenger form is explored when that stage is implemented.
  if (m.implemented.passenger) L.push(m.passengerForm.hasAgeField
    ? '- The passenger form has an age field: enter the age the user gives.'
    : "- The passenger form has **no age field**. Collect age anyway and tell the user it can't be entered.");
  L.push(m.humanCheckpoints.length
    ? `- **Human steps** (the user does these in the browser window; never automate them):\n${m.humanCheckpoints.map(h => `  - ${h}`).join('\n')}`
    : '- **Human steps:** none known. If the site shows a login, OTP or CAPTCHA, stop and ask the user to complete it in the browser window.');
  for (const n of m.notes) L.push(`- ${n}`);

  L.push('', '### How to drive the browser (use the first option available)');
  const chain = d.stages.map(s => `\`${P}_${TOOL_SUFFIX[s]}\``).join(' -> ');
  L.push(`1. **MCP tools \`${P}_*\`** (best; ${target === 'plugin' ? 'provided by this plugin' : `server \`${d.serverName}\` from this repo`}): ${chain}.` +
    (m.implemented.payment ? ` \`${P}_${TOOL_SUFFIX.payment}\` needs \`userConfirmed: true\`, only after the step-7 yes.` : '') +
    (voice ? ` Ask the user with \`${P}_ask_user\` / \`${P}_ask_form\` (shown and read aloud in the browser; see "Talking to the user"), and call \`${P}_await_answer\` if a result says "waiting".` : '') +
    (voice && m.implemented.payment ? ` In voice mode \`${P}_${TOOL_SUFFIX.payment}\` only works after the user taps "Proceed to payment" in the browser (\`${P}_ask_user\` kind \`confirm_payment\`).` : ''));
  L.push(m.siteMap.length
    ? `2. **Generic browser tools** (e.g. Playwright MCP), using this site map:\n${m.siteMap.map(s => `   - ${s}`).join('\n')}`
    : `2. **Generic browser tools:** no site map is documented yet (see \`platforms/${m.id}/NOTES.md\`).`);
  const cliArgs = m.implemented.seats ? ` --time "${m.examples.time}" --seat ${m.examples.seat}` : '';
  const cliCmd = target === 'plugin' ? `npx -y -p bus-booking-mcp bus-booking --platform ${m.id}` : `npm run book:${m.id} --`;
  L.push(`3. **CLI** (no MCP, no AI): \`${cliCmd} --from "${m.examples.from}" --to "${m.examples.to}" --date <YYYY-MM-DD>${cliArgs}\`. It prompts for the rest.`);
  return L.join('\n');
}

/** Skill / prompt / GPT text for ONE platform. */
export function platformDoc(m: Manifest, target: Target = 'repo', voice = true): string {
  const d = derive(m);
  // Put the draft warning FIRST: the flow below describes all eight steps, but only some are automated here.
  const draft = m.status === 'draft'
    ? `> **DRAFT platform: automation stops after "${d.stages[d.stages.length - 1]}".** Only run the flow up to that step; then tell the user what is not automated yet (${d.missing.join(', ')}) and leave the browser window to them. Details in the platform section at the end.\n\n`
    : '';
  return `# Bus booking on ${m.name} (${d.host}) (human pays)\n\n${INTRO(m.baseUrl)}\n\n${draft}${core(voice)}\n\n${platformSection(m, target, voice)}\n`;
}

/** Router text for tools that load ONE instructions file (Copilot, Codex/AGENTS.md, Custom GPT, the router skill). */
export function routerDoc(ms: Manifest[], target: Target = 'repo'): string {
  const rows = ms.map(m => {
    const d = derive(m);
    return `| \`${m.id}\` | ${m.name} | ${d.host} | ${m.status} | ${d.stages.join(', ')} |`;
  });
  const head = [
    '# Bus booking assistant (human pays)', '',
    INTRO('one of the supported platforms'), '',
    '## Supported platforms', '',
    '| Id | Platform | Site | Status | Automated steps |', '|---|---|---|---|---|', ...rows, '',
    '## Pick the platform',
    '- Use the platform the user names, or whose site, operator or region they mention. If it is unclear, ask which one. Never pick one yourself, not even the cheaper or the faster.',
    '- A `draft` platform stops early: tell the user before starting.',
    target === 'plugin'
      ? '- If the user wants a platform that is not listed, say so. New platforms are added by the project maintainers.'
      : '- If the user wants a platform that is not listed, say so. Adding one is a maintainer task (the `onboard-platform` skill).',
    '- After picking, follow the flow and rules below plus **that platform\'s section only**.',
  ].join('\n');
  return `${head}\n\n${core()}\n\n${ms.map(m => platformSection(m, target)).join('\n\n')}\n`;
}

export const MAINTAINER_NOTE = [
  '## Maintaining this repo (not part of booking)',
  '- Platforms live in `platforms/<id>/` (`platform.json`, `adapter.ts`, `NOTES.md`). To add one, follow `.claude/skills/onboard-platform/SKILL.md`; it works for any agent that can read files and run shell commands.',
  '- Files marked GENERATED are written by `npm run sync-platforms`. Edit the manifest or `playbook/core.md`, then re-run it. Run `npm run verify` before finishing.',
].join('\n');
