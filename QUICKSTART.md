# SpectraIQ quick start

**See it. Test it. Trust it.**

SpectraIQ checks a real website in Chromium and saves a report with evidence. Checks run only when you start them.

## Run your first check

Requirements: Node.js 20+, npm, and a website you own or are authorised to test.

```sh
git clone https://github.com/Double-IQ/Spectral-IQ.git
cd Spectral-IQ
npm install
npx playwright install chromium
cp spectraiq.config.example.json spectraiq.config.json
```

Edit `spectraiq.config.json`: set `baseUrl` to your target website and adjust the checks/selectors for that site. Then run:

```sh
npm run verify
```

The default output folder is `spectraiq-report/`. Open its report and inspect the screenshots; do not treat a green summary as proof of checks that were not run.

To use a different profile or output folder:

```sh
node src/cli.mjs --config path/to/profile.json --base-url https://example.com --output my-evidence
```

## Run the tests

```sh
npm run check
npm run docs:check
npx playwright install chromium
npm test
```

The test suite includes browser-runner integration checks. Some negative fixtures are expected to fail their simulated checks; the test passes when SpectraIQ detects them correctly.

## Run a check from an MCP client

SpectraIQ also provides six MCP tools: list profiles, start a run, check its status, retrieve its report, list evidence, and return a screenshot. Listing profiles does not start a check. Only `start_verification` runs one, and it runs once.

- Hosted endpoint: `https://spectraiq-mcp-production.up.railway.app/mcp`
- Health: `https://spectraiq-mcp-production.up.railway.app/health`
- Transport: Streamable HTTP with bearer-token authentication.

Use the token configured for the hosted service in your MCP client's secure secret settings. Never put it in a repository, profile, screenshot, or shared document. The server only runs named profiles and configured checks; it does not accept arbitrary commands or URLs.

For local stdio setup, Docker, environment variables, and security details, see [MCP-TOOL.md](MCP-TOOL.md).

## Important limits

- Runs are manual/on-demand; there is no continuous monitoring or recurring check loop.
- A run verifies only its configured checks against the target and time recorded in its report.
- Motion proves that the selected region changed; it does not prove that source data is fresh. Check timestamps/API data separately.
- Run status is held in server memory; reports and evidence are written to the configured data directory. A server restart clears in-memory run IDs.

