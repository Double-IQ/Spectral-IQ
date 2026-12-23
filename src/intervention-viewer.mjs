import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

function tokenMatches(request, run) {
  const expected = run.intervention?.viewerToken || '';
  const authorization = request.headers.authorization || '';
  const supplied = authorization.toLowerCase().startsWith('bearer ')
    ? authorization.slice(7).trim()
    : '';
  if (!expected || !supplied) return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

async function readRequestBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16 * 1024) throw new Error('Intervention action payload exceeds 16 KB.');
  }
  return body;
}

export function createInterventionViewerHandler({ getRun, rootDir }) {
  return async function handleInterventionRequest(incoming, outgoing, url) {
    const match = url.pathname.match(/^\\/intervention\\/([0-9a-f-]{36})(?:\\/(screenshot|action|resume))?$/i);
    if (!match) return false;
    const [, runId, action] = match;
    let run;
    try {
      run = getRun(runId);
    } catch {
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
      const html = await readFile(join(rootDir, 'public', 'intervention.html'));
      outgoing.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      outgoing.end(html);
      return true;
    }

    if (!tokenMatches(incoming, run)) {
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
      const input = JSON.parse(await readRequestBody(incoming));
      const page = run.intervention.page;
      const viewport = page.viewportSize();
      if (!viewport) {
        sendJson(409, { error: 'The browser viewport is unavailable.' });
        return true;
      }
      const point = (x, y) => Number.isInteger(x) && Number.isInteger(y)
        && x >= 0 && y >= 0 && x < viewport.width && y < viewport.height;
      if (input.action === 'click' && point(input.x, input.y)) {
        await page.mouse.click(input.x, input.y);
      } else if (input.action === 'drag' && point(input.x, input.y) && point(input.x2, input.y2)) {
        await page.mouse.move(input.x, input.y);
        await page.mouse.down();
        try {
          for (let step = 1; step <= 12; step++) {
            await page.mouse.move(
              input.x + (input.x2 - input.x) * step / 12,
              input.y + (input.y2 - input.y) * step / 12
            );
          }
        } finally {
          await page.mouse.up();
        }
      } else if (input.action === 'type' && typeof input.text === 'string' && input.text.length <= 2000) {
        await page.keyboard.type(input.text);
      } else if (input.action === 'press'
        && ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(input.key)) {
        await page.keyboard.press(input.key);
      } else {
        sendJson(400, { error: 'Unsupported action or invalid coordinates.' });
        return true;
      }
      sendJson(200, { status: 'ok' });
      return true;
    }

    if (action === 'resume' && incoming.method === 'POST') {
      if (typeof run.intervention.resolve !== 'function') {
        sendJson(409, { error: 'The browser intervention is still being prepared.' });
        return true;
      }
      run.intervention.resolve();
      sendJson(200, { status: 'resuming', runId });
      return true;
    }

    outgoing.writeHead(405, { allow: action === 'screenshot' ? 'GET' : 'POST' }).end();
    return true;
  };
}
