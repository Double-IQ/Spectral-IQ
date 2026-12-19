#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runVerification } from './runner.mjs';

function readArgs(argv) {
  const args = { config: 'spectraiq.config.json', output: 'spectraiq-report' };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--config' && argv[i + 1]) args.config = argv[++i];
    else if (value === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (value === '--base-url' && argv[i + 1]) args.baseUrl = argv[++i];
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`Unknown or incomplete argument: ${value}`);
  }
  return args;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  if (args.help) {
    console.log('SpectraIQ — evidence-first browser verification\n\nUsage: spectraiq [--config file] [--base-url URL] [--output directory]');
    return;
  }
  const result = await runVerification({
    configPath: resolve(args.config),
    outputDir: resolve(args.output),
    baseUrlOverride: args.baseUrl
  });
  console.log(`\nSpectraIQ: ${result.summary.passed} passed, ${result.summary.failed} failed, ${result.summary.skipped} skipped`);
  console.log(`Evidence: ${resolve(args.output)}`);
  if (result.summary.failed > 0 || result.summary.inconclusive > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(`SpectraIQ could not start: ${error.message}`);
  process.exitCode = 2;
});
