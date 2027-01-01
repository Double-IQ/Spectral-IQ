# SpectraIQ Roadmap

**Product promise:** private, real-browser evidence for the application people actually use.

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
- [x] Add target-scoped motion verification and bounded evidence capture.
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
- [x] Add GaugeIQ as the first real-world profile.
- [ ] Verify the production dashboard, satellite map, rainfall radar, APIs, and critical interactions.
- [ ] Inspect actual screenshots and browser diagnostics before marking a release verified.
- [ ] Tune the profile based on real application behaviour without adding GaugeIQ-specific assumptions to the core engine.

## Milestone 4 — Visual regression and history
- [ ] Baseline screenshots by viewport and browser.
- [ ] Pixel-difference reports with configurable thresholds and masking.
- [ ] Compare runs over time and identify regressions.
- [ ] Add mobile viewport coverage and additional browser engines.

## Milestone 5 — Private product experience
- [x] Build an owner-only web dashboard for profile selection and on-demand verification.
- [x] Protect operational APIs with a private owner key.
- [x] Provide a short-lived direct browser-intervention viewer.
- [ ] Add explicit user cancellation for a paused run.
- [ ] Add durable run history and retention controls.
- [ ] Add guided profile setup and a profile generator.
- [ ] Keep the core runner independently usable.

## Release discipline

A run is only a verification result for the exact URL, commit/deployment, browser, profile, and time recorded in its evidence. A green result must never be presented as proof of checks that were not actually executed.

## Human-in-the-loop browser intervention

- [x] Detect common Cloudflare and generic human-verification interstitials.
- [x] Preserve the active Playwright page/context while a run is paused.
- [x] Provide a direct, short-lived interactive browser viewer for the owner to click, drag, type, and complete the challenge themselves.
- [x] Resume the original run after the owner completes the challenge.
- [x] Add automatic intervention expiry and automated challenge-detection coverage.
- [ ] Add explicit user cancellation for a paused run.
- [ ] Verify the complete challenge flow against a controlled fixture after the dashboard deployment.
