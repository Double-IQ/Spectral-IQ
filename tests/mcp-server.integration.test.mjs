import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const serverPath = fileURLToPath(new URL('../src/mcp-server.mjs', import.meta.url));

test('MCP server advertises on-demand tools and the GaugeIQ profile', async () => {
  const client = new Client({ name: 'spectraiq-test-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === 'string'))
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name).sort();
    assert.deepEqual(names, [
      'get_intervention_screenshot',
      'get_run_report',
      'get_run_screenshot',
      'get_run_status',
      'list_profiles',
      'list_run_evidence',
      'interact_with_intervention',
      'resume_after_intervention',
      'start_verification'
    ]);

    const result = await client.callTool({ name: 'list_profiles', arguments: {} });
    assert.notEqual(result.isError, true);
    const payload = JSON.parse(result.content[0].text);
    const gaugeiq = payload.profiles.find(profile => profile.id === 'gaugeiq');
    assert.ok(gaugeiq, 'GaugeIQ profile should be registered');
    assert.ok(gaugeiq.checks.length > 0, 'GaugeIQ profile should expose configured checks');
  } finally {
    await client.close();
  }
});
