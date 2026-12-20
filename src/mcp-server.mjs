#!/usr/bin/env node
import { createServer } from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { runVerification } from './runner.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PROFILE_DIR = resolve(process.env.SPECTRAIQ_PROFILES_DIR || join(ROOT, 'profiles'));
const DATA_DIR = resolve(process.env.SPECTRAIQ_DATA_DIR || join(ROOT, '.spectraiq'));
const MAX_RUNS = Math.max(1, Number(process.env.SPECTRAIQ_MAX_RUNS || 25));
const runs = new Map();

function safeId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value)) {
    throw new Error('Invalid profile or run ID.');
  }
  return value;
}

function inside(parent, child) {
  return child === parent || child.startsWith(parent + sep);
}

async function loadProfile(id) {
  safeId(id);
  const path = resolve(PROFILE_DIR, `${id}.json`);
  if (!inside(PROFILE_DIR, path)) throw new Error('Profile path is outside the profile directory.');
  const config = JSON.parse(await readFile(path, 'utf8'));
  if (!config.baseUrl || !['http:', 'https:'].includes(new URL(config.baseUrl).protocol)) {
    throw new Error(`Profile "${id}" must define an HTTP(S) baseUrl.`);
  }
  if (!Array.isArray(config.checks) || config.checks.length === 0) {
    throw new Error(`Profile "${id}" does not define any checks.`);
  }
  return { id, path, config };
}

async function listProfiles() {
  await mkdir(PROFILE_DIR, { recursive: true });
  const names = (await readdir(PROFILE_DIR)).filter(name => name.endsWith('.json')).sort();
  const profiles = [];
  for (const name of names) {
    const id = basename(name, '.json');
    try {
      const { config } = await loadProfile(id);
      profiles.push({
        id,
        name: config.name || id,
        target: new URL(config.baseUrl).origin,
        checks: config.checks.map(check => ({ name: check.name || check.type, type: check.type }))
      });
    } catch (error) {
      profiles.push({ id, invalid: true, error: error.message });
    }
  }
  return profiles;
}

function trimRun(run) {
  return {
    runId: run.id,
    profile: run.profile,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt || null,
    result: run.result || null,
    summary: run.summary || null,
    error: run.error || null
  };
}

function pruneRuns() {
  const completed = [...runs.values()].filter(run => run.status !== 'running')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const run of completed.slice(MAX_RUNS)) runs.delete(run.id);
}

async function startRun(profileId, checkNames) {
  const { config } = await loadProfile(profileId);
  const selected = Array.isArray(checkNames) && checkNames.length
    ? config.checks.filter(check => checkNames.includes(check.name))
    : config.checks;
  if (!selected.length) throw new Error('None of the requested check names exist in this profile.');
  if (Array.isArray(checkNames) && checkNames.length && selected.length !== new Set(checkNames).size) {
    throw new Error('One or more requested check names were not found in the profile.');
  }

  const id = randomUUID();
  const runDir = join(DATA_DIR, 'runs', id);
  const evidenceDir = join(runDir, 'evidence');
  await mkdir(runDir, { recursive: true });
  const runConfigPath = join(runDir, 'profile.json');
  await writeFile(runConfigPath, JSON.stringify({ ...config, checks: selected }, null, 2));
  const record = {
    id, profile: profileId, status: 'running', startedAt: new Date().toISOString(),
    runDir, evidenceDir, result: null, summary: null
  };
  runs.set(id, record);
  pruneRuns();

  record.promise = runVerification({ configPath: runConfigPath, outputDir: evidenceDir })
    .then(report => {
      record.status = 'completed';
      record.finishedAt = new Date().toISOString();
      record.result = report.result;
      record.summary = report.summary;
    })
    .catch(error => {
      record.status = 'error';
      record.finishedAt = new Date().toISOString();
      record.error = error.message;
    });

  return trimRun(record);
}

function getRun(id) {
  safeId(id);
  const run = runs.get(id);
  if (!run) throw new Error('Run not found in this server session. Start a new run or inspect its persisted evidence on the host.');
  return run;
}

async function getReport(id) {
  const run = getRun(id);
  if (run.status === 'running') throw new Error('The verification is still running. Call get_run_status again shortly.');
  if (run.status === 'error') return { run: trimRun(run), error: run.error };
  const report = JSON.parse(await readFile(join(run.evidenceDir, 'report.json'), 'utf8'));
  return {
    run: trimRun(run),
    report: {
      product: report.product,
      version: report.version,
      name: report.name,
      target: report.target,
      startedAt: report.startedAt,
      finishedAt: report.finishedAt,
      result: report.result,
      summary: report.summary,
      navigation: report.navigation,
      checks: report.checks,
      diagnostics: {
        consoleErrors: report.diagnostics?.consoleErrors?.length || 0,
        pageErrors: report.diagnostics?.pageErrors?.length || 0,
        failedRequests: report.diagnostics?.failedRequests?.length || 0,
        badResponses: report.diagnostics?.badResponses?.length || 0
      },
      evidenceDirectory: run.evidenceDir
    }
  };
}

function textResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function createMcpServer() {
  const server = new McpServer({ name: 'spectraiq', version: '0.3.0' });

  server.tool('list_profiles',
    'List the configured SpectraIQ application profiles and the checks available in each. Does not run any checks.',
    {},
    async () => textResult({ profiles: await listProfiles() })
  );

  server.tool('start_verification',
    'Start an explicitly requested browser verification run for one configured profile. This is on-demand only; it never schedules or repeats checks. Optionally select exact check names.',
    {
      profile: z.string().min(1).max(64).describe('Profile ID from list_profiles.'),
      check_names: z.array(z.string().min(1).max(160)).max(50).optional()
        .describe('Optional exact check names to run. Omit to run all checks in the selected profile.')
    },
    async ({ profile, check_names }) => textResult(await startRun(profile, check_names))
  );

  server.tool('get_run_status',
    'Get the current state and summary of a SpectraIQ run started during this server session.',
    { run_id: z.string().uuid().describe('Run ID returned by start_verification.') },
    async ({ run_id }) => textResult(trimRun(getRun(run_id)))
  );

  server.tool('get_run_report',
    'Retrieve the completed verification report, individual check outcomes and diagnostic counts for a run.',
    { run_id: z.string().uuid().describe('Run ID returned by start_verification.') },
    async ({ run_id }) => textResult(await getReport(run_id))
  );

  return server;
}

async function startStdio() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function tokenMatches(request) {
  const expected = process.env.SPECTRAIQ_MCP_TOKEN || '';
  const supplied = (request.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJsonBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('Request body exceeds 1 MB.');
  }
  return body ? JSON.parse(body) : undefined;
}

async function startHttp() {
  if (!process.env.SPECTRAIQ_MCP_TOKEN || process.env.SPECTRAIQ_MCP_TOKEN.length < 32) {
    throw new Error('Set SPECTRAIQ_MCP_TOKEN to a random secret of at least 32 characters before starting HTTP mode.');
  }
  const host = process.env.SPECTRAIQ_MCP_HOST || '127.0.0.1';
  const port = Number(process.env.PORT || process.env.SPECTRAIQ_MCP_PORT || 3333);
  const httpServer = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok', service: 'spectraiq-mcp' }));
      return;
    }
    if (request.url !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    if (!tokenMatches(request)) {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    let body;
    try {
      body = await readJsonBody(request);
    } catch (error) {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: error.message }));
      return;
    }
    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      if (!response.headersSent) response.writeHead(500);
      if (!response.writableEnded) response.end();
      process.stderr.write(`SpectraIQ MCP request failed: ${error.message}\n`);
    }
  });
  httpServer.listen(port, host, () => {
    process.stderr.write(`SpectraIQ MCP listening on http://${host}:${port}/mcp\n`);
  });
}

const mode = process.argv.includes('--http') || process.env.SPECTRAIQ_MCP_TRANSPORT === 'http'
  ? 'http' : 'stdio';
if (mode === 'http') await startHttp();
else await startStdio();
