# SpectraIQ roadmap

**Promise:** evidence from the application people actually use.

## Delivered

- [x] Playwright Chromium runner, CLI and JSON profiles.
- [x] Browser, page, HTTP/API, selector, text and raster checks.
- [x] Screenshots, structured reports and browser diagnostics.
- [x] Target-scoped motion verification with PASS / FAIL / INCONCLUSIVE outcomes.
- [x] Two-round motion sampling and bounded video diagnostics.
- [x] GitHub Actions CI and manual deployed-site verification.
- [x] MCP server with local stdio and authenticated remote HTTP transports.
- [x] Six MCP tools for profile discovery, on-demand runs, reports and evidence.
- [x] Railway deployment with persistent evidence storage.
- [x] GaugeIQ production profile and manual-only integration workflow.

## Current focus — product polish

- [ ] Audit every check type for correct PASS / FAIL / INCONCLUSIVE behaviour.
- [ ] Validate failure messages and evidence quality against controlled fixtures.
- [ ] Test the deployed GaugeIQ profile and inspect the actual screenshots/reports.
- [ ] Review timing, retries, visibility handling and motion false-positive risks.
- [ ] Review MCP request/response behaviour, authentication and restart handling.
- [ ] Make profile errors and first-run setup easier to understand.
- [ ] Keep documentation short, accurate and tested against the actual commands.

## Later

- [ ] Reusable workflow for other repositories.
- [ ] Guided profile setup and profile validation.
- [ ] More viewport/browser coverage and optional visual regression baselines.
- [ ] Optional run history, notifications and team features.

## Operating rules

- Checks run only when explicitly requested; no continuous monitoring or recurring runs.
- A run verifies only the checks listed in its evidence for the recorded target and time.
- Motion is not proof of data freshness; verify source timestamps independently.
- Do not call a production target verified until the run completes and its evidence is inspected.
