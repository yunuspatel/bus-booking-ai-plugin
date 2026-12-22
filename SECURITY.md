# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's private reporting instead:
**Security tab -> "Report a vulnerability"** on this repository.

Include what you found, how to reproduce it, and which version (`npm view bus-booking-mcp version`, or the version in your plugin/extension).
This is a volunteer project: expect an acknowledgement within about a week, and a fix or mitigation as soon as practical.

## What is in scope

- The MCP server and CLI in this repository, and the packages built from it (npm `bus-booking-mcp`, the Claude Code plugin, the `.mcpb` extension).
- Anything that could make the tool enter payment details, click on a payment gateway, skip the user's "Proceed to payment" tap, leak passenger
  details (names, mobile, email) or open the booking panel on a page other than the booking site.
- The release pipeline (`.github/workflows/`), which publishes to npm with Trusted Publishing and no stored token.

Out of scope: problems in GSRTC, Tanna Travels or any other operator's website, in Chrome, or in the AI tool you use. Report those to their owners.

## Design points reviewers can rely on

- The software never types payment credentials, passwords or OTPs and never touches a payment gateway page.
- `*_proceed_to_payment` needs an explicit user confirmation; in voice mode the server only accepts a real tap on the browser's button.
- Passenger details are asked each time and are not stored by this project. `profile.json` (optional, git-ignored) stays on your machine.
- No long-lived npm token exists for this repository.

Please never paste real passenger data, tokens or payment details into an issue, pull request or report.
