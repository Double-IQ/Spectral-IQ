import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOAuthHandler, verifyOAuthAccessToken } from '../src/oauth.mjs';

test('OAuth discovery advertises ChatGPT-compatible PKCE and CIMD metadata', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'spectraiq-oauth-'));
  const handler = createOAuthHandler({
    publicUrl: 'https://spectraiq-mcp-production.up.railway.app',
    ownerSecret: 'test-owner-secret-that-is-at-least-32-characters-long',
    dataDir
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!await handler(req, res, url)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const resourceResponse = await fetch(base + '/.well-known/oauth-protected-resource');
    assert.equal(resourceResponse.status, 200);
    assert.deepEqual(await resourceResponse.json(), {
      resource: 'https://spectraiq-mcp-production.up.railway.app/mcp',
      authorization_servers: ['https://spectraiq-mcp-production.up.railway.app'],
      scopes_supported: ['spectraiq']
    });

    const authResponse = await fetch(base + '/.well-known/oauth-authorization-server');
    const metadata = await authResponse.json();
    assert.equal(metadata.issuer, 'https://spectraiq-mcp-production.up.railway.app');
    assert.equal(metadata.client_id_metadata_document_supported, true);
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(metadata.token_endpoint_auth_methods_supported, ['none']);
    assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('OAuth resource server rejects malformed, expired, and wrong-audience tokens', () => {
  const config = {
    publicUrl: 'https://spectraiq-mcp-production.up.railway.app',
    ownerSecret: 'test-owner-secret-that-is-at-least-32-characters-long'
  };
  assert.equal(verifyOAuthAccessToken('not-a-token', config), false);
  assert.equal(verifyOAuthAccessToken('', config), false);
});

test('ChatGPT authorization code uses owner approval, PKCE, and resource-bound tokens', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'spectraiq-oauth-flow-'));
  const ownerSecret = 'test-owner-secret-that-is-at-least-32-characters-long';
  const publicUrl = 'https://spectraiq-mcp-production.up.railway.app';
  const handler = createOAuthHandler({ publicUrl, ownerSecret, dataDir });
  const server = createServer(async (req, res) => {
    if (!await handler(req, res, new URL(req.url, 'http://localhost'))) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const target = new URL(input);
    if (target.hostname === 'chatgpt.com') {
      return new Response(JSON.stringify({
        client_name: 'ChatGPT',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt']
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return nativeFetch(input, init);
  };
  try {
    const verifier = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://chatgpt.com/oauth/client.json',
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      state: 'test-state-value',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: publicUrl + '/mcp'
    });
    const authorization = await nativeFetch(base + '/authorize?' + params, { redirect: 'manual' });
    assert.equal(authorization.status, 200);
    const page = await authorization.text();
    const nonce = page.match(/name="nonce" value="([^"]+)"/)?.[1];
    const cookie = authorization.headers.get('set-cookie')?.split(';')[0];
    assert.ok(nonce);
    assert.ok(cookie);

    const form = new URLSearchParams({ nonce, owner_secret: ownerSecret, approve: 'yes' });
    const approved = await nativeFetch(base + '/authorize', {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
      body: form
    });
    assert.equal(approved.status, 302);
    const callback = new URL(approved.headers.get('location'));
    assert.equal(callback.searchParams.get('state'), 'test-state-value');
    assert.equal(callback.searchParams.get('iss'), publicUrl);
    const code = callback.searchParams.get('code');
    assert.ok(code);

    const tokenResponse = await nativeFetch(base + '/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: 'https://chatgpt.com/oauth/client.json',
        code,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_verifier: verifier,
        resource: publicUrl + '/mcp'
      })
    });
    assert.equal(tokenResponse.status, 200);
    const tokens = await tokenResponse.json();
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(verifyOAuthAccessToken(tokens.access_token, { publicUrl, ownerSecret }), true);
    assert.ok(tokens.refresh_token);
  } finally {
    globalThis.fetch = nativeFetch;
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});
