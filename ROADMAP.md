# SpectraIQ Roadmap

**Product promise:** real browser evidence for the application people actually use.

## Milestone 0 — Project foundation
- [x] Establish product identity and evidence-first principles.
- [x] Define the first portable verification profile.
- [x] Add an initial Playwright runner and GitHub Actions entry point.
- [ ] Validate the runner against a controlled demo application.
- [ ] Add automated unit tests and CI checks.

## Milestone 1 — Reliable verification engine
- [ ] Validate profile structure and provide actionable configuration errors.
- [ ] Add reusable browser journeys: navigation, click, fill, select, assertions, and waits.
- [ ] Capture screenshots at named checkpoints and on failures.
- [ ] Add target-scoped motion verification: two 30-second rounds of five irregularly timed retained screenshots when the first round suggests a freeze; lightweight intermediate comparisons; region isolation/masking; and PASS/FAIL/INCONCLUSIVE outcomes. Escalate to bounded video only when the two rounds leave motion behaviour ambiguous (or when explicitly requested). Non-motion failures never trigger video. See [MOTION-VERIFICATION.md](MOTION-VERIFICATION.md).
- [ ] Capture console errors, uncaught exceptions, failed requests, and HTTP failures with configurable policies.
- [ ] Add retries for transient navigation and deployment delays.
- [ ] Produce a self-contained HTML report with screenshots visible inline.
- [ ] Add trace capture on failure and make evidence easy to inspect.

## Milestone 2 — Reusable GitHub integration
- [ ] Publish a reusable workflow that other repositories can call.
- [ ] Support post-deployment, manual, pull-request preview, and scheduled runs.
- [ ] Allow secrets to be passed safely without exposing them in reports.
- [ ] Publish a concise job summary and retain downloadable evidence artifacts.
- [ ] Document setup for public and private repositories.

## Milestone 3 — First real application integration
- [ ] Add GaugeIQ as the first real-world profile.
- [ ] Verify the production dashboard, satellite map, rainfall radar, APIs, and critical interactions.
- [ ] Inspect actual screenshots and browser diagnostics before marking a release verified.
- [ ] Tune the profile based on real application behaviour without adding GaugeIQ-specific assumptions to the core engine.

## Milestone 4 — Visual regression and history
- [ ] Baseline screenshots by viewport and browser.
- [ ] Pixel-difference reports with configurable thresholds and masking.
- [ ] Compare runs over time and identify regressions.
- [ ] Add mobile viewport coverage and additional browser engines.

## Milestone 5 — Public product experience
- [ ] Create a guided setup experience and profile generator.
- [ ] Add project/run history, notifications, team access, and retention controls as optional services.
- [ ] Keep the core runner open source and independently usable.
- [ ] Publish contribution, security, privacy, and self-hosting documentation.

## Release discipline

A run is only a verification result for the exact URL, commit/deployment, browser, profile, and time recorded in its evidence. A green result must never be presented as proof of checks that were not actually executed.


## Human-in-the-loop browser intervention

- [x] Add challenge detection for common Cloudflare and generic human-verification interstitials.
- [x] Preserve the active Playwright page/context while a run is paused.
- [x] Expose challenge screenshots and constrained user-directed browser actions over MCP.
- [x] Add a direct, short-lived interactive browser viewer for users to click, drag, type, and complete the challenge themselves.
- [x] Expose an explicit resume operation so the original run continues.
- [x] Add automatic intervention expiry and automated challenge-detection coverage.
- [ ] Add explicit user cancellation for a paused run.
- [x] Deploy the hosted MCP service and direct intervention viewer to Railway production.
- [ ] Validate the full ChatGPT connector round trip against a controlled challenge fixture.
- [ ] Add OAuth 2.1 authorization for ChatGPT custom MCP connectors; the current endpoint uses a fixed bearer token.
- [ ] Confirm an eligible ChatGPT workspace is available for custom MCP connectors.

## MCP tool delivery

- [x] Add local stdio MCP server for compatible desktop/agent clients.
- [x] Add authenticated remote Streamable HTTP MCP endpoint.
- [x] Expose profile discovery, on-demand run start, status polling, and report retrieval.
- [x] Restrict execution to named JSON profiles and exact configured check names.
- [x] Add Docker packaging and deployment guidance.
- [x] Remove the generic deployed-site scheduled trigger; verification is manual/on-demand.
- [ ] Add and validate maintained application profiles for each IQ product.
- [x] Deploy the remote MCP service behind HTTPS with a strong secret and persistent evidence storage.
- [ ] Connect the deployed endpoint to a compatible ChatGPT workspace/client and verify the full tool round trip.
