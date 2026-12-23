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

The hosted MCP endpoint is `https://spectraiq-mcp-production.up.railway.app/mcp`. Its current server authentication is a fixed bearer token. OpenAI currently limits custom MCP server connections to ChatGPT Business and Enterprise/Edu workspaces on ChatGPT web; mobile connections are not supported. Protected ChatGPT MCP connections use OAuth 2.1, so the fixed bearer token currently configured on SpectraIQ is not enough. The SpectraIQ endpoint and direct intervention viewer are deployed and healthy, but a ChatGPT connector has not yet been connected. To complete that step, the service needs an OAuth 2.1 authorization provider and the ChatGPT account needs an eligible workspace. The viewer link itself is opened separately in a browser tab, allowing the user to complete the challenge and return to ChatGPT.
