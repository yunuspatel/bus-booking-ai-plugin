// Single source of truth: playbook/bus-booking.md -> per-tool adapter files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const body = readFileSync('playbook/bus-booking.md', 'utf8');
const banner = '<!-- GENERATED from playbook/bus-booking.md by `npm run sync-playbook`. Edit the playbook, not this file. -->\n';
const description = 'Book a bus ticket on tannabus.in end to end (search, seats, pickup/drop, passenger details) and stop at the payment page so the user pays manually. Use when the user wants to book a Tanna Travels bus.';

const out: Record<string, string> = {
  // Claude (Code / Desktop skill)
  '.claude/skills/bus-booking/SKILL.md': `---\nname: bus-booking\ndescription: ${description}\n---\n${banner}\n${body}`,
  // GitHub Copilot (repo-wide instructions + a reusable prompt file for VS Code)
  '.github/copilot-instructions.md': `${banner}\n${body}`,
  '.github/prompts/book-bus.prompt.md': `---\nmode: agent\ndescription: ${description}\n---\n${banner}\nBook a bus for me. Ask for anything missing.\n\n${body}`,
  // Codex, Cursor, Gemini CLI, and other tools that read AGENTS.md
  'AGENTS.md': `${banner}\n# Agent instructions\n\nThis repo is a bus-booking assistant. When asked to book a bus, follow the playbook below.\n\n${body}`,
  // ChatGPT Custom GPT / any chat UI: paste this file as the instructions
  'dist-instructions/custom-gpt-instructions.md': `${body}`,
};

for (const [path, text] of Object.entries(out)) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log('wrote', path);
}
