# SpectraIQ

**See it. Test it. Trust it.**

SpectraIQ is a private, owner-operated browser verification dashboard. It opens the real deployed application in Chromium, executes configured checks, captures screenshots and browser diagnostics, and produces evidence-backed reports.

## Use the private dashboard

Deploy the service to Railway (or another Node 20+ host), set an owner secret of at least 32 characters in `SPECTRAIQ_OWNER_TOKEN`, and set `SPECTRAIQ_PUBLIC_URL` to the public HTTPS origin. Open the service URL, enter the owner key, select an application profile, and start a verification. The key is held in browser session storage and sent only to the same-origin private API.

The public `/health` endpoint reports service health only. All profile, run, report, and evidence APIs require the owner bearer token. Human-verification pauses provide a separate short-lived viewer link so the owner can complete the challenge in the same live browser session.

## Local development

Requirements: Node.js 20+ and Playwright Chromium.

```sh
npm install
npx playwright install chromium
SPECTRAIQ_OWNER_TOKEN="$(openssl rand -hex 32)" npm start
```

Open http://localhost:3333. Profiles are read from `profiles/`; evidence is stored in `.spectraiq/` by default. Set `SPECTRAIQ_PROFILES_DIR` and `SPECTRAIQ_DATA_DIR` to change those locations.

## Security and operation

- No MCP endpoint, OAuth flow, public account system, or third-party connector.
- No scheduled or recurring checks; a run starts only when the owner presses **Run checks**.
- The owner key is required for every operational API request.
- The intervention viewer uses a per-run random token and expires with the challenge.
- Keep the data directory on persistent storage if run evidence must survive restarts.
- Never expose the owner key or share it with other people.

## Project principles

- Evidence before status: screenshots, browser events and assertions support results.
- Test the deployed experience in a real browser.
- Preserve useful failures and diagnostics.
- Configure applications through profiles, not hard-coded app-specific logic.
