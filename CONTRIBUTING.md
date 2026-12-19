# Contributing to SpectraIQ

## Requirements

- Node.js 20 or newer
- npm
- Playwright Chromium

## Run locally

1. Copy `spectraiq.config.example.json` to `spectraiq.config.json`.
2. Set `baseUrl` to a website you are authorised to test.
3. Install dependencies: `npm install`.
4. Install Chromium: `npx playwright install chromium`.
5. Run: `npm run verify`.

Or provide a URL directly:

```sh
node src/cli.mjs --config spectraiq.config.example.json --base-url https://example.com
```

Evidence is written to `spectraiq-report/` by default.

## Safety and privacy

- Only test websites you own or are authorised to assess.
- Never commit credentials, cookies, access tokens, or private customer data.
- Use CI secret storage for credentials when authenticated journeys are introduced.
- Keep reports free of secrets and redact sensitive query parameters.
- Do not add destructive actions to a profile without explicit safeguards.

## Pull requests

Keep the core runner application-agnostic. Put application-specific selectors and journeys in profiles. Include tests for new check types and update the README and roadmap when behaviour changes.
