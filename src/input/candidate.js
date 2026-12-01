import path from 'node:path';
import { invalid } from './json.js';
import { localPath, patchSegments, inspect, checkChain, readBoundedJsonFile } from './local.js';
export { readBoundedJsonFile } from './local.js';
export { parseBoundedJson, INPUT_LIMITS } from './json.js';

const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const token = (s,max=256) => typeof s === 'string' && s.length > 0 && s.length <= max && s === s.trim() && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(s);
const name = s => token(s,214) && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(s);
const ver = s => token(s,128) && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(s);
const bad = () => { throw invalid('INPUT_MANIFEST_INVALID'); };
const declarations = new Set(['command','shortcut','config','route','menu','event','emit','hook','path','env','capability']);
function projectResources(ext) {
  if (!obj(ext) || Object.keys(ext).some(k => k !== 'resources') || !Array.isArray(ext.resources) || ext.resources.length > 1024) bad();
  return ext.resources.map(r => {
    if (!obj(r) || !declarations.has(r.kind) || !token(r.key)) bad();
    const result = { kind:r.kind, key:r.key };
    for (const [k,v] of Object.entries(r)) {
      if (k === 'kind' || k === 'key') continue;
      if (['scope','protocol','context'].includes(k) ? token(v) : ['exclusive','terminal'].includes(k) ? typeof v === 'boolean' : k === 'access' ? ['read','write'].includes(v) : k === 'directory' ? r.kind === 'path' && typeof v === 'boolean' : false) result[k] = v;
      else bad();
    }
    return result;
  });
}
function dependencyClaims(m) {
  const result = [];
  const peers = m.peerDependenciesMeta;
  if (peers !== undefined && !obj(peers)) bad();
  for (const group of ['dependencies','optionalDependencies','peerDependencies']) {
    if (!Object.hasOwn(m,group)) continue;
    const deps = m[group]; if (!obj(deps)) bad();
    for (const [pkg,range] of Object.entries(deps)) {
      if (!name(pkg) || typeof range !== 'string' || range.length > 1024 || result.length >= 1024) bad();
      if (group === 'dependencies' && obj(m.optionalDependencies) && Object.hasOwn(m.optionalDependencies,pkg)) continue;
      // Keep numeric range syntax only. Git, registry aliases, URLs and local specs can contain secrets.
      const safe = token(range,128) && !range.includes('://') && /^(?:[\d~^<>=*xX]|v\d)[\da-zA-Z+.*<>=~^| -]*$/.test(range);
      result.push({name:pkg,range:safe ? range : 'unknown',optional:group === 'optionalDependencies' || (group === 'peerDependencies' && peers?.[pkg]?.optional === true)});
    }
  }
  if (obj(m.engines) && Object.hasOwn(m.engines,'dsh')) {
    // The real host, not the candidate manifest, must supply the resolved DSH version.
    const r = m.engines.dsh;
    if (!token(r,128)) bad();
    result.push({name:'@deepseek-ai/dsh',range:/^(?:[\d~^<>=*xX]|v\d)[\da-zA-Z+.*<>=~^| -]*$/.test(r) ? r : 'unknown'});
  }
  return result;
}
async function checkBundle(dir, m) {
  if (!Object.hasOwn(m,'dsh')) return 'missing';
  if (!obj(m.dsh)) return 'invalid';
  if (!Object.hasOwn(m.dsh,'bundle')) return 'missing';
  const b = m.dsh.bundle;
  if (!obj(b) || typeof b.patch !== 'string' || !b.patch) return 'invalid';
  try { await inspect(path.join(dir,...patchSegments(b.patch))); return 'ok'; }
  catch (e) {
    if (e.code === 'INPUT_NOT_FOUND') return 'invalid';
    if (e.code === 'INPUT_PATH_UNSAFE') return 'unsafe';
    throw e;
  }
}
export async function readCandidate(absolutePackageDirectory, limits = {}) {
  const dir = localPath(absolutePackageDirectory), before = await inspect(dir,true);
  const manifest = path.join(dir,'package.json'), fileBefore = await inspect(manifest);
  const m = await readBoundedJsonFile(manifest, limits);
  if (!obj(m) || !name(m.name) || !ver(m.version)) bad();
  const entry = {id:`candidate:${m.name}`,pkg:m.name,version:m.version,enabled:true,candidate:true,source:'declaration',bundle:await checkBundle(dir,m),deps:dependencyClaims(m)};
  if (Object.hasOwn(m,'conflictGuardian')) entry.resources = projectResources(m.conflictGuardian);
  checkChain(fileBefore, await inspect(manifest));
  checkChain(before, await inspect(dir,true), true);
  return entry;
}
