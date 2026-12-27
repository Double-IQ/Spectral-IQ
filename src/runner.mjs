import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const now = () => new Date().toISOString();

const challengePatterns = [
  /checking your browser/i, /just a moment/i, /verify you are human/i,
  /security verification/i, /complete the captcha/i, /unusual traffic/i,
  /attention required/i, /additional verification required/i,
  /cf-chl-/i, /challenge-platform/i, /are you a robot/i,
  /human verification/i, /confirm you are not a robot/i
];

async function detectSecurityChallenge(page) {
  const url = page.url();
  if (/\/cdn-cgi\/challenge-platform|__cf_chl_|challenge-platform/i.test(url)) {
    return { provider: 'Cloudflare', reason: 'A Cloudflare browser security challenge is active.' };
  }
  const details = await page.evaluate(() => ({
    title: document.title || '',
    text: (document.body?.innerText || '').slice(0, 12000)
  })).catch(() => ({ title: '', text: '' }));
  const sample = `${details.title}\n${details.text}`;
  const match = challengePatterns.find(pattern => pattern.test(sample));
  if (!match) return null;
  const provider = /cloudflare|cf-chl-/i.test(sample) ? 'Cloudflare' : 'Website security verification';
  return { provider, reason: `Detected a likely human verification challenge (${match}).` };
}

async function pauseForHumanIfNeeded(page, onIntervention, runId, timeoutMs = 600000) {
  if (!onIntervention) return false;
  const started = Date.now();
  let intervened = false;
  while (true) {
    const challenge = await detectSecurityChallenge(page);
    if (!challenge) return intervened;
    intervened = true;
    if (Date.now() - started >= timeoutMs) throw new Error('Human intervention timed out while the security challenge remained active.');
    await onIntervention({
      runId, page, ...challenge,
      url: redactUrl(page.url()),
      detectedAt: now()
    });
    await page.waitForTimeout(1000);
  }
}

const safeName = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'check';
const redactUrl = value => {
  try {
    const url = new URL(value);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return String(value).split('?')[0]; }
};

async function loadConfig(configPath, baseUrlOverride) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (baseUrlOverride) config.baseUrl = baseUrlOverride;
  if (!config.baseUrl) throw new Error('The profile must define baseUrl or pass --base-url.');
  const base = new URL(config.baseUrl);
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('baseUrl must use HTTP or HTTPS.');
  config.baseUrl = base.toString().replace(/\/$/, '');
  config.checks ??= [];
  config.capture ??= {};
  config.timeoutMs ??= 15000;
  config.navigationTimeoutMs ??= 30000;
  return config;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (((value ^ (value >>> 14)) >>> 0) / 4294967296);
  };
}

function makeSchedule(durationMs, count, seed) {
  const random = seededRandom(seed);
  const interior = Array.from({ length: Math.max(0, count - 2) }, () => 0.08 + random() * 0.84)
    .sort((a, b) => a - b);
  return [0, ...interior.map(value => Math.round(value * durationMs)), durationMs];
}

function comparePngBuffers(left, right, threshold) {
  const a = PNG.sync.read(left);
  const b = PNG.sync.read(right);
  if (a.width !== b.width || a.height !== b.height) {
    return { changedRatio: 1, changedPixels: a.width * a.height, totalPixels: a.width * a.height, dimensionsChanged: true };
  }
  let changedPixels = 0;
  const totalPixels = a.width * a.height;
  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const offset = pixel * 4;
    const delta = Math.max(
      Math.abs(a.data[offset] - b.data[offset]),
      Math.abs(a.data[offset + 1] - b.data[offset + 1]),
      Math.abs(a.data[offset + 2] - b.data[offset + 2])
    );
    if (delta >= threshold) changedPixels += 1;
  }
  return { changedRatio: totalPixels ? changedPixels / totalPixels : 0, changedPixels, totalPixels, dimensionsChanged: false };
}

async function captureTarget(locator, page, maskSelectors = []) {
  await locator.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
  const box = await locator.boundingBox();
  if (!box || box.width < 2 || box.height < 2) throw new Error('Motion target has no measurable visible area.');
  const masks = maskSelectors.map(selector => page.locator(selector));
  return page.screenshot({ clip: box, animations: 'allow', caret: 'hide', mask: masks });
}

async function observeMotion(page, check, outputDir, checkIndex, round, seed) {
  const durationMs = check.durationMs ?? 30000;
  const retainedCount = check.retainedScreenshots ?? 5;
  const sampleIntervalMs = check.sampleIntervalMs ?? 2000;
  const pixelThreshold = check.pixelThreshold ?? 24;
  const changedRatioThreshold = check.changedRatioThreshold ?? 0.002;
  const locator = page.locator(check.selector).first();
  const started = Date.now();
  const roundDir = join(outputDir, 'motion', `${String(checkIndex + 1).padStart(2, '0')}-${safeName(check.name ?? 'motion')}-round-${round}`);
  await mkdir(roundDir, { recursive: true });
  try {
    await locator.waitFor({ state: 'visible', timeout: check.timeoutMs ?? 15000 });
    await locator.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
    const box = await locator.boundingBox();
    if (!box || box.width < 2 || box.height < 2) throw new Error('Motion target has no measurable visible area.');
    const schedule = makeSchedule(durationMs, retainedCount, seed);
    const retained = [];
    const comparisons = [];
    let previous = null;
    let previousAt = null;
    let nextRetained = 0;
    let timingDelays = [];
    let visibilityStates = new Set();
    while (nextRetained < schedule.length) {
      const elapsed = Date.now() - started;
      const visibility = await page.evaluate(() => document.visibilityState);
      visibilityStates.add(visibility);
      const shouldRetain = nextRetained < schedule.length && elapsed >= schedule[nextRetained];
      if (shouldRetain || !previous || elapsed - previousAt >= sampleIntervalMs) {
        const buffer = await captureTarget(locator, page, check.maskSelectors ?? []);
        if (previous) {
          const diff = comparePngBuffers(previous, buffer, pixelThreshold);
          comparisons.push({ atMs: elapsed, intervalMs: elapsed - previousAt, ...diff, meaningfulChange: diff.changedRatio >= changedRatioThreshold });
        }
        previous = buffer;
        previousAt = elapsed;
        if (shouldRetain) {
          const file = join(roundDir, `capture-${String(nextRetained + 1).padStart(2, '0')}.png`);
          await writeFile(file, buffer);
          retained.push({ atMs: elapsed, file, visibility });
          nextRetained += 1;
        }
      }
      if (nextRetained >= schedule.length) break;
      if (elapsed >= durationMs && nextRetained < schedule.length) continue;
      const nextScheduledAt = Number.isFinite(schedule[nextRetained]) ? schedule[nextRetained] : durationMs;
      const nextSample = Math.min(durationMs, nextScheduledAt, elapsed + sampleIntervalMs);
      const calculatedWait = nextSample - (Date.now() - started);
      const waitMs = Number.isFinite(calculatedWait) ? Math.max(25, calculatedWait) : 25;
      const beforeWait = Date.now();
      await page.waitForTimeout(waitMs);
      timingDelays.push({ requestedMs: waitMs, actualMs: Date.now() - beforeWait });
    }
    const meaningful = comparisons.filter(item => item.meaningfulChange);
    let staticRunMs = 0;
    let longestStaticIntervalMs = 0;
    for (const comparison of comparisons) {
      if (comparison.meaningfulChange) staticRunMs = 0;
      else { staticRunMs += comparison.intervalMs; longestStaticIntervalMs = Math.max(longestStaticIntervalMs, staticRunMs); }
    }
    const validDelays = timingDelays.filter(item => Number.isFinite(item.actualMs) && Number.isFinite(item.requestedMs));
    const maxDelay = validDelays.reduce((max, item) => Math.max(max, Math.max(0, item.actualMs - item.requestedMs)), 0);
    return {
      round, seed, durationMs: Date.now() - started, scheduleMs: schedule,
      captures: retained, comparisons, meaningfulChanges: meaningful.length,
      longestStaticIntervalMs, visibilityStates: [...visibilityStates],
      maxTimerDelayMs: maxDelay,
      timingReliable: visibilityStates.has('visible') && validDelays.length === timingDelays.length && maxDelay < (check.maxTimerDelayMs ?? Math.max(5000, sampleIntervalMs * 3)),
      moving: meaningful.length > 0
    };
  } catch (error) {
    return { round, seed, durationMs: Date.now() - started, status: 'inconclusive', error: error.message, captures: [], comparisons: [], moving: null, timingReliable: false };
  }
}

async function recordMotionDiagnostic(config, check, outputDir, checkIndex) {
  const durationMs = check.videoDurationMs ?? 30000;
  const videoDir = join(outputDir, 'motion-video');
  await mkdir(videoDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: check.videoViewport?.width ?? 1440, height: check.videoViewport?.height ?? 1000 },
    recordVideo: { dir: videoDir, size: { width: check.videoViewport?.width ?? 1440, height: check.videoViewport?.height ?? 1000 } }
  });
  const page = await context.newPage();
  let videoPath = null;
  try {
    await page.goto(config.baseUrl, { waitUntil: 'domcontentloaded', timeout: config.navigationTimeoutMs });
    const target = page.locator(check.selector).first();
    await target.waitFor({ state: 'visible', timeout: check.timeoutMs ?? 15000 });
    await target.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
    await page.evaluate(selector => {
      const target = document.querySelector(selector);
      if (!target) return;
      target.setAttribute('data-spectraiq-video-target', 'true');
      target.scrollIntoView({ block: 'center', inline: 'center' });
    }, check.selector);
    await page.evaluate(selector => {
      const target = document.querySelector(selector);
      const rect = target.getBoundingClientRect();
      const cover = (top, left, width, height) => {
        if (width <= 0 || height <= 0) return;
        const mask = document.createElement('div');
        Object.assign(mask.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none', background: '#000', top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` });
        document.documentElement.appendChild(mask);
      };
      cover(0, 0, innerWidth, rect.top);
      cover(rect.bottom, 0, innerWidth, innerHeight - rect.bottom);
      cover(rect.top, 0, rect.left, rect.height);
      cover(rect.top, rect.right, innerWidth - rect.right, rect.height);
    }, check.selector);
    const start = Date.now();
    while (Date.now() - start < durationMs) await page.waitForTimeout(Math.min(500, durationMs - (Date.now() - start)));
  } finally {
    const video = page.video();
    await context.close();
    if (video) videoPath = await video.path().catch(() => null);
    await browser.close();
  }
  if (videoPath) {
    const destination = join(videoDir, `${String(checkIndex + 1).padStart(2, '0')}-${safeName(check.name ?? 'motion')}-diagnostic.webm`);
    const { rename } = await import('node:fs/promises');
    await rename(videoPath, destination);
    return destination;
  }
  return null;
}

async function executeMotionCheck(page, check, config, outputDir, index) {
  await page.bringToFront();
  if (!check.selector) throw new Error('Motion checks require a target selector; whole-page motion checks are not supported.');
  const firstSeed = check.seed ?? (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
  const first = await observeMotion(page, check, outputDir, index, 1, firstSeed);
  const details = { selector: check.selector, expected: check.expected ?? 'continuous', expectedUpdateMs: check.expectedUpdateMs ?? null, rounds: [first], video: null };
  if (first.status === 'inconclusive') return { status: 'inconclusive', details, reason: first.error };
  const cadenceExceeded = first.moving && check.expectedUpdateMs && first.longestStaticIntervalMs > check.expectedUpdateMs;
  if (first.moving && !cadenceExceeded) return { status: 'passed', details, reason: 'Meaningful visual change was detected inside the configured target.' };
  if (cadenceExceeded) details.videoReason = 'Observed static intervals exceeded the configured expected update cadence.';

  const secondSeed = (firstSeed ^ 0x9E3779B9) >>> 0;
  const second = await observeMotion(page, check, outputDir, index, 2, secondSeed);
  details.rounds.push(second);
  if (second.status === 'inconclusive' || !first.timingReliable || !second.timingReliable) {
    details.videoReason = 'Observation timing or visibility was unreliable.';
  } else if (second.moving) {
    details.videoReason = 'The two observation rounds conflict; movement was intermittent or phase-dependent.';
  } else {
    return { status: 'failed', details, reason: 'No meaningful target movement was detected in two independent observation rounds with healthy browser timing.' };
  }
  if (check.video !== false) {
    details.video = await recordMotionDiagnostic(config, check, outputDir, index);
    details.videoRecorded = Boolean(details.video);
  }
  return { status: 'inconclusive', details, reason: details.video ? 'Motion evidence remained ambiguous; a targeted browser video was retained for review.' : 'Motion evidence remained ambiguous and a diagnostic video could not be retained.' };
}

function readJsonPath(value, path) {
  return String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)
    .reduce((current, key) => current == null ? undefined : current[key], value);
}

function readRasterDimensions(body) {
  const bytes = Buffer.from(body);
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(pngSignature)) {
    return { format: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xFF && bytes[1] === 0xD8) {
    const startOfFrame = new Set([0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF]);
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xFF) { offset += 1; continue; }
      while (bytes[offset] === 0xFF) offset += 1;
      const marker = bytes[offset++];
      if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (offset + 2 > bytes.length) break;
      const segmentLength = bytes.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) break;
      if (startOfFrame.has(marker) && segmentLength >= 7) {
        return { format: 'jpeg', height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
      }
      offset += segmentLength;
    }
  }
  throw new Error('Raster response is not a supported PNG or JPEG image.');
}

async function executeCheck(page, check, config, outputDir, index) {
  const timeout = check.timeoutMs ?? config.timeoutMs;
  switch (check.type) {
    case 'raster': {
      const url = new URL(check.path ?? '/', config.baseUrl);
      let frameTime = null;
      if (check.frameApiPath) {
        const frameResponse = await page.request.get(new URL(check.frameApiPath, config.baseUrl).toString(), { timeout });
        const expectedFrameStatus = check.frameApiExpectedStatus ?? 200;
        if (frameResponse.status() !== expectedFrameStatus) {
          throw new Error(`Frame API expected HTTP ${expectedFrameStatus}, received ${frameResponse.status()}.`);
        }
        const frameData = await frameResponse.json();
        frameTime = readJsonPath(frameData, check.frameTimePath ?? 'frames.0.time');
        if (frameTime == null || frameTime === '') throw new Error('Frame API did not return the requested observation timestamp.');
        url.searchParams.set(check.frameTimeParam ?? 'time', String(frameTime));
      }
      for (const [key, value] of Object.entries(check.params ?? {})) url.searchParams.set(key, String(value));
      const response = await page.request.get(url.toString(), { timeout });
      const expectedStatus = check.expectedStatus ?? 200;
      if (response.status() !== expectedStatus) throw new Error(`Raster expected HTTP ${expectedStatus}, received ${response.status()}.`);
      const contentType = response.headers()['content-type'] ?? '';
      if (check.expectedContentType && !contentType.toLowerCase().includes(check.expectedContentType.toLowerCase())) {
        throw new Error(`Raster content type ${contentType || 'missing'} does not include ${check.expectedContentType}.`);
      }
      const dimensions = readRasterDimensions(await response.body());
      const expectedWidth = check.expectedWidth;
      const expectedHeight = check.expectedHeight;
      if ((expectedWidth != null && dimensions.width !== expectedWidth) ||
          (expectedHeight != null && dimensions.height !== expectedHeight)) {
        throw new Error(`Raster dimensions were ${dimensions.width}x${dimensions.height}; expected ${expectedWidth ?? 'any'}x${expectedHeight ?? 'any'}.`);
      }
      return {
        status: response.status(), url: redactUrl(response.url()), contentType,
        bytes: Number(response.headers()['content-length']) || null,
        ...dimensions, expectedWidth: expectedWidth ?? null, expectedHeight: expectedHeight ?? null,
        frameTime
      };
    }
    case 'json': {
      const response = await page.request.get(new URL(check.path ?? '/', config.baseUrl).toString(), { timeout });
      const expected = check.expectedStatus ?? 200;
      if (response.status() !== expected) throw new Error(`Expected HTTP ${expected}, received ${response.status()}.`);
      const body = await response.json();
      const results = [];
      for (const assertion of check.assertions ?? []) {
        const actual = readJsonPath(body, assertion.path);
        let passed = false;
        if (assertion.op === 'exists') passed = actual !== undefined && actual !== null;
        else if (assertion.op === 'equals') passed = actual === assertion.value;
        else if (assertion.op === 'max') passed = Number.isFinite(Number(actual)) && Number(actual) <= Number(assertion.value);
        else if (assertion.op === 'min') passed = Number.isFinite(Number(actual)) && Number(actual) >= Number(assertion.value);
        else if (assertion.op === 'maxAgeSeconds') {
          const timestamp = typeof actual === 'number' ? actual * 1000 : Date.parse(actual);
          const ageSeconds = (Date.now() - timestamp) / 1000;
          passed = Number.isFinite(timestamp) && ageSeconds >= -120 && ageSeconds <= Number(assertion.value);
          results.push({ path: assertion.path, op: assertion.op, ageSeconds: Number.isFinite(ageSeconds) ? Math.round(ageSeconds) : null, passed });
          if (!passed) throw new Error(`JSON assertion failed: ${assertion.path} age ${Number.isFinite(ageSeconds) ? Math.round(ageSeconds) + 's' : 'invalid'} exceeds allowed ${assertion.value}s.`);
          continue;
        } else throw new Error(`Unsupported JSON assertion operator: ${assertion.op}`);
        results.push({ path: assertion.path, op: assertion.op, passed });
        if (!passed) throw new Error(`JSON assertion failed: ${assertion.path} ${assertion.op} ${JSON.stringify(assertion.value)} (actual: ${JSON.stringify(actual)}).`);
      }
      return { status: response.status(), assertions: results };
    }
    case 'http': {
      const response = await page.request.get(new URL(check.path ?? '/', config.baseUrl).toString(), { timeout });
      const expected = check.expectedStatus ?? 200;
      if (response.status() !== expected) throw new Error(`Expected HTTP ${expected}, received ${response.status()}.`);
      return { status: response.status(), url: redactUrl(response.url()) };
    }
    case 'visible': {
      await page.locator(check.selector).first().waitFor({ state: 'visible', timeout });
      return { selector: check.selector };
    }
    case 'text': {
      const locator = page.locator(check.selector).first();
      await locator.waitFor({ state: 'visible', timeout });
      const actual = (await locator.innerText()).trim();
      if (!actual.includes(check.contains)) throw new Error(`Text did not contain expected value: ${check.contains}`);
      return { selector: check.selector, matched: check.contains };
    }
    case 'url': {
      const current = page.url();
      const matched = check.contains ? current.includes(check.contains) : new RegExp(check.pattern).test(current);
      if (!matched) throw new Error(`URL did not match expectation. Current URL: ${redactUrl(current)}`);
      return { url: redactUrl(current) };
    }
    case 'click': {
      await page.locator(check.selector).first().click({ timeout });
      if (check.then) return executeCheck(page, check.then, config, outputDir, index);
      return { clicked: check.selector };
    }
    case 'fill': {
      await page.locator(check.selector).first().fill(String(check.value ?? ''), { timeout });
      return { filled: check.selector };
    }
    case 'wait': {
      const requestedMs = Number(check.ms ?? 500);
      const waitedMs = Number.isFinite(requestedMs) ? Math.max(0, Math.min(requestedMs, 900000)) : 500;
      await page.waitForTimeout(waitedMs);
      return { waitedMs };
    }
    case 'screenshot': return { screenshotRequested: true };
    case 'motion': return executeMotionCheck(page, check, config, outputDir, index);
    default: throw new Error(`Unsupported check type: ${check.type}`);
  }
}

export async function runVerification({ configPath, outputDir, baseUrlOverride, onIntervention, runId }) {
  const config = await loadConfig(configPath, baseUrlOverride);
  await mkdir(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: false });
  const page = await context.newPage();
  page.setDefaultTimeout(config.timeoutMs);
  page.setDefaultNavigationTimeout(config.navigationTimeoutMs);

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const badResponses = [];
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push({ message: message.text().slice(0, 1000), location: message.location() }); });
  page.on('pageerror', error => pageErrors.push({ message: error.message.slice(0, 1000), stack: String(error.stack || '').slice(0, 4000) }));
  page.on('requestfailed', request => {
    const failure = request.failure();
    failedRequests.push({ method: request.method(), url: redactUrl(request.url()), error: failure?.errorText ?? 'Request failed' });
  });
  page.on('response', response => { if (response.status() >= 400) badResponses.push({ status: response.status(), url: redactUrl(response.url()) }); });

  const report = {
    product: 'SpectraIQ', version: '0.3.0', name: config.name ?? 'Unnamed application',
    target: redactUrl(config.baseUrl), startedAt: now(), checks: [],
    browser: { name: 'Chromium', version: browser.version() },
    diagnostics: { consoleErrors, pageErrors, failedRequests, badResponses }
  };

  try {
    try {
      const response = await page.goto(config.baseUrl, { waitUntil: 'domcontentloaded' });
      report.navigation = { status: response?.status() ?? null, url: redactUrl(page.url()) };
      report.checks.push(!response || response.status() >= 400
        ? { name: 'Initial page navigation', type: 'navigation', status: 'failed', error: `Navigation returned HTTP ${response?.status() ?? 'no response'}` }
        : { name: 'Initial page navigation', type: 'navigation', status: 'passed', details: { status: response.status() } });
    } catch (error) {
      report.navigation = { status: null, url: redactUrl(page.url()), error: error.message };
      report.checks.push({
        name: 'Initial page navigation',
        type: 'navigation',
        status: 'failed',
        error: `Navigation could not complete: ${error.message}`
      });
    }

    const navigationChallenged = await pauseForHumanIfNeeded(page, onIntervention, runId, config.interventionTimeoutMs);
    if (navigationChallenged && report.checks[0]?.status === 'failed') {
      report.checks[0] = { name: 'Initial page navigation', type: 'navigation', status: 'passed', details: { status: 'human verification completed' } };
      report.navigation = { status: 'human verification completed', url: redactUrl(page.url()) };
    }

    // A failed page navigation must not suppress API checks or the remaining
    // browser assertions. page.request remains usable even when goto fails.
    for (let index = 0; index < config.checks.length; index += 1) {
      const check = config.checks[index];
      const item = { name: check.name ?? `${check.type} check ${index + 1}`, type: check.type, status: 'passed', startedAt: now() };
      try {
        await pauseForHumanIfNeeded(page, onIntervention, runId);
        const result = await executeCheck(page, check, config, outputDir, index);
        await pauseForHumanIfNeeded(page, onIntervention, runId);
        if (check.type === 'motion') {
          item.status = result.status;
          item.details = result.details;
          item.error = result.reason;
        } else item.details = result;
      } catch (error) { item.status = 'failed'; item.error = error.message; }
      item.finishedAt = now();
      report.checks.push(item);
      if (item.status === 'failed' && config.capture.onFailure !== false) {
        const shot = join(outputDir, `${String(index + 1).padStart(2, '0')}-${safeName(item.name)}-failure.png`);
        try { await page.screenshot({ path: shot, fullPage: config.capture.fullPage !== false, animations: 'disabled' }); item.screenshot = shot; }
        catch (error) { item.screenshotError = error.message; }
      }
    }

    if (config.capture.onSuccess !== false) {
      const shot = join(outputDir, 'final-page.png');
      await page.screenshot({ path: shot, fullPage: config.capture.fullPage !== false, animations: 'disabled' }).catch(error => { report.finalScreenshotError = error.message; });
      if (!report.finalScreenshotError) report.finalScreenshot = shot;
    }
    if (config.failOnConsoleError && consoleErrors.length) report.checks.push({ name: 'Browser console', type: 'diagnostic', status: 'failed', error: `${consoleErrors.length} console error(s) detected.` });
    if (config.failOnPageError !== false && pageErrors.length) report.checks.push({ name: 'Uncaught browser errors', type: 'diagnostic', status: 'failed', error: `${pageErrors.length} uncaught page error(s) detected.` });
    if (config.failOnBadResponse && badResponses.some(item => !((config.ignoreHTTPStatus ?? []).includes(item.status)))) report.checks.push({ name: 'HTTP responses', type: 'diagnostic', status: 'failed', error: `${badResponses.length} HTTP error response(s) detected.` });
  } finally {
    await context.close();
    await browser.close();
  }

  report.finishedAt = now();
  report.summary = {
    total: report.checks.length,
    passed: report.checks.filter(item => item.status === 'passed').length,
    failed: report.checks.filter(item => item.status === 'failed').length,
    inconclusive: report.checks.filter(item => item.status === 'inconclusive').length,
    skipped: report.checks.filter(item => item.status === 'skipped').length
  };
  report.result = report.summary.failed > 0 ? 'failed' : report.summary.inconclusive > 0 ? 'inconclusive' : 'passed';
  await writeFile(join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(outputDir, 'report.md'), [
    '# SpectraIQ verification report', '', `- **Application:** ${report.name}`,
    `- **Target:** ${report.target}`, `- **Result:** ${report.result.toUpperCase()}`,
    `- **Started:** ${report.startedAt}`, `- **Finished:** ${report.finishedAt}`, '',
    '## Checks', '', '| Result | Check | Details |', '|---|---|---|',
    ...report.checks.map(item => `| ${item.status.toUpperCase()} | ${item.name.replaceAll('|', '\\|')} | ${(item.error ?? JSON.stringify(item.details ?? {})).replaceAll('|', '\\|')} |`),
    '', '## Browser diagnostics', '', `- Console errors: ${consoleErrors.length}`,
    `- Uncaught page errors: ${pageErrors.length}`, `- Failed requests: ${failedRequests.length}`,
    `- HTTP error responses: ${badResponses.length}`, '',
    'Screenshots, motion captures, and the full JSON report are included alongside this file.'
  ].join('\n'));
  return report;
}
