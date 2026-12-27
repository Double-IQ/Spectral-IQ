import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const ACCESS_TTL = 3600;
const REFRESH_TTL = 60 * 60 * 24 * 30;
const CODE_TTL = 300;
const SCOPE = 'spectraiq';
const pending = new Map();
const codes = new Map();
const attempts = new Map();

const b64 = value => Buffer.from(value).toString('base64url');
const random = (bytes = 32) => randomBytes(bytes).toString('base64url');
const safeEqual = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
};
const html = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

function sign(payload, secret) {
  const body = b64(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + signature;
}

function verify(token, secret, expected) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) return null;
  const actual = createHmac('sha256', secret).update(body).digest();
  let supplied;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== supplied.length || !timingSafeEqual(actual, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp <= Date.now() / 1000 || payload.iat > Date.now() / 1000 + 30) return null;
    if (expected && payload[expected.key] !== expected.value) return null;
    return payload;
  } catch { return null; }
}

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function atomicJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + random(8) + '.tmp';
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await rename(temporary, path);
}

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function errorRedirect(res, redirectUri, state, issuer, error) {
  const target = new URL(redirectUri);
  target.searchParams.set('error', error);
  if (state) target.searchParams.set('state', state);
  target.searchParams.set('iss', issuer);
  res.writeHead(302, { location: target.toString(), 'cache-control': 'no-store' });
  res.end();
}

async function readForm(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 32768) throw new Error('Request too large');
  }
  return new URLSearchParams(raw);
}

async function loadChatGptClient(clientId) {
  let url;
  try { url = new URL(clientId); } catch { throw new Error('Unsupported OAuth client.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'chatgpt.com' || url.username || url.password || url.port ||
      !/^\/oauth\/(?:client\.json|[A-Za-z0-9_-]+\/client\.json)$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('Only the official ChatGPT OAuth client is accepted.');
  }
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error('Could not validate the ChatGPT client metadata.');
  const metadata = await response.json();
  if (!Array.isArray(metadata.redirect_uris) || metadata.redirect_uris.length < 1 || metadata.redirect_uris.length > 5) {
    throw new Error('ChatGPT client metadata has no valid redirect URIs.');
  }
  const redirects = metadata.redirect_uris.filter(uri => {
    try {
      const parsed = new URL(uri);
      return parsed.protocol === 'https:' && parsed.hostname === 'chatgpt.com' && !parsed.username && !parsed.password;
    } catch { return false; }
  });
  if (!redirects.length) throw new Error('ChatGPT redirect URI is not allowed.');
  const methods = metadata.token_endpoint_auth_methods_supported || [metadata.token_endpoint_auth_method || 'none'];
  if (!methods.includes('none')) throw new Error('ChatGPT public-client token exchange is not supported by this server.');
  return { redirects, name: typeof metadata.client_name === 'string' ? metadata.client_name.slice(0, 100) : 'ChatGPT' };
}

export function createOAuthHandler({ publicUrl, ownerSecret, dataDir }) {
  if (!publicUrl || !ownerSecret || ownerSecret.length < 32) throw new Error('OAuth requires the public HTTPS URL and the existing owner secret.');
  const origin = new URL(publicUrl);
  if (origin.protocol !== 'https:') throw new Error('SPECTRAIQ_PUBLIC_URL must use HTTPS for OAuth.');
  const issuer = origin.origin;
  const resource = issuer + '/mcp';
  const secret = createHmac('sha256', ownerSecret).update('spectraiq-oauth-v1').digest();
  const refreshPath = join(dataDir, 'oauth-refresh.json');

  return async function handleOAuth(req, res, url) {
    const path = url.pathname;
    if (req.method === 'GET' && path === '/.well-known/oauth-protected-resource') {
      send(res, 200, { resource, authorization_servers: [issuer], scopes_supported: [SCOPE] });
      return true;
    }
    if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server') {
      send(res, 200, {
        issuer,
        authorization_response_iss_parameter_supported: true,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        client_id_metadata_document_supported: true,
        token_endpoint_auth_methods_supported: ['none'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: [SCOPE]
      });
      return true;
    }
    if (req.method === 'GET' && path === '/authorize') {
      const params = url.searchParams;
      const clientId = params.get('client_id') || '';
      const redirectUri = params.get('redirect_uri') || '';
      const state = params.get('state') || '';
      const challenge = params.get('code_challenge') || '';
      if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' ||
          !/^[A-Za-z0-9_-]{43}$/.test(challenge) || params.get('resource') !== resource ||
          !state || state.length > 512 || !clientId || !redirectUri) {
        send(res, 400, { error: 'invalid_request' });
        return true;
      }
      try {
        const client = await loadChatGptClient(clientId);
        if (!client.redirects.includes(redirectUri)) throw new Error('Redirect URI mismatch.');
        const nonce = random(24);
        pending.set(nonce, { clientId, redirectUri, state, challenge, resource, clientName: client.name, created: Date.now() });
        for (const [key, value] of pending) if (Date.now() - value.created > CODE_TTL * 1000) pending.delete(key);
        const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect SpectraIQ</title><style>body{font:16px system-ui;max-width:440px;margin:12vh auto;padding:24px;color:#17202a}input{box-sizing:border-box;width:100%;padding:12px;margin:8px 0 16px}button{padding:12px 18px;background:#17202a;color:white;border:0;border-radius:6px}small{color:#52616b}</style><h1>Connect SpectraIQ</h1><p>${html(client.name)} is requesting access to your SpectraIQ browser-verification tools.</p><p>This grants ChatGPT access to start checks and interact with a paused browser challenge. Checks only run when you explicitly ask.</p><form method="post" action="/authorize"><input type="hidden" name="nonce" value="${nonce}"><label>Owner access token<input type="password" name="owner_secret" autocomplete="current-password" required></label><label><input type="checkbox" name="approve" value="yes" required> Allow this ChatGPT connection</label><p><button type="submit">Authorize ChatGPT</button></p><small>Use the existing SpectraIQ owner token. No GitHub sign-in or separate account is required.</small></form></html>`;
        send(res, 200, page, 'text/html; charset=utf-8', {
          'set-cookie': 'spectraiq_oauth=' + nonce + '; HttpOnly; Secure; SameSite=Lax; Path=/authorize; Max-Age=300',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
          'referrer-policy': 'no-referrer'
        });
      } catch {
        send(res, 400, { error: 'invalid_client' });
      }
      return true;
    }
    if (req.method === 'POST' && path === '/authorize') {
      let form;
      try { form = await readForm(req); } catch { send(res, 413, { error: 'invalid_request' }); return true; }
      const nonce = form.get('nonce') || '';
      const cookie = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('spectraiq_oauth='))?.slice(15) || '';
      const transaction = pending.get(nonce);
      pending.delete(nonce);
      if (!transaction || !safeEqual(cookie, nonce) || Date.now() - transaction.created > CODE_TTL * 1000) {
        send(res, 400, 'Authorization session expired. Restart the connection.', 'text/plain; charset=utf-8');
        return true;
      }
      const now = Date.now();
      const ip = req.socket.remoteAddress || 'unknown';
      const rate = attempts.get(ip) || { count: 0, until: now + 60000 };
      if (now > rate.until) { rate.count = 0; rate.until = now + 60000; }
      rate.count++;
      attempts.set(ip, rate);
      if (rate.count > 10 || !safeEqual(form.get('owner_secret') || '', ownerSecret) || form.get('approve') !== 'yes') {
        send(res, 401, 'Owner authorization failed. Return to ChatGPT and try again.', 'text/plain; charset=utf-8');
        return true;
      }
      const code = random(32);
      codes.set(code, { ...transaction, created: now });
      res.writeHead(302, { location: transaction.redirectUri + (transaction.redirectUri.includes('?') ? '&' : '?') +
        new URLSearchParams({ code, state: transaction.state, iss: issuer }).toString(), 'cache-control': 'no-store',
        'set-cookie': 'spectraiq_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/authorize; Max-Age=0' });
      res.end();
      return true;
    }
    if (req.method === 'POST' && path === '/token') {
      let form;
      try { form = await readForm(req); } catch { send(res, 413, { error: 'invalid_request' }); return true; }
      const grant = form.get('grant_type');
      const now = Math.floor(Date.now() / 1000);
      if (grant === 'authorization_code') {
        const code = form.get('code') || '';
        const record = codes.get(code);
        codes.delete(code);
        const verifier = form.get('code_verifier') || '';
        const challenge = b64(createHmac('sha256', '').update(verifier).digest()); // replaced below with SHA-256
        const actualChallenge = createHashChallenge(verifier);
        if (!record || Date.now() - record.created > CODE_TTL * 1000 || form.get('client_id') !== record.clientId ||
            form.get('redirect_uri') !== record.redirectUri || form.get('resource') !== resource ||
            !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || actualChallenge !== record.challenge) {
          send(res, 400, { error: 'invalid_grant' });
          return true;
        }
        const access = sign({ iss: issuer, aud: resource, sub: 'spectraiq-owner', scope: SCOPE, typ: 'access',
          iat: now, exp: now + ACCESS_TTL, jti: random(16) }, secret);
        const refreshJti = random(16);
        const refresh = sign({ iss: issuer, aud: resource, sub: 'spectraiq-owner', scope: SCOPE, typ: 'refresh',
          iat: now, exp: now + REFRESH_TTL, jti: refreshJti }, secret);
        send(res, 200, { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE });
        return true;
      }
      if (grant === 'refresh_token') {
        const payload = verify(form.get('refresh_token'), secret, { key: 'typ', value: 'refresh' });
        if (!payload || payload.iss !== issuer || payload.aud !== resource || form.get('resource') !== resource) {
          send(res, 400, { error: 'invalid_grant' });
          return true;
        }
        const used = await readJson(refreshPath, []);
        if (used.includes(payload.jti)) { send(res, 400, { error: 'invalid_grant' }); return true; }
        used.push(payload.jti);
        await atomicJson(refreshPath, used.slice(-5000));
        const access = sign({ iss: issuer, aud: resource, sub: payload.sub, scope: SCOPE, typ: 'access',
          iat: now, exp: now + ACCESS_TTL, jti: random(16) }, secret);
        const refresh = sign({ iss: issuer, aud: resource, sub: payload.sub, scope: SCOPE, typ: 'refresh',
          iat: now, exp: now + REFRESH_TTL, jti: random(16) }, secret);
        send(res, 200, { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE });
        return true;
      }
      send(res, 400, { error: 'unsupported_grant_type' });
      return true;
    }
    return false;
  };
}

function createHashChallenge(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function verifyOAuthAccessToken(token, { publicUrl, ownerSecret }) {
  if (!publicUrl || !ownerSecret) return false;
  const issuer = new URL(publicUrl).origin;
  const resource = issuer + '/mcp';
  const secret = createHmac('sha256', ownerSecret).update('spectraiq-oauth-v1').digest();
  const payload = verify(token, secret, { key: 'typ', value: 'access' });
  return Boolean(payload && payload.iss === issuer && payload.aud === resource && payload.scope === SCOPE);
}
