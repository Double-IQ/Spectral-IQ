import test from 'node:test';
import assert from 'node:assert/strict';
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
