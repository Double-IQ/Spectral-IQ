import { chromium } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const now = () => new Date().toISOString();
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

async function executeCheck(page, check, config) {
  const timeout = check.timeoutMs ?? config.timeoutMs;
  switch (check.type) {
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
      if (check.then) return executeCheck(page, check.then, config);
      return { clicked: check.selector };
    }
    case 'fill': {
      await page.locator(check.selector).first().fill(String(check.value ?? ''), { timeout });
      return { filled: check.selector };
    }
    case 'wait': {
      await page.waitForTimeout(Math.min(Number(check.ms ?? 500), 10000));
      return { waitedMs: Math.min(Number(check.ms ?? 500), 10000) };
    }
    case 'screenshot': {
      return { screenshotRequested: true };
    }
    default:
      throw new Error(`Unsupported check type: ${check.type}`);
  }
}

export async function runVerification({ configPath, outputDir, baseUrlOverride }) {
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
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push({ message: message.text().slice(0, 1000) });
  });
  page.on('pageerror', error => pageErrors.push({ message: error.message.slice(0, 1000) }));
  page.on('requestfailed', request => {
    const failure = request.failure();
    failedRequests.push({ method: request.method(), url: redactUrl(request.url()), error: failure?.errorText ?? 'Request failed' });
  });
  page.on('response', response => {
    if (response.status() >= 400) badResponses.push({ status: response.status(), url: redactUrl(response.url()) });
  });

  const report = {
    product: 'SpectraIQ',
    version: '0.1.0',
    name: config.name ?? 'Unnamed application',
    target: redactUrl(config.baseUrl),
    startedAt: now(),
    checks: [],
    browser: { name: 'Chromium', version: browser.version() },
    diagnostics: { consoleErrors, pageErrors, failedRequests, badResponses }
  };

  try {
    const response = await page.goto(config.baseUrl, { waitUntil: 'domcontentloaded' });
    report.navigation = { status: response?.status() ?? null, url: redactUrl(page.url()) };
    if (!response || response.status() >= 400) {
      report.checks.push({ name: 'Initial page navigation', type: 'navigation', status: 'failed', error: `Navigation returned HTTP ${response?.status() ?? 'no response'}` });
    } else {
      report.checks.push({ name: 'Initial page navigation', type: 'navigation', status: 'passed', details: { status: response.status() } });
    }

    for (let index = 0; index < config.checks.length; index += 1) {
      const check = config.checks[index];
      const item = { name: check.name ?? `${check.type} check ${index + 1}`, type: check.type, status: 'passed', startedAt: now() };
      try {
        item.details = await executeCheck(page, check, config);
      } catch (error) {
        item.status = 'failed';
        item.error = error.message;
      }
      item.finishedAt = now();
      report.checks.push(item);
      if (item.status === 'failed' && config.capture.onFailure !== false) {
        const shot = join(outputDir, `${String(index + 1).padStart(2, '0')}-${safeName(item.name)}-failure.png`);
        try { await page.screenshot({ path: shot, fullPage: config.capture.fullPage !== false, animations: 'disabled' }); item.screenshot = shot; } catch (error) { item.screenshotError = error.message; }
      }
    }

    if (config.capture.onSuccess !== false) {
      const shot = join(outputDir, 'final-page.png');
      await page.screenshot({ path: shot, fullPage: config.capture.fullPage !== false, animations: 'disabled' }).catch(error => { report.finalScreenshotError = error.message; });
      if (!report.finalScreenshotError) report.finalScreenshot = shot;
    }

    if (config.failOnConsoleError && consoleErrors.length) {
      report.checks.push({ name: 'Browser console', type: 'diagnostic', status: 'failed', error: `${consoleErrors.length} console error(s) detected.` });
    }
    if (config.failOnPageError !== false && pageErrors.length) {
      report.checks.push({ name: 'Uncaught browser errors', type: 'diagnostic', status: 'failed', error: `${pageErrors.length} uncaught page error(s) detected.` });
    }
    if (config.failOnBadResponse && badResponses.some(item => !((config.ignoreHTTPStatus ?? []).includes(item.status)))) {
      report.checks.push({ name: 'HTTP responses', type: 'diagnostic', status: 'failed', error: `${badResponses.length} HTTP error response(s) detected.` });
    }
  } finally {
    await context.close();
    await browser.close();
  }

  report.finishedAt = now();
  report.summary = {
    total: report.checks.length,
    passed: report.checks.filter(item => item.status === 'passed').length,
    failed: report.checks.filter(item => item.status === 'failed').length,
    skipped: report.checks.filter(item => item.status === 'skipped').length
  };
  report.result = report.summary.failed === 0 ? 'passed' : 'failed';
  await writeFile(join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(outputDir, 'report.md'), [
    '# SpectraIQ verification report',
    '',
    `- **Application:** ${report.name}`,
    `- **Target:** ${report.target}`,
    `- **Result:** ${report.result.toUpperCase()}`,
    `- **Started:** ${report.startedAt}`,
    `- **Finished:** ${report.finishedAt}`,
    '',
    '## Checks',
    '',
    '| Result | Check | Details |',
    '|---|---|---|',
    ...report.checks.map(item => `| ${item.status.toUpperCase()} | ${item.name.replaceAll('|', '\\|')} | ${(item.error ?? JSON.stringify(item.details ?? {})).replaceAll('|', '\\|')} |`),
    '',
    '## Browser diagnostics',
    '',
    `- Console errors: ${consoleErrors.length}`,
    `- Uncaught page errors: ${pageErrors.length}`,
    `- Failed requests: ${failedRequests.length}`,
    `- HTTP error responses: ${badResponses.length}`,
    '',
    'Screenshots and the full JSON report are included alongside this file.'
  ].join('\n'));
  return report;
}
