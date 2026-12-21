# SpectraIQ

**See it. Test it. Trust it.**

SpectraIQ is an evidence-first browser verification tool. It opens a real website in Chromium, runs configured checks, and saves reports and screenshots.

> If it can't see it, it can't sign it off.

## What it does

- Checks live pages and configured HTTP/API responses.
- Verifies visible elements, text, raster responses and selected behaviour.
- Captures browser errors and evidence.
- Tests motion inside a specific screen region, with **PASS**, **FAIL** or **INCONCLUSIVE** results.
- Runs locally, in GitHub Actions, or through its authenticated MCP tools.

Motion is not freshness: a moving map does not prove that its source data is current. Check timestamps and APIs separately.

## Get started

See **[QUICKSTART.md](QUICKSTART.md)** for the short setup and test instructions.

- [MCP tool setup and hosted endpoint](MCP-TOOL.md)
- [Motion verification details](MOTION-VERIFICATION.md)
- [Current roadmap](ROADMAP.md)
- [Contribution guide](CONTRIBUTING.md)

## On-demand by design

SpectraIQ does not continuously monitor websites. A local CLI run, manual GitHub workflow, or explicit MCP `start_verification` call starts a run. Listing profiles and reading reports do not start checks.

The hosted MCP service is available at:

`https://spectraiq-mcp-production.up.railway.app/mcp`

It requires bearer-token authentication. Never publish or commit that token.

## Product rule

A result applies only to the target, configured checks, browser session and time recorded in its evidence. A green result must never imply that unexecuted checks passed.

## Licence

MIT. See [LICENSE](LICENSE).
