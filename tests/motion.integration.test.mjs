import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVerification } from '../src/runner.mjs';

let fixtureNumber = 0;
async function withFixture(html, run) {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(html);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const outputDir = await mkdtemp(join(tmpdir(), 'spectraiq-motion-'));
  try { await run({ baseUrl, outputDir }); }
  finally {
    if (process.env.SPECTRAIQ_TEST_EVIDENCE_DIR) {
      const evidenceDir = join(process.env.SPECTRAIQ_TEST_EVIDENCE_DIR, `motion-fixture-${++fixtureNumber}`);
      await mkdir(evidenceDir, { recursive: true });
      await cp(outputDir, evidenceDir, { recursive: true });
    }
    await new Promise(resolve => server.close(resolve));
    await rm(outputDir, { recursive: true, force: true });
  }
}
async function verify(baseUrl, outputDir, motionCheck) {
  const configPath = join(outputDir, 'profile.json'); await mkdir(outputDir, { recursive: true });
  await writeFile(configPath, JSON.stringify({ name: 'Motion fixture', baseUrl,
    checks: [{ name: 'Target motion', type: 'motion', selector: '#target', durationMs: 2500,
      retainedScreenshots: 5, sampleIntervalMs: 250, maxTimerDelayMs: 30000, seed: 12345, video: false, ...motionCheck }],
    capture: { onSuccess: false, onFailure: false } }));
  return runVerification({ configPath, outputDir });
}
test('detects movement inside the selected target and retains irregular screenshot evidence', async () => {
  const html = `<!doctype html><style>#target{position:relative;width:180px;height:100px;overflow:hidden;background:#222}#target span{position:absolute;top:20px;left:0;width:35px;height:60px;background:#e22;animation:travel .8s linear infinite alternate}
  @keyframes travel{from{transform:translateX(0)}to{transform:translateX(140px)}}</style><div id="target"><span></span></div>`;
  await withFixture(html, async ({ baseUrl, outputDir }) => {
    const report = await verify(baseUrl, outputDir, {});
    const check = report.checks.find(item => item.type === 'motion');
    assert.equal(check.status, 'passed', JSON.stringify(check.details)); assert.equal(check.details.rounds.length, 1);
    assert.equal(check.details.rounds[0].captures.length, 5);
    assert.ok(check.details.rounds[0].comparisons.some(item => item.meaningfulChange));
    assert.equal(check.details.rounds[0].seed, 12345);
    assert.ok(check.details.rounds[0].scheduleMs.every(value => value >= 0 && value <= 2500));
    const gaps = check.details.rounds[0].scheduleMs.slice(1).map((value, index) => value - check.details.rounds[0].scheduleMs[index]);
    assert.ok(new Set(gaps).size > 1, 'capture gaps should be irregular');
  });
});
test('does not mistake unrelated page activity for target motion; confirms a freeze in a second round', async () => {
  const html = `<!doctype html><div id="target" style="width:180px;height:100px;background:#e22"></div>
  <p id="clock">0</p><script>let n=0;setInterval(()=>document.querySelector('#clock').textContent=String(++n),35)</script>`;
  await withFixture(html, async ({ baseUrl, outputDir }) => {
    const report = await verify(baseUrl, outputDir, {});
    const check = report.checks.find(item => item.type === 'motion');
    assert.equal(check.status, 'failed', JSON.stringify(check.details)); assert.equal(check.details.rounds.length, 2);
    assert.equal(check.details.rounds[0].meaningfulChanges, 0);
    assert.equal(check.details.rounds[1].meaningfulChanges, 0);
    assert.ok(check.details.rounds[1].scheduleMs.every(value => value >= 0 && value <= 2500));
    assert.equal(check.details.videoRecorded, undefined);
  });
});
test('requires an explicit target selector for motion checks', async () => {
  await withFixture('<!doctype html><p>Fixture</p>', async ({ baseUrl, outputDir }) => {
    const report = await verify(baseUrl, outputDir, { selector: undefined });
    const check = report.checks.find(item => item.type === 'motion');
    assert.equal(check.status, 'failed'); assert.match(check.error, /require a target selector/);
  });
});
