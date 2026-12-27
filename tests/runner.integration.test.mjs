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
  const pngFixture = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(pngFixture, 0);
  Buffer.from('IHDR').copy(pngFixture, 12);
  pngFixture.writeUInt32BE(512, 16);
  pngFixture.writeUInt32BE(512, 20);
  const jpegFixture = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x01, 0x00, 0x01, 0x00, 0x03, 0x01, 0x11, 0x00, 0xFF, 0xD9]);
  const png1024Fixture = Buffer.from(pngFixture);
  png1024Fixture.writeUInt32BE(1024, 16);
  png1024Fixture.writeUInt32BE(1024, 20);
  const server = createServer((request, response) => {
    if (request.url === '/fixture.png') {
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': String(pngFixture.length) });
      response.end(pngFixture);
      return;
    }
    if (request.url?.startsWith('/frame-tile.png?')) {
      if (new URL(request.url, 'http://localhost').searchParams.get('time') !== '2026-12-20T23:30:00Z') {
        response.writeHead(400).end('Incorrect observation time');
        return;
      }
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': String(png1024Fixture.length) });
      response.end(png1024Fixture);
      return;
    }
    if (request.url === '/fixture.jpg') {
      response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(jpegFixture.length) });
      response.end(jpegFixture);
      return;
    }
    if (request.url === '/frame.json') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ frames: [{ time: '2026-12-20T23:30:00Z' }] }));
      return;
    }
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
        { name: 'Wait checks support more than ten seconds', type: 'wait', ms: 10050 },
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
        },
        { name: 'PNG raster dimensions are measured', type: 'raster', path: '/fixture.png', expectedContentType: 'image/png', expectedWidth: 512, expectedHeight: 512 },
        { name: 'JPEG raster dimensions are measured', type: 'raster', path: '/fixture.jpg', expectedContentType: 'image/jpeg', expectedWidth: 256, expectedHeight: 256 },
        { name: 'Raster checks resolve the current frame timestamp', type: 'raster', path: '/frame-tile.png', frameApiPath: '/frame.json', params: { variable: 'cloud_cover' }, expectedWidth: 1024, expectedHeight: 1024 }
      ],
      capture: { fullPage: true, onFailure: true, onSuccess: true }
    };
    await writeFile(configPath, JSON.stringify(config));

    const report = await runVerification({ configPath, outputDir, baseUrlOverride: null });
    assert.equal(report.result, 'passed');
    assert.equal(report.summary.failed, 0);
    assert.equal(report.summary.passed, 8);
    assert.ok(report.finalScreenshot, 'final screenshot path should be recorded');
    const longWaitCheck = report.checks.find(check => check.name === 'Wait checks support more than ten seconds');
    assert.equal(longWaitCheck?.details?.waitedMs, 10050);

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
