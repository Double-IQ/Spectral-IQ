# SpectraIQ MCP tool

SpectraIQ exposes an authenticated Model Context Protocol (MCP) server so compatible assistants and agent clients can run diagnostics on demand.

## Tools exposed

- `list_profiles`: list registered applications and available checks; does not run anything.
- `start_verification`: start one explicitly requested run, optionally limited to exact check names. Returns a run ID immediately.
- `get_run_status`: poll the state of that run.
- `get_run_report`: retrieve the completed result, individual check outcomes and diagnostic counts.\n- `list_run_evidence`: list generated screenshots, reports, motion captures and videos.\n- `get_run_screenshot`: return a selected PNG screenshot directly as an image.

There are no timers, schedules, background polling loops or automatic production checks in the MCP service. A run starts only after a caller invokes `start_verification`.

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

Required secret: `SPECTRAIQ_MCP_TOKEN` (at least 32 characters). Optional settings: `PORT`, `SPECTRAIQ_MCP_HOST`, `SPECTRAIQ_MCP_PORT`, `SPECTRAIQ_PROFILES_DIR`, `SPECTRAIQ_DATA_DIR`, and `SPECTRAIQ_MAX_RUNS`.

Mount profiles read-only. Only named JSON profiles in that directory can be executed; tool callers cannot submit arbitrary URLs, local paths, commands or scripts. The server keeps run status in memory for the life of the process and writes reports/evidence to the configured data directory. Persist that directory with a volume.

## ChatGPT connection

For ChatGPT clients that support remote MCP connectors, configure the hosted HTTPS endpoint and bearer-token authentication. Availability of custom MCP connectors depends on the ChatGPT workspace and plan. The server implementation is independent of ChatGPT and also works with compatible MCP clients.

The MCP endpoint is not yet deployed by this repository. Building the server and Docker image does not itself create a publicly reachable service or connect it to a ChatGPT account.
