#!/usr/bin/env node
import { createServer } from 'node:http';
import { timingSafeEqual, randomUUID, randomBytes } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile, stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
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
  return { id, config };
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
    error: run.error || null,
    intervention: run.intervention ? {
      provider: run.intervention.provider,
      reason: run.intervention.reason,
      url: run.intervention.url,
      detectedAt: run.intervention.detectedAt,
      requestedAt: run.intervention.requestedAt,
      expiresAt: run.intervention.expiresAt,
      viewerUrl: process.env.SPECTRAIQ_PUBLIC_URL && run.intervention.viewerToken
        ? process.env.SPECTRAIQ_PUBLIC_URL.replace(/\/+$/, '') + '/intervention/' + run.id + '#' + run.intervention.viewerToken
        : null
    } : null
  };
}

function pruneRuns() {
  const completed = [...runs.values()].filter(run => !['running', 'intervention_preparing', 'intervention_required'].includes(run.status))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const run of completed.slice(MAX_RUNS)) runs.delete(run.id);
}

async function startRun(profileId, checkNames) {
  if ([...runs.values()].some(run => ['running', 'intervention_preparing', 'intervention_required'].includes(run.status))) {
    throw new Error('A SpectraIQ verification is already running. Wait for it to finish before starting another.');
  }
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
    runDir, evidenceDir, result: null, summary: null, intervention: null
  };
  runs.set(id, record);
  pruneRuns();

  record.promise = runVerification({
    configPath: runConfigPath, outputDir: evidenceDir, runId: id,
    onIntervention: async challenge => {
      record.status = 'intervention_preparing';
      const timeoutMs = Number(config.interventionTimeoutMs) > 0 ? Number(config.interventionTimeoutMs) : 600000;
      record.intervention = {
        ...challenge,
        page: challenge.page,
        viewerToken: randomBytes(32).toString('base64url'),
        requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + timeoutMs).toISOString()
      };
      try {
        await writeFile(join(evidenceDir, 'human-intervention.png'), await challenge.page.screenshot({ fullPage: false }));
      } catch (error) {
        record.intervention.screenshotError = error.message;
      }
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          record.intervention = null;
          record.status = 'running';
          reject(new Error('Human intervention timed out after ' + timeoutMs + 'ms.'));
        }, timeoutMs);
        timer.unref?.();
        record.intervention.resolve = () => { clearTimeout(timer); resolve(); };
        record.status = 'intervention_required';
      });
      record.intervention = null;
      record.status = 'running';
    }
  })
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
  if (!run) throw new Error('Run not found in this server session. Start a new run or inspect persisted evidence on the host.');
  return run;
}

async function getReport(id) {
  const run = getRun(id);
  if (['running', 'intervention_preparing', 'intervention_required'].includes(run.status)) throw new Error(run.status === 'intervention_required' ? 'Verification is paused for human intervention. Complete the challenge and call resume_after_intervention first.' : 'Verification is still running. Call get_run_status again shortly.');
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

async function listEvidenceFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listEvidenceFiles(absolute, relative));
    else files.push({ name: relative, bytes: (await stat(absolute)).size });
  }
  return files;
}

async function getScreenshot(id, fileName) {
  const run = getRun(id);
  if (run.status !== 'completed') throw new Error('Evidence is available after the run has completed.');
  if (typeof fileName !== 'string' || !fileName.toLowerCase().endsWith('.png') || !/^[a-zA-Z0-9_./-]+$/.test(fileName) || fileName.split('/').includes('..')) {
    throw new Error('Only PNG screenshot files inside the run evidence directory can be retrieved.');
  }
  const path = resolve(run.evidenceDir, fileName);
  if (!inside(run.evidenceDir, path)) throw new Error('Evidence path is outside the run directory.');
  const data = await readFile(path);
  if (data.length > 8 * 1024 * 1024) throw new Error('Screenshot exceeds the 8 MB tool response limit.');
  return { type: 'image', data: data.toString('base64'), mimeType: 'image/png' };
}

function createMcpServer() {
  const server = new McpServer({ name: 'spectraiq', version: '0.3.0' });

  server.registerTool('list_profiles', {
    title: 'List SpectraIQ profiles',
    description: 'List configured application profiles and available checks. This is read-only and does not run checks.',
    inputSchema: z.object({})
  }, async () => ({
    content: [{ type: 'text', text: JSON.stringify({ profiles: await listProfiles() }, null, 2) }]
  }));

  server.registerTool('start_verification', {
    title: 'Start on-demand verification',
    description: 'Start one explicitly requested browser verification run for a configured profile. Nothing is scheduled or repeated. Optionally select exact check names.',
    inputSchema: z.object({
      profile: z.string().min(1).max(64).describe('Profile ID returned by list_profiles.'),
      check_names: z.array(z.string().min(1).max(160)).max(50).optional()
        .describe('Optional exact check names to run. Omit to run every check in the selected profile.')
    })
  }, async ({ profile, check_names }) => ({
    content: [{ type: 'text', text: JSON.stringify(await startRun(profile, check_names), null, 2) }]
  }));

  server.registerTool('get_run_status', {
    title: 'Get verification status',
    description: 'Get the current state and summary of a run started during this server process.',
    inputSchema: z.object({ run_id: z.string().uuid().describe('Run ID returned by start_verification.') })
  }, async ({ run_id }) => ({
    content: [{ type: 'text', text: JSON.stringify(trimRun(getRun(run_id)), null, 2) }]
  }));


  server.registerTool('get_intervention_screenshot', {
    title: 'View pending security challenge',
    description: 'Return a screenshot of the browser while a verification run is paused for human intervention.',
    inputSchema: z.object({ run_id: z.string().uuid() })
  }, async ({ run_id }) => {
    const run = getRun(run_id);
    if (run.status !== 'intervention_required' || !run.intervention?.page) throw new Error('This run is not waiting for human intervention.');
    const data = await run.intervention.page.screenshot();
    return { content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }] };
  });

  server.registerTool('interact_with_intervention', {
    title: 'Interact with pending browser challenge',
    description: 'Perform a limited, user-directed browser interaction on the paused challenge page. Supports clicking a visible selector, clicking viewport coordinates, filling a visible field, typing text, or pressing a key. Does not execute scripts or navigate to arbitrary URLs.',
    inputSchema: z.object({
      run_id: z.string().uuid(),
      action: z.enum(['click', 'click_coordinates', 'fill', 'type', 'press']),
      selector: z.string().max(500).optional(),
      text: z.string().max(2000).optional(),
      x: z.number().int().min(0).max(4096).optional(),
      y: z.number().int().min(0).max(4096).optional(),
      key: z.string().max(40).optional()
    })
  }, async ({ run_id, action, selector, text, x, y, key }) => {
    const run = getRun(run_id);
    const page = run.intervention?.page;
    if (run.status !== 'intervention_required' || !page) throw new Error('This run is not waiting for human intervention.');
    if (action === 'click') {
      if (!selector) throw new Error('selector is required for click.');
      await page.locator(selector).first().click({ timeout: 5000 });
    } else if (action === 'click_coordinates') {
      if (x == null || y == null) throw new Error('x and y are required for coordinate clicks.');
      const viewport = page.viewportSize();
      if (!viewport || x >= viewport.width || y >= viewport.height) throw new Error('Coordinates must be inside the browser viewport.');
      await page.mouse.click(x, y);
    } else if (action === 'fill') {
      if (!selector || text == null) throw new Error('selector and text are required for fill.');
      await page.locator(selector).first().fill(text, { timeout: 5000 });
    } else if (action === 'type') {
      if (text == null) throw new Error('text is required for type.');
      await page.keyboard.type(text);
    } else if (action === 'press') {
      if (!key) throw new Error('key is required for press.');
      await page.keyboard.press(key);
    }
    const data = await page.screenshot();
    return { content: [{ type: 'text', text: 'Interaction completed. Review the updated challenge screenshot.' }, { type: 'image', data: data.toString('base64'), mimeType: 'image/png' }] };
  });

  server.registerTool('resume_after_intervention', {
    title: 'Resume verification after human intervention',
    description: 'Signal that the user has completed the security challenge and allow the original verification run to continue.',
    inputSchema: z.object({ run_id: z.string().uuid() })
  }, async ({ run_id }) => {
    const run = getRun(run_id);
    if (run.status !== 'intervention_required' || !run.intervention?.resolve) throw new Error('This run is not waiting for human intervention.');
    run.intervention.resolve();
    return { content: [{ type: 'text', text: JSON.stringify({ runId: run_id, status: 'resuming' }) }] };
  });

  server.registerTool('get_run_report', {
    title: 'Get verification report',
    description: 'Retrieve completed check outcomes and browser diagnostic counts for a SpectraIQ run.',
    inputSchema: z.object({ run_id: z.string().uuid().describe('Run ID returned by start_verification.') })
  }, async ({ run_id }) => ({
    content: [{ type: 'text', text: JSON.stringify(await getReport(run_id), null, 2) }]
  }));

  server.registerTool('list_run_evidence', {
    title: 'List run evidence',
    description: 'List screenshots, reports, motion captures and video files produced by a completed verification run.',
    inputSchema: z.object({ run_id: z.string().uuid().describe('Run ID returned by start_verification.') })
  }, async ({ run_id }) => {
    const run = getRun(run_id);
    if (run.status !== 'completed') throw new Error('Evidence is available after the run has completed.');
    return { content: [{ type: 'text', text: JSON.stringify({ runId: run_id, files: await listEvidenceFiles(run.evidenceDir) }, null, 2) }] };
  });

  server.registerTool('get_run_screenshot', {
    title: 'Retrieve run screenshot',
    description: 'Return a PNG screenshot from a completed verification run as an image.',
    inputSchema: z.object({
      run_id: z.string().uuid().describe('Run ID returned by start_verification.'),
      file_name: z.string().min(1).max(240).describe('Relative PNG file name returned by list_run_evidence.')
    })
  }, async ({ run_id, file_name }) => ({
    content: [await getScreenshot(run_id, file_name)]
  }));

  return server;
}

const mcpHandler = createMcpHandler(createMcpServer, { responseMode: 'json' });

function tokenMatches(request) {
  const expected = process.env.SPECTRAIQ_MCP_TOKEN || '';
  const authorization = request.headers.authorization || '';
  const supplied = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() : '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('Request body exceeds 1 MB.');
  }
  return body;
}

function interventionTokenMatches(request, run) {
  const expected = run.intervention?.viewerToken || '';
  const authorization = request.headers.authorization || '';
  const supplied = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() : '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handleInterventionRequest(incoming, outgoing, url) {
  const match = url.pathname.match(/^\/intervention\/([0-9a-f-]{36})(?:\/(screenshot|action|resume))?$/i);
  if (!match) return false;
  const [, runId, action] = match;
  let run;
  try { run = getRun(runId); }
  catch {
    outgoing.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    outgoing.end(JSON.stringify({ error: 'Intervention session not found.' }));
    return true;
  }

  if (!action) {
    if (incoming.method !== 'GET') {
      outgoing.writeHead(405, { allow: 'GET' }).end();
      return true;
    }
    if (run.status !== 'intervention_required') {
      outgoing.writeHead(410, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      outgoing.end('This browser intervention is no longer active.');
      return true;
    }
    const html = await readFile(join(ROOT, 'public', 'intervention.html'));
    outgoing.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    outgoing.end(html);
    return true;
  }

  if (!interventionTokenMatches(incoming, run)) {
    outgoing.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    outgoing.end(JSON.stringify({ error: 'Invalid or expired intervention link.' }));
    return true;
  }
  if (run.status !== 'intervention_required' || !run.intervention?.page) {
    outgoing.writeHead(410, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    outgoing.end(JSON.stringify({ error: 'This browser intervention is no longer active.' }));
    return true;
  }

  const sendJson = (status, payload) => {
    outgoing.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    outgoing.end(JSON.stringify(payload));
  };

  if (action === 'screenshot' && incoming.method === 'GET') {
    const screenshot = await run.intervention.page.screenshot();
    outgoing.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    outgoing.end(screenshot);
    return true;
  }

  if (action === 'action' && incoming.method === 'POST') {
    const input = JSON.parse(await readBody(incoming));
    const page = run.intervention.page;
    const viewport = page.viewportSize();
    if (!viewport) return sendJson(409, { error: 'The browser viewport is unavailable.' }), true;
    const point = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < viewport.width && y < viewport.height;
    if (input.action === 'click' && point(input.x, input.y)) {
      await page.mouse.click(input.x, input.y);
    } else if (input.action === 'drag' && point(input.x, input.y) && point(input.x2, input.y2)) {
      await page.mouse.move(input.x, input.y);
      await page.mouse.down();
      try {
        for (let step = 1; step <= 12; step++) {
          await page.mouse.move(input.x + (input.x2 - input.x) * step / 12, input.y + (input.y2 - input.y) * step / 12);
        }
      } finally { await page.mouse.up(); }
    } else if (input.action === 'type' && typeof input.text === 'string' && input.text.length <= 2000) {
      await page.keyboard.type(input.text);
    } else if (input.action === 'press' && ['Enter','Tab','Escape','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(input.key)) {
      await page.keyboard.press(input.key);
    } else {
      return sendJson(400, { error: 'Unsupported action or invalid coordinates.' }), true;
    }
    return sendJson(200, { status: 'ok' }), true;
  }

  if (action === 'resume' && incoming.method === 'POST') {
    run.intervention.resolve();
    return sendJson(200, { status: 'resuming', runId }), true;
  }

  outgoing.writeHead(405, { allow: action === 'screenshot' ? 'GET' : 'POST' }).end();
  return true;
}

async function startHttp() {
  if (!process.env.SPECTRAIQ_MCP_TOKEN || process.env.SPECTRAIQ_MCP_TOKEN.length < 32) {
    throw new Error('Set SPECTRAIQ_MCP_TOKEN to a random secret of at least 32 characters before starting HTTP mode.');
  }
  const host = process.env.SPECTRAIQ_MCP_HOST || '127.0.0.1';
  const port = Number(process.env.PORT || process.env.SPECTRAIQ_MCP_PORT || 3333);
  const httpServer = createServer(async (incoming, outgoing) => {
    const requestUrl = new URL(incoming.url, 'http://' + (incoming.headers.host || 'localhost'));
    if (requestUrl.pathname.startsWith('/intervention/')) {
      try {
        if (await handleInterventionRequest(incoming, outgoing, requestUrl)) return;
      } catch (error) {
        if (!outgoing.headersSent) outgoing.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        outgoing.end(JSON.stringify({ error: error.message }));
        return;
      }
    }
    if (incoming.method === 'GET' && incoming.url === '/health') {
      outgoing.writeHead(200, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ status: 'ok', service: 'spectraiq-mcp' }));
      return;
    }
    if (incoming.url !== '/mcp') {
      outgoing.writeHead(404).end();
      return;
    }
    if (!tokenMatches(incoming)) {
      outgoing.writeHead(401, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (!['POST', 'GET', 'DELETE'].includes(incoming.method)) {
      outgoing.writeHead(405, { allow: 'GET, POST, DELETE' }).end();
      return;
    }
    try {
      const body = incoming.method === 'POST' ? await readBody(incoming) : undefined;
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value !== undefined && !['connection', 'transfer-encoding', 'host'].includes(key.toLowerCase())) {
          headers.set(key, Array.isArray(value) ? value.join(', ') : value);
        }
      }
      const request = new Request(`http://localhost${incoming.url}`, {
        method: incoming.method, headers, ...(body !== undefined ? { body, duplex: 'half' } : {})
      });
      const response = await mcpHandler.fetch(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      if (!response.body) {
        outgoing.end();
        return;
      }
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!outgoing.write(Buffer.from(value))) {
            await new Promise(resolve => outgoing.once('drain', resolve));
          }
        }
        outgoing.end();
      } catch (error) {
        outgoing.destroy(error);
      } finally {
        reader.releaseLock();
      }
    } catch (error) {
      if (!outgoing.headersSent) outgoing.writeHead(400, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ error: error.message }));
    }
  });
  httpServer.listen(port, host, () => {
    process.stderr.write('SpectraIQ MCP listening on http://' + host + ':' + port + '/mcp' + String.fromCharCode(10));
  });
}

const mode = process.argv.includes('--http') || process.env.SPECTRAIQ_MCP_TRANSPORT === 'http'
  ? 'http' : 'stdio';
if (mode === 'http') await startHttp();
else await serveStdio(createMcpServer);
