# SpectraIQ MCP tool

SpectraIQ exposes an authenticated Model Context Protocol (MCP) server so compatible assistants and agent clients can run diagnostics on demand.

## Tools exposed

- `list_profiles`: list registered applications and available checks; does not run anything.
- `start_verification`: start one explicitly requested run, optionally limited to exact check names. Returns a run ID immediately.
- `get_run_status`: poll the state of that run.
- `get_run_report`: retrieve the completed result, individual check outcomes and diagnostic counts.
- `list_run_evidence`: list generated screenshots, reports, motion captures and videos.
- `get_run_screenshot`: return a selected PNG screenshot directly as an image.
- `get_intervention_screenshot`: show the active page when a security challenge pauses a run.
- `interact_with_intervention`: perform limited click, coordinate-click, fill, type, or key actions on that page.
- `resume_after_intervention`: resume the original run after the user completes the challenge.
- `get_run_status`: includes a short-lived `viewerUrl` while the run is paused; open it to interact directly with the live browser from a phone or desktop.

There are no timers, schedules, background polling loops or automatic production checks in the MCP service.

## Human intervention

When the runner detects a likely Cloudflare or generic human-verification interstitial, it pauses the same browser session instead of recording an ordinary test failure. The run status becomes `intervention_required`. `get_run_status` returns a short-lived `viewerUrl`; the user opens that link and interacts directly with the live browser page. The viewer supports tap/click, drag, key presses, and text entry, then lets the user resume the original verification. The browser context remains alive throughout the pause. The link expires with the intervention (10 minutes by default) and uses a per-run random token; the token is carried in the URL fragment and sent only in the viewer's Authorization header.

The interaction API deliberately excludes arbitrary JavaScript execution and arbitrary navigation. Challenge detection is heuristic and may need profile-specific tuning. CAPTCHA providers may prohibit automated solving; the user must complete any challenge themselves, and the assistant should not attempt to bypass it. A run starts only after a caller invokes `start_verification`.

## Local stdio mode

Requirements: Node.js 20+, installed dependencies, and Chromium installed through Playwright.

```sh
npm install
npx playwright install chromium
node src/mcp-server.mjs
```

Configure an MCP-compatible local client to launch `node` with the absolute path to `src/mcp-server.mjs` as its argument. Set `SPECTRAIQ_PROFILES_DIR` and `SPECTRAIQ_DATA_DIR` if profiles and evidence should live elsewhere.

## Remote Streamable HTTP mode

The HTTP transport is intended for a private hosted MCP endpoint.

```sh
export SPECTRAIQ_MCP_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
```

The endpoint is `http://localhost:3333/mcp`; the unauthenticated health endpoint is `/health`. Send the token as an HTTP bearer token. Put the service behind HTTPS at the hosting layer before exposing it outside a trusted private network.

Required secret: `SPECTRAIQ_MCP_TOKEN` (at least 32 characters). Set `SPECTRAIQ_PUBLIC_URL` to the public HTTPS origin (for example `https://spectraiq-mcp-production.up.railway.app`) so `get_run_status` can construct viewer links. Optional settings: `PORT`, `SPECTRAIQ_MCP_HOST`, `SPECTRAIQ_MCP_PORT`, `SPECTRAIQ_PROFILES_DIR`, `SPECTRAIQ_DATA_DIR`, and `SPECTRAIQ_MAX_RUNS`.

Mount profiles read-only. Only named JSON profiles in that directory can be executed; tool callers cannot submit arbitrary URLs, local paths, commands or scripts. The server keeps run status in memory for the life of the process and writes reports/evidence to the configured data directory. Persist that directory with a volume.

## ChatGPT connection

The hosted MCP endpoint is `https://spectraiq-mcp-production.up.railway.app/mcp`. HTTP mode supports OAuth 2.1 authorization-code flow with PKCE (S256), ChatGPT Client ID Metadata Documents (CIMD), protected-resource metadata, authorization-server metadata, issuer identification, audience-bound access tokens, and rotating refresh tokens. The existing `SPECTRAIQ_MCP_TOKEN` remains the owner credential: during the ChatGPT authorization flow, the owner enters that existing token and explicitly approves the connection. No GitHub sign-in, third-party identity provider, or additional OAuth secret is required. The token is never given to ChatGPT; SpectraIQ exchanges it for scoped, short-lived OAuth credentials. The previous static bearer-token path remains available for existing private clients.

Set `SPECTRAIQ_PUBLIC_URL` to the public HTTPS origin (not the `/mcp` path). OAuth discovery is published at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`. ChatGPT connects to `https://spectraiq-mcp-production.up.railway.app/mcp` using the custom MCP connector flow. The user must complete the one-time owner approval in the browser. The direct intervention viewer remains separate: ChatGPT can inspect the pending challenge screenshot, interact through the constrained MCP tools, or the owner can open the short-lived viewer URL.
