import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVerification } from '../src/runner.mjs';

test('pauses for a human verification page and resumes the same browser session', async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><title>Security check</title><body>
      <main><h1>Checking your browser</h1><p>Verify you are human</p>
      <button id="verify">Complete verification</button></main>
      <script>document.querySelector('#verify').addEventListener('click', () => {
        document.title = 'Application ready';
        document.body.innerHTML = '<h1 id="ready">Application ready</h1>';
      });</script>
    </body>`);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const outputDir = await mkdtemp(join(tmpdir(), 'spectraiq-human-intervention-'));
  const configPath = join(outputDir, 'profile.json');
  let interventionCount = 0;
  let diagnostic = { interventionCount: 0, provider: null, url: null, report: null };

  try {
    await mkdir(outputDir, { recursive: true });
    await writeFile(configPath, JSON.stringify({
      name: 'Human intervention fixture',
      baseUrl: `http://127.0.0.1:${address.port}`,
      checks: [{ name: 'Application appears after verification', type: 'visible', selector: '#ready' }],
      capture: { onSuccess: true }
    }));
    const report = await runVerification({
      configPath,
      outputDir,
      runId: 'human-intervention-test',
      onIntervention: async ({ page, provider }) => {
        interventionCount += 1;
        diagnostic.interventionCount = interventionCount;
        diagnostic.provider = provider;
        diagnostic.url = page.url();
        assert.equal(provider, 'Website security verification');
        await page.locator('#verify').click();
      }
    });
    diagnostic.report = report;
    assert.equal(interventionCount, 1);
    assert.equal(report.result, 'passed');
    assert.equal(report.summary.failed, 0);
    assert.equal(report.checks[0].status, 'passed');
    assert.equal(report.checks[1].status, 'passed');
  } catch (error) {
    const evidenceDirectory = process.env.SPECTRAIQ_TEST_EVIDENCE_DIR;
    if (evidenceDirectory) {
      await mkdir(evidenceDirectory, { recursive: true });
      await writeFile(join(evidenceDirectory, 'human-intervention-test-failure.json'), JSON.stringify({ error: error.stack || error.message, diagnostic }, null, 2));
    }
    throw error;
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(outputDir, { recursive: true, force: true });
  }
});
