import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createInterventionViewerHandler } from '../src/intervention-viewer.mjs';

test('direct intervention viewer authenticates the user, forwards browser actions, and resumes', { timeout: 10000 }, async () => {
  const runId = randomUUID();
  const viewerToken = randomBytes(32).toString('base64url');
  const calls = [];
  let resumed = false;
  const page = {
    viewportSize: () => ({ width: 1440, height: 1000 }),
    screenshot: async () => Buffer.alloc(1200, 7),
    mouse: {
      click: async (x, y) => calls.push(['click', x, y]),
      move: async (x, y) => calls.push(['move', Math.round(x), Math.round(y)]),
      down: async () => calls.push(['down']),
      up: async () => calls.push(['up'])
    },
    keyboard: {
      type: async text => calls.push(['type', text]),
      press: async key => calls.push(['press', key])
    }
  };
  const run = {
    id: runId,
    status: 'intervention_required',
    intervention: {
      viewerToken,
      page,
      resolve: () => { resumed = true; run.status = 'running'; }
    }
  };
  const handle = createInterventionViewerHandler({
    getRun: id => {
      if (id !== runId) throw new Error('Run not found');
      return run;
    },
    rootDir: fileURLToPath(new URL('../', import.meta.url))
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (await handle(request, response, url)) return;
    response.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const viewerPath = '/intervention/' + runId;
  const auth = { authorization: 'Bearer ' + viewerToken };

  try {
    const viewer = await fetch(baseUrl + viewerPath);
    assert.equal(viewer.status, 200);
    assert.match(await viewer.text(), /Browser verification/);

    const screenshotUrl = baseUrl + viewerPath + '/screenshot';
    assert.equal((await fetch(screenshotUrl)).status, 401);
    const screenshot = await fetch(screenshotUrl, { headers: auth });
    assert.equal(screenshot.status, 200);
    assert.match(screenshot.headers.get('content-type'), /image\/png/);
    assert.equal((await screenshot.arrayBuffer()).byteLength, 1200);

    const actionUrl = baseUrl + viewerPath + '/action';
    const postAction = (body) => fetch(actionUrl, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal((await postAction({ action: 'click', x: 150, y: 130 })).status, 200);
    assert.equal((await postAction({ action: 'drag', x: 100, y: 100, x2: 250, y2: 250 })).status, 200);
    assert.equal((await postAction({ action: 'type', text: 'human response' })).status, 200);
    assert.equal((await postAction({ action: 'press', key: 'Enter' })).status, 200);
    assert.equal((await postAction({ action: 'click', x: 2000, y: 100 })).status, 400);

    assert.deepEqual(calls[0], ['click', 150, 130]);
    assert.ok(calls.some(call => call[0] === 'down'));
    assert.ok(calls.some(call => call[0] === 'up'));
    assert.ok(calls.some(call => call[0] === 'type' && call[1] === 'human response'));
    assert.ok(calls.some(call => call[0] === 'press' && call[1] === 'Enter'));

    const resumedResponse = await fetch(baseUrl + viewerPath + '/resume', {
      method: 'POST',
      headers: auth
    });
    assert.equal(resumedResponse.status, 200);
    assert.equal(resumed, true);
    assert.equal((await fetch(screenshotUrl, { headers: auth })).status, 410);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
