# SpectraIQ

**See it. Test it. Trust it.**

SpectraIQ is an evidence-first browser verification platform for websites and web applications. It opens the real deployed application in a real browser, exercises configured user journeys, inspects browser and network behaviour, and produces screenshots plus machine-readable reports.

> If it can't see it, it can't sign it off.

## Why SpectraIQ exists

A successful build or deployment does not prove that the application works for its users. SpectraIQ is designed to verify the running application itself—not merely source code, mocked pages, or server responses.

The project is intended to be reusable by independent developers, teams, and organisations. GaugeIQ will be the first integration, not a hard-coded dependency.

## Product principles

- **Evidence before status:** every important result should link to the screenshot, browser event, response, or assertion that supports it.
- **Test the deployed experience:** run against the actual target URL in a real browser.
- **Useful failures:** identify what failed, where it failed, and preserve enough evidence to diagnose it.
- **Reusable by design:** support different applications through configuration rather than application-specific code.
- **Safe by default:** secrets stay in the CI secret store; redact credentials and sensitive values from reports.
- **Accessible and affordable:** prioritise open standards, open-source tooling, and GitHub Actions compatibility.

## Planned capabilities

- Real Chromium browser sessions powered by Playwright.
- Configurable application targets and smoke-test journeys.
- Page-load, navigation, selector, interaction, and content assertions.
- Timed wait checks up to 15 minutes for post-deployment data-rollover verification.
- JavaScript console and uncaught page-error capture.
- Same-origin request failures and selected API response checks.
- Screenshots on success and failure, with optional traces and video.
- JSON results and a readable HTML/Markdown report.
- Reusable GitHub Actions workflow and command-line runner.
- Scheduled checks and post-deployment verification.
- Optional visual regression comparisons.
- Target-scoped motion verification for animated maps, charts, dashboards, and other live interface regions, using two irregularly sampled observation rounds and compact screenshot evidence. Video diagnostics are reserved for ambiguous motion results or explicit requests; ordinary status, data, and interaction failures do not trigger video.

See [MOTION-VERIFICATION.md](MOTION-VERIFICATION.md) for the proposed motion-testing design.

## MCP tool interface

SpectraIQ now includes an MCP server with both local stdio and authenticated remote Streamable HTTP transports. Compatible assistants can list registered application profiles, start a single on-demand run, poll its status, and retrieve its report. Callers can select exact checks by name; they cannot submit arbitrary URLs, paths, shell commands, or scripts.

The MCP service is deliberately **on-demand only**. It has no schedule, timer, or recurring check loop. The remote service is private: only requests carrying the owner's secret bearer token can use the verification tools. ChatGPT OAuth and public third-party account connections are not included. When a website presents a human-verification challenge, SpectraIQ pauses the existing browser session and provides a short-lived, token-protected interactive viewer link so the owner can complete the challenge directly. See [MCP-TOOL.md](MCP-TOOL.md) for deployment details.

## Initial architecture

1. **Runner:** a Node.js command-line application that launches Playwright and executes a test profile.
2. **Profiles:** version-controlled configuration describing URLs, checks, journeys, and evidence settings.
3. **Evidence:** timestamped screenshots, structured JSON, and a concise report.
4. **GitHub integration:** a reusable workflow that runs the verifier and publishes evidence as workflow artifacts.
5. **Future hosted layer:** an optional service for teams that want centralised projects, history, notifications, and collaboration. The core runner must remain useful without it.

## Quick status

This repository is being bootstrapped. The first milestone is a dependable local and GitHub Actions smoke-test runner. No production application should be described as verified until a real browser run has completed and its evidence has been inspected.

See [ROADMAP.md](ROADMAP.md) for delivery milestones and [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance.

## Licence

The project is intended to be released under the MIT License. The licence file will be added with the initial implementation.
