import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const root = process.cwd();
const documents = [
  'README.md',
  'QUICKSTART.md',
  'MCP-TOOL.md',
  'MOTION-VERIFICATION.md',
  'ROADMAP.md',
  'CONTRIBUTING.md'
];

let failures = 0;
for (const document of documents) {
  const source = await readFile(resolve(root, document), 'utf8');
  const links = [...source.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)];
  for (const [, rawTarget] of links) {
    const target = rawTarget.trim().split(/\s+/)[0];
    if (!target || /^(?:https?:|mailto:|#)/i.test(target)) continue;
    const filePath = target.split('#')[0];
    if (!filePath) continue;
    try {
      await access(resolve(root, dirname(document), decodeURIComponent(filePath)));
    } catch {
      failures += 1;
      process.stderr.write(`Broken documentation link: ${document} -> ${target}\n`);
    }
  }
}
if (failures) process.exitCode = 1;
else process.stdout.write(`Documentation links OK (${documents.length} files checked).\n`);
