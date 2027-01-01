#!/usr/bin/env node
import { createServer } from 'node:http';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile, stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runVerification } from './runner.mjs';
import { createInterventionViewerHandler } from './intervention-viewer.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PROFILE_DIR = resolve(process.env.SPECTRAIQ_PROFILES_DIR || join(ROOT, 'profiles'));
const DATA_DIR = resolve(process.env.SPECTRAIQ_DATA_DIR || join(ROOT, '.spectraiq'));
const MAX_RUNS = Math.max(1, Number(process.env.SPECTRAIQ_MAX_RUNS || 25));
const runs = new Map();

function safeId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value)) throw new Error('Invalid profile or run ID.');
  return value;
}
function inside(parent, child) { return child === parent || child.startsWith(parent + sep); }

async function loadProfile(id) {
  safeId(id);
  const path = resolve(PROFILE_DIR, id + '.json');
  if (!inside(PROFILE_DIR, path)) throw new Error('Invalid profile path.');
  const config = JSON.parse(await readFile(path, 'utf8'));
  if (!config.baseUrl || !['http:', 'https:'].includes(new URL(config.baseUrl).protocol)) throw new Error('Profile must define an HTTP(S) baseUrl.');
  if (!Array.isArray(config.checks) || !config.checks.length) throw new Error('Profile has no checks.');
  return { id, config };
}
async function listProfiles() {
  await mkdir(PROFILE_DIR, { recursive: true });
  const names = (await readdir(PROFILE_DIR)).filter(name => name.endsWith('.json')).sort();
  const profiles = [];
  for (const name of names) {
    const id = basename(name, '.json');
    try {
      const { config } = await loadProfile(id);
      profiles.push({ id, name: config.name || id, target: new URL(config.baseUrl).origin,
        checks: config.checks.map(c => ({ name: c.name || c.type, type: c.type })) });
    } catch (error) { profiles.push({ id, invalid: true, error: error.message }); }
  }
  return profiles;
}
function trimRun(run) {
  return { runId: run.id, profile: run.profile, status: run.status, startedAt: run.startedAt,
    finishedAt: run.finishedAt || null, result: run.result || null, summary: run.summary || null,
    error: run.error || null,
    intervention: run.intervention ? { provider: run.intervention.provider, reason: run.intervention.reason,
      url: run.intervention.url, detectedAt: run.intervention.detectedAt, requestedAt: run.intervention.requestedAt,
      expiresAt: run.intervention.expiresAt,
      viewerUrl: process.env.SPECTRAIQ_PUBLIC_URL && run.intervention.viewerToken
        ? process.env.SPECTRAIQ_PUBLIC_URL.replace(/\/+$/, '') + '/intervention/' + run.id + '#' + run.intervention.viewerToken : null } : null };
}
function getRun(id) {
  const run = runs.get(id);
  if (!run) throw new Error('Run not found in this server session.');
  return run;
}
function pruneRuns() {
  const done = [...runs.values()].filter(r => !['running','intervention_preparing','intervention_required'].includes(r.status))
    .sort((a,b) => b.startedAt.localeCompare(a.startedAt));
  for (const r of done.slice(MAX_RUNS)) runs.delete(r.id);
}
async function startRun(profileId, checkNames) {
  if ([...runs.values()].some(r => ['running','intervention_preparing','intervention_required'].includes(r.status))) throw new Error('A verification is already running.');
  const { config } = await loadProfile(profileId);
  const selected = Array.isArray(checkNames) && checkNames.length ? config.checks.filter(c => checkNames.includes(c.name)) : config.checks;
  if (!selected.length || (checkNames?.length && selected.length !== new Set(checkNames).size)) throw new Error('One or more selected checks were not found.');
  const id = randomUUID(), runDir = join(DATA_DIR, 'runs', id), evidenceDir = join(runDir, 'evidence');
  await mkdir(runDir, { recursive: true });
  const configPath = join(runDir, 'profile.json');
  await writeFile(configPath, JSON.stringify({ ...config, checks: selected }, null, 2));
  const record = { id, profile: profileId, status: 'running', startedAt: new Date().toISOString(), runDir, evidenceDir };
  runs.set(id, record); pruneRuns();
  record.promise = runVerification({ configPath, outputDir: evidenceDir, runId: id, onIntervention: async challenge => {
    record.status = 'intervention_preparing';
    const timeoutMs = Number(config.interventionTimeoutMs) > 0 ? Number(config.interventionTimeoutMs) : 600000;
    record.intervention = { ...challenge, page: challenge.page, viewerToken: randomBytes(32).toString('base64url'),
      requestedAt: new Date().toISOString(), expiresAt: new Date(Date.now()+timeoutMs).toISOString() };
    try { await writeFile(join(evidenceDir,'human-intervention.png'), await challenge.page.screenshot({ fullPage:false })); } catch {}
    await new Promise((resolve,reject) => {
      const timer = setTimeout(() => { record.intervention = null; record.status='running'; reject(new Error('Human intervention timed out.')); }, timeoutMs);
      timer.unref?.(); record.intervention.resolve = () => { clearTimeout(timer); resolve(); }; record.status='intervention_required';
    });
    record.intervention = null; record.status='running';
  }}).then(report => {
    record.status='completed'; record.finishedAt=new Date().toISOString(); record.result=report.result; record.summary=report.summary;
  }).catch(error => { record.status='error'; record.finishedAt=new Date().toISOString(); record.error=error.message; });
  return trimRun(record);
}
async function getReport(id) {
  const run=getRun(id);
  if (['running','intervention_preparing','intervention_required'].includes(run.status)) throw new Error('Verification is still running or waiting for intervention.');
  if (run.status==='error') return { run:trimRun(run), error:run.error };
  const r=JSON.parse(await readFile(join(run.evidenceDir,'report.json'),'utf8'));
  return { run:trimRun(run), report:{ product:r.product,version:r.version,name:r.name,target:r.target,
    startedAt:r.startedAt,finishedAt:r.finishedAt,result:r.result,summary:r.summary,navigation:r.navigation,
    checks:r.checks,diagnostics:{ consoleErrors:r.diagnostics?.consoleErrors?.length||0,
    pageErrors:r.diagnostics?.pageErrors?.length||0,failedRequests:r.diagnostics?.failedRequests?.length||0,
    badResponses:r.diagnostics?.badResponses?.length||0 } } };
}
async function listEvidence(dir,prefix='') {
  const entries=await readdir(dir,{withFileTypes:true}), out=[];
  for(const e of entries){const rel=prefix?prefix+'/'+e.name:e.name, p=join(dir,e.name);
    if(e.isDirectory()) out.push(...await listEvidence(p,rel)); else out.push({name:rel,bytes:(await stat(p)).size});}
  return out;
}
async function screenshot(id,name) {
  const run=getRun(id);
  if(run.status!=='completed') throw new Error('Evidence is available after completion.');
  if(typeof name!=='string'||!name.toLowerCase().endsWith('.png')||!/^[a-zA-Z0-9_./-]+$/.test(name)||name.split('/').includes('..')) throw new Error('Invalid PNG evidence filename.');
  const path=resolve(run.evidenceDir,name);
  if(!inside(run.evidenceDir,path)) throw new Error('Evidence path is outside the run directory.');
  return readFile(path);
}
const interventionHandler=createInterventionViewerHandler({getRun,rootDir:ROOT});
const ownerToken=process.env.SPECTRAIQ_OWNER_TOKEN||process.env.SPECTRAIQ_MCP_TOKEN||'';
function authorized(req) {
  const value=(req.headers.authorization||'').replace(/^Bearer\s+/i,'').trim();
  if(!ownerToken||!value) return false;
  const a=Buffer.from(ownerToken), b=Buffer.from(value);
  return a.length===b.length&&timingSafeEqual(a,b);
}
async function body(req) {
  let data=''; for await(const chunk of req){data+=chunk;if(data.length>1024*1024) throw new Error('Request body exceeds 1 MB.');}
  return data?JSON.parse(data):{};
}
function json(res,status,data) {
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(JSON.stringify(data));
}
async function route(req,res,url) {
  if(url.pathname.startsWith('/intervention/')) { if(await interventionHandler(req,res,url)) return; }
  if(req.method==='GET'&&url.pathname==='/health') return json(res,200,{status:'ok',service:'spectraiq'});
  if(req.method==='GET'&&url.pathname==='/') {
    const html=await readFile(join(ROOT,'public','index.html'));
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
    return res.end(html);
  }
  if(!url.pathname.startsWith('/api/')) return json(res,404,{error:'Not found'});
  if(!authorized(req)) return json(res,401,{error:'Owner authentication required.'});
  try {
    if(req.method==='GET'&&url.pathname==='/api/profiles') return json(res,200,{profiles:await listProfiles()});
    if(req.method==='POST'&&url.pathname==='/api/runs') { const input=await body(req); return json(res,202,await startRun(input.profile,input.check_names)); }
    const status=url.pathname.match(/^\/api\/runs\/([0-9a-f-]{36})$/i);
    if(req.method==='GET'&&status) return json(res,200,trimRun(getRun(status[1])));
    const report=url.pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/report$/i);
    if(req.method==='GET'&&report) return json(res,200,await getReport(report[1]));
    const evidence=url.pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/evidence$/i);
    if(req.method==='GET'&&evidence) { const run=getRun(evidence[1]); if(run.status!=='completed') throw new Error('Evidence is available after completion.'); return json(res,200,{files:await listEvidence(run.evidenceDir)}); }
    const image=url.pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/screenshot$/i);
    if(req.method==='GET'&&image) { const data=await screenshot(image[1],url.searchParams.get('file')); res.writeHead(200,{'content-type':'image/png','cache-control':'no-store','x-content-type-options':'nosniff'}); return res.end(data); }
    return json(res,404,{error:'API route not found'});
  } catch(error) { return json(res,400,{error:error.message}); }
}
const port=Number(process.env.PORT||3333), host=process.env.SPECTRAIQ_HOST||'0.0.0.0';
if(!ownerToken||ownerToken.length<32) throw new Error('Set SPECTRAIQ_OWNER_TOKEN (or legacy SPECTRAIQ_MCP_TOKEN) to a random secret of at least 32 characters.');
createServer((req,res)=>{ route(req,res,new URL(req.url,'http://localhost')).catch(e=>json(res,500,{error:e.message})); })
.listen(port,host,()=>process.stderr.write('SpectraIQ private dashboard listening on '+host+':'+port+'\n'));
