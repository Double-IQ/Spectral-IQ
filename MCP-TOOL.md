# SpectraIQ MCP

SpectraIQ provides six tools for compatible MCP clients. They run checks only when explicitly requested.

## Available tools

| Tool | Purpose |
|---|---|
| `list_profiles` | List profiles and checks; read-only. |
| `start_verification` | Start one run for a named profile, optionally selecting exact checks. |
| `get_run_status` | Read the run state. |
| `get_run_report` | Read completed results and diagnostic counts. |
| `list_run_evidence` | List screenshots and other evidence. |
| `get_run_screenshot` | Return a PNG screenshot. |

There are no schedules or background verification loops. Only `start_verification` starts a run.

## Hosted service

The MCP service is already deployed on Railway:

- MCP endpoint: `https://spectraiq-mcp-production.up.railway.app/mcp`
- Health check: `https://spectraiq-mcp-production.up.railway.app/health`
- Transport: Streamable HTTP
- Authentication: HTTP bearer token

In your MCP client, add the endpoint above and configure the existing `SPECTRAIQ_MCP_TOKEN` as a secret. Do not paste the token into a chat, repository, profile, or shared document. Access to custom MCP connectors depends on the client and account/workspace capabilities.

## Run locally with stdio

Requirements: Node.js 20+, npm and Playwright Chromium.

```sh
npm install
npx playwright install chromium
node src/mcp-server.mjs
```

Configure your local MCP client to launch Node.js with the absolute path to `src/mcp-server.mjs`.

## Self-host with Docker

Create a strong token and start the service:

```sh
export SPECTRAIQ_MCP_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
```

The local endpoint is `http://localhost:3333/mcp`; health is `/health`. Put any public deployment behind HTTPS.

Important settings:

- `SPECTRAIQ_MCP_TOKEN`: required for HTTP mode; at least 32 characters.
- `SPECTRAIQ_PROFILES_DIR`: directory containing named JSON profiles.
- `SPECTRAIQ_DATA_DIR`: report and evidence directory; persist it on a volume.
- `PORT`: HTTP listen port (Railway supplies this).
- `SPECTRAIQ_MAX_RUNS`: maximum completed run records retained in memory.

Profiles are read from the configured profile directory. Callers cannot submit arbitrary URLs, file paths, shell commands or scripts.

## Run lifecycle and limits

Run status and run IDs are held in process memory. A service restart clears that in-memory history; saved reports and evidence remain in the data directory if it is persisted. Only one verification can run at a time.

A motion PASS means the selected region changed according to its configured thresholds. It does not prove fresh source data; use separate timestamp/API checks for freshness.
