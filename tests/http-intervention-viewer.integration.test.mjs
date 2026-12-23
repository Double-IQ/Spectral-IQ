import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const serverPath = fileURLToPath(new URL('../src/mcp-server.mjs', import.meta.url));

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function waitForHealth(url, child) {
  const deadline = Date.now() + 15000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('MCP server exited during startup.');
    try {
      const response = await fetch(url + '/health');
      if (response.ok) return;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('MCP HTTP server did not become healthy: ' + (lastError?.message || 'timeout'));
}

test('HTTP intervention viewer lets the user operate and resume the paused browser', { timeout: 60000 }, async () => {
  const fixture = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><title>Security check</title><style>
      body{margin:0}button#verify{position:fixed;left:100px;top:100px;width:200px;height:60px}
    </style><body><h1>Checking your browser</h1><p>Verify you are human</p>
    <button id="verify">Complete verification</button>
    <script>document.querySelector('#verify').addEventListener('click',()=>{
      document.title='Application ready';document.body.innerHTML='<h1 id="ready">Application ready</h1>';
    });</script></body>`);
  });
  const fixturePort = await listen(fixture);
  const workDir = await mkdtemp(join(tmpdir(), 'spectraiq-http-intervention-'));
  const profileDir = join(workDir, 'profiles');
  const dataDir = join(workDir, 'data');
  await mkdir(profileDir, { recursive: true });
  const mcpPortServer = createServer();
  const mcpPort = await listen(mcpPortServer);
  await new Promise(resolve => mcpPortServer.close(resolve));
  const token = randomBytes(32).toString('hex');
  const baseUrl = 'http://127.0.0.1:' + mcpPort;
  const mcpUrl = baseUrl + '/mcp';
  const profile = {
    name: 'HTTP intervention fixture',
    baseUrl: 'http://127.0.0.1:' + fixturePort,
    timeoutMs: 10000,
    navigationTimeoutMs: 10000,
    checks: [{ name: 'Ready page appears', type: 'visible', selector: '#ready' }]
  };
  await writeFile(join(profileDir, 'fixture.json'), JSON.stringify(profile));
  const child = spawn(process.execPath, [serverPath, '--http'], {
    env: {
      ...process.env,
      PORT: String(mcpPort),
      SPECTRAIQ_MCP_HOST: '127.0.0.1',
      SPECTRAIQ_MCP_TOKEN: token,
      SPECTRAIQ_MCP_TRANSPORT: 'http',
      SPECTRAIQ_PUBLIC_URL: baseUrl,
      SPECTRAIQ_PROFILES_DIR: profileDir,
      SPECTRAIQ_DATA_DIR: dataDir
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });

  let requestId = 0;
  let protocolVersion;
  let sessionId;
  async function rpc(method, params = {}, notification = false) {
    const headers = {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    };
    if (protocolVersion) headers['mcp-protocol-version'] = protocolVersion;
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const id = notification ? undefined : ++requestId;
    const response = await fetch(mcpUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...(id !== undefined ? { id } : {}), method, params })
    });
    sessionId = response.headers.get('mcp-session-id') || sessionId;
    if (notification) {
      assert.ok(response.status === 202 || response.ok, 'MCP notification should be accepted');
      return null;
    }
    let payload;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (!payload) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const dataLine = buffer.split('\\n').find(line => line.startsWith('data:'));
          if (dataLine) payload = JSON.parse(dataLine.slice(5).trim());
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (!payload) throw new Error(buffer || 'MCP server returned no response.');
    }
    assert.ok(response.ok, JSON.stringify(payload));
    if (payload.error) throw new Error(payload.error.message || JSON.stringify(payload.error));
    return payload.result;
  }
  async function callTool(name, args = {}) {
    const result = await rpc('tools/call', { name, arguments: args });
    assert.notEqual(result.isError, true, result.content?.[0]?.text);
    const textContent = result.content?.find(item => item.type === 'text')?.text;
    return textContent ? JSON.parse(textContent) : result;
  }

  try {
    await waitForHealth(baseUrl, child);
    const initialized = await rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'spectraiq-http-viewer-test', version: '1.0.0' }
    });
    protocolVersion = initialized.protocolVersion;
    await rpc('notifications/initialized', {}, true);
    const started = await callTool('start_verification', { profile: 'fixture' });
    assert.equal(started.status, 'running');

    let status;
    const deadline = Date.now() + 15000;
    do {
      await new Promise(resolve => setTimeout(resolve, 150));
      status = await callTool('get_run_status', { run_id: started.runId });
    } while (status.status !== 'intervention_required' && Date.now() < deadline);
    assert.equal(status.status, 'intervention_required', stderr);
    assert.ok(status.intervention.viewerUrl, 'paused run should return a viewer URL');

    const viewerUrl = new URL(status.intervention.viewerUrl);
    assert.equal(viewerUrl.origin, baseUrl);
    const viewerToken = viewerUrl.hash.slice(1);
    assert.equal(viewerToken.length, 43, 'viewer token should be a random 256-bit base64url value');

    const viewerPage = await fetch(viewerUrl.origin + viewerUrl.pathname);
    assert.equal(viewerPage.status, 200);
    assert.match(await viewerPage.text(), /Live browser session/);

    const screenshotUrl = viewerUrl.origin + viewerUrl.pathname + '/screenshot';
    const unauthorized = await fetch(screenshotUrl);
    assert.equal(unauthorized.status, 401, 'viewer screenshot must reject missing token');
    const screenshot = await fetch(screenshotUrl, { headers: { authorization: 'Bearer ' + viewerToken } });
    assert.equal(screenshot.status, 200);
    assert.match(screenshot.headers.get('content-type'), /image\/png/);
    assert.ok((await screenshot.arrayBuffer()).byteLength > 1000);

    const action = await fetch(viewerUrl.origin + viewerUrl.pathname + '/action', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + viewerToken, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'click', x: 150, y: 130 })
    });
    assert.equal(action.status, 200, await action.text());

    const resumed = await fetch(viewerUrl.origin + viewerUrl.pathname + '/resume', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + viewerToken }
    });
    assert.equal(resumed.status, 200);

    let finished;
    const finishDeadline = Date.now() + 15000;
    do {
      await new Promise(resolve => setTimeout(resolve, 150));
      finished = await callTool('get_run_status', { run_id: started.runId });
    } while (['running', 'intervention_required'].includes(finished.status) && Date.now() < finishDeadline);
    assert.equal(finished.status, 'completed', JSON.stringify(finished));
    assert.equal(finished.result, 'passed');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(resolve, 2000).unref?.();
    });
    await new Promise(resolve => fixture.close(resolve));
    await rm(workDir, { recursive: true, force: true });
  }
});
