import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVerification } from '../src/runner.mjs';

test('runs a real browser journey and writes inspectable evidence', async () => {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>SpectraIQ fixture</title></head>
<body>
  <main>
    <h1>Browser verification fixture</h1>
    <p id="status">Ready</p>
    <button id="complete" type="button">Complete test action</button>
  </main>
  <script>
    document.querySelector('#complete').addEventListener('click', () => {
      document.querySelector('#status').textContent = 'Action completed';
    });
  </script>
</body>
</html>`;
  const server = createServer((request, response) => {
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
      return;
    }
    if (request.url === '/status.json') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ feed_status: 'online', source_coverage_end: new Date(Date.now() - 600000).toISOString(), detections: [] }));
      return;
    }
    response.writeHead(404);
    response.end('Not found');
  });
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const evidenceDir = process.env.SPECTRAIQ_TEST_EVIDENCE_DIR;
  const outputDir = evidenceDir
    ? join(evidenceDir, 'browser-integration')
    : await mkdtemp(join(tmpdir(), 'spectraiq-evidence-'));
  const configPath = join(outputDir, 'profile.json');

  try {
    await mkdir(outputDir, { recursive: true });
    const config = {
      name: 'SpectraIQ controlled fixture',
      baseUrl,
      checks: [
        { name: 'Heading is visible', type: 'visible', selector: 'h1' },
        {
          name: 'Button interaction updates page',
          type: 'click',
          selector: '#complete',
          then: { type: 'text', selector: '#status', contains: 'Action completed' }
        },
        {
          name: 'JSON API freshness assertions work',
          type: 'json',
          path: '/status.json',
          assertions: [
            { path: 'feed_status', op: 'equals', value: 'online' },
            { path: 'source_coverage_end', op: 'maxAgeSeconds', value: 1200 },
            { path: 'detections', op: 'exists' }
          ]
        }
      ],
      capture: { fullPage: true, onFailure: true, onSuccess: true }
    };
    await writeFile(configPath, JSON.stringify(config));

    const report = await runVerification({ configPath, outputDir, baseUrlOverride: null });
    assert.equal(report.result, 'passed');
    assert.equal(report.summary.failed, 0);
    assert.equal(report.summary.passed, 4);
    assert.ok(report.finalScreenshot, 'final screenshot path should be recorded');

    const files = await readdir(outputDir);
    assert.ok(files.includes('final-page.png'), 'final screenshot should exist');
    assert.ok(files.includes('report.json'), 'machine-readable report should exist');
    assert.ok(files.includes('report.md'), 'human-readable report should exist');

    const savedReport = JSON.parse(await readFile(join(outputDir, 'report.json'), 'utf8'));
    assert.equal(savedReport.result, 'passed');
    assert.equal(savedReport.name, 'SpectraIQ controlled fixture');
  } finally {
    await new Promise(resolveClose => server.close(resolveClose));
    if (!evidenceDir) await rm(outputDir, { recursive: true, force: true });
  }
});
