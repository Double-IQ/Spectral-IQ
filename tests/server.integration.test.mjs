import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

test('private dashboard serves login page and protects operational APIs', { timeout: 15000 }, async () => {
  const port = 39127;
  const token = 'spectraiq-test-owner-token-'.padEnd(48, 'x');
  const child = spawn(process.execPath, ['src/server.mjs'], {
    env: { ...process.env, PORT: String(port), SPECTRAIQ_OWNER_TOKEN: token,
      SPECTRAIQ_PUBLIC_URL: 'http://127.0.0.1:' + port,
      SPECTRAIQ_DATA_DIR: '.spectraiq-test-data' },
    stdio: 'ignore'
  });
  const base = 'http://127.0.0.1:' + port;
  try {
    let healthy = false;
    for (let i = 0; i < 50; i++) {
      if (child.exitCode !== null) throw new Error('Dashboard process exited before health check.');
      try { const r = await fetch(base + '/health'); if (r.ok) { healthy = true; break; } } catch {}
      await delay(100);
    }
    assert.equal(healthy, true, 'dashboard should start and pass its health check');
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Owner sign-in/);
    assert.equal((await fetch(base + '/api/profiles')).status, 401);
    const profiles = await fetch(base + '/api/profiles', { headers: { authorization: 'Bearer ' + token } });
    assert.equal(profiles.status, 200);
    const payload = await profiles.json();
    assert.ok(payload.profiles.some(profile => profile.id === 'gaugeiq'));
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
  }
});
