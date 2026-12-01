import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFile,stat,writeFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {validateConfig,check} from '../src/service.js';
import {run} from '../bin/check.js';
import {forConsole} from '../src/report.js';
const fixture=fileURLToPath(new URL('../docs/example-snapshot.json',import.meta.url));
const get=async()=>JSON.parse(await readFile(fixture));
const ident=e=>({id:e.id,pkg:e.pkg,version:e.version});
function capture(){const out=[],err=[];return {out,err,log:s=>out.push(s),error:s=>err.push(s)};}

test('config is strict, bounded, frozen and report-only by default',()=>{
  const c=validateConfig();assert.equal(c.mode,'report');assert.equal(c.scanOnMount,true);assert.equal(c.limits.maxDepth,32);assert.deepEqual(c.allowActions,[]);assert.ok(Object.isFrozen(c.allowActions));
  for(const v of [{mode:'remove'},{limits:{maxEntries:1001}},{limits:{maxDepth:1.5}},{scanOnMount:1},{schemaVersion:2},{ignored:true},{allowActions:[{}]},null]) assert.throws(()=>validateConfig(v),/INVALID_CONFIG/);
});
test('suppress only exact, unexpired two-party non-blockers',async()=>{
  const s=await get(); const [a,b]=s.entries;b.enabled=true;a.displayName=b.displayName='同名';
  const row={profile:s.profile,target:ident(a),peer:ident(b),rule:'name.shared',resource:'同名',reason:'approved for these versions',until:'9999-01-01T00:00:00Z'};
  assert.equal(check(s,{suppressions:[row]}).suppressed,1);
  for(const change of [{scope:'another'},{profile:'another'},{target:{...row.target,version:'2'}},{until:'2000-01-01T00:00:00Z'},{resource:'other'},{rule:'command.exclusive',resource:'note.open'}]) assert.equal(check(s,{suppressions:[{...row,...change}]}).suppressed,0);
  for(const change of [{rule:'*'},{until:'2026-02-30T00:00:00Z'},{resource:' x'},{peer:{...row.peer,id:'a?'}}]) assert.throws(()=>validateConfig({suppressions:[{...row,...change}]}));
});
test('bounded or malformed inventory never yields a complete clean scan',async()=>{
  const s=await get();let r=check(s,{limits:{maxEntries:1}});assert.ok(r.incomplete);assert.ok(r.issues.includes('inventory-limit'));
  s.entries[0].resources.push({kind:'env',key:'A',value:'DO_NOT_LOG'});
  assert.throws(()=>check(s),e=>e.message==='INVALID_SNAPSHOT');
  delete s.entries[0].resources[1].value;
  r=check(s,{limits:{maxResources:1}});assert.ok(r.incomplete);
});
test('enable simulation, text/JSON, exit codes; no changes to snapshot',async()=>{
  const {mtimeMs}=await stat(fixture);const original=await readFile(fixture);
  let io=capture();assert.equal(await run(['--snapshot',fixture],io),0);assert.match(io.out[0],/COMPLETE/);
  io=capture();assert.equal(await run(['--json','--snapshot',fixture,'--enable','beta'],io),1);
  const r=JSON.parse(io.out[0]);assert.equal(r.findings[0].rule,'command.exclusive');assert.equal(r.findings[0].source,'declaration');assert.deepEqual(r.findings[0].subjects,[{entry:'row#1'},{entry:'row#2'}]);
  assert.deepEqual(await readFile(fixture),original);assert.equal((await stat(fixture)).mtimeMs,mtimeMs);
  io=capture();assert.equal(await run(['--enable','missing','--snapshot',fixture],io),2);assert.deepEqual(io.err,['INVALID_INPUT_OR_OPTIONS']);
  io=capture();assert.equal(await run(['--candidate',fileURLToPath(new URL('..',import.meta.url)).replace(/[\\/]$/,'')],io),3);assert.match(io.out[0],/PARTIAL/);
});
test('offline input cannot assert host evidence; enable cannot repair malformed input',async t=>{
 const base=await realpath(tmpdir()),dir=await mkdtemp(join(base,'guardian-service-')); assert.equal(dirname(dir),base);assert.match(basename(dir),/^guardian-service-[a-z0-9]+$/i);t.after(()=>rm(dir,{recursive:true}));
 const p=join(dir,'snapshot.json'),s=await get();for(const e of s.entries){e.resources=[];e.source='host';}s.entries[0].mutex=['beta'];await writeFile(p,JSON.stringify(s));
 let io=capture();assert.equal(await run(['--snapshot',p,'--enable','beta','--json'],io),0);const f=JSON.parse(io.out[0]).findings[0];assert.equal(f.rule,'profile.mutex');assert.equal(f.source,'declaration');assert.equal(f.severity,'warning');
 delete s.entries[1].enabled;await writeFile(p,JSON.stringify(s));io=capture();assert.equal(await run(['--snapshot',p,'--enable','beta'],io),2);assert.deepEqual(io.out,[]);
});
test('default console projection does not disclose labels, paths or custom issues',async()=>{
 const s=await get();s.profile='private-dir';s.issues=['credential-canary'];s.entries[1].enabled=true;
 for(const e of s.entries) e.resources=[{kind:'path',key:'C:/private-dir/credential-canary',exclusive:true,access:'write'}];
 const r=forConsole(check(s),s.entries);assert.doesNotMatch(JSON.stringify(r),/private-dir|credential-canary|demo-alpha/);assert.match(JSON.stringify(r),/path.exclusive/);
});
