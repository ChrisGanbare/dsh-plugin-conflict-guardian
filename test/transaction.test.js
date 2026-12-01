import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, chmod, symlink, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTransactionEngine, openFileJournal } from '../src/transaction/index.js';

const profile='test';
const A={id:'a',pkg:'@local/a',version:'1.2.3'},B={id:'b',pkg:'@local/b',version:'2.0.1'};
const s={profile,target:A,peer:B,rule:'command',resource:'cli:/ui help'};
const prior={override:'inherit',saved:true,running:true}, off={override:'disabled',saved:false,running:false};
const policy={mode:'apply',allowActions:['disable','restore'].map(action=>({...s,action}))};
const clone=structuredClone;
function fixture(opt={}){
  const db=new Map(), receipt=new Map(); let lock=Promise.resolve(),revision=1,owner=null,storageFault=null;
  const x={state:clone(prior),activeConflict:true,source:'host-verified',protected:false,dependents:[],config:clone(policy),complete:true,writes:0,undoCount:0,fail:null,ownership:'known'};
  x.edit=(newState)=>{revision++;owner='user';x.state=newState;};
  const journal=opt.journal??{profile,list:async()=>clone([...db.values()]),async put(r,seq){
    if(storageFault===r.phase) throw new Error('simulated journal outage');
    assert.equal(db.get(r.id)?.seq??-1,seq);db.set(r.id,clone(r));
  }};
  const lease={readPolicy:async()=>x.config,
    async snapshot({simulate}) {return {profile,revision:String(revision),complete:x.complete,entries:[{identity:A,protected:x.protected,core:false,guardian:false,management:false,writable:true,state:clone(x.state),reverseDependents:x.dependents}, {identity:B,state:clone(prior)}],simulated:!!simulate,safeToRestore:!x.activeConflict,findings:x.activeConflict?[{...s,source:x.source,severity:'blocker',definite:true}]:[]};},
    async change({expectedRevision,expectedOwner,from,to,id,action}){
      if(expectedRevision!==String(revision) || expectedOwner!==owner || x.protected || (action==='disable' && x.dependents.length) || !x.config.allowActions.some(a=>a.action===action)) return 'denied';
      if(x.fail==='beforeApply') return 'rejected';
      assert.deepEqual(from,x.state);const prevOwner=owner;x.writes++;owner=id;x.state=clone(to);revision++;
      receipt.set(id,{prevOwner,original:clone(from),undone:false});
      if(x.fail==='override'){x.state.running=from.running;return 'overridden';}
      if(x.fail==='throw')throw Error('after commit');
      if(x.fail==='user'){x.edit(clone(prior));return 'unknown';}
      return 'applied';
    },
    async inspectMutation({id}){if(x.ownership==='unknown')return {kind:'unknown'};
      const rec=receipt.get(id);return {kind:!rec?'never':rec.undone?'undone':owner===id?'owned':'other',generation:String(revision),current:clone(x.state)};},
    async undo({id,expectedOwner,expectedRevision,expectedGeneration,to}){if(owner!==id || expectedOwner!==id || expectedRevision!==String(revision) || expectedGeneration!==String(revision) || x.protected || x.dependents.length)return 'denied';
      const rec=receipt.get(id);assert.deepEqual(to,rec.original);x.state=clone(to);owner=rec.prevOwner;rec.undone=true;revision++;x.undoCount++;return 'applied';}
  };
  const host={protocol:'guardian-conditional-v1',async withProfileLease(p,fn){assert.equal(p,profile);const task=lock.then(()=>fn(lease));lock=task.catch(()=>{});return task;}};
  const fresh=()=>createTransactionEngine({host,journal,validateConfig:raw=>raw});
  return {x,engine:fresh(),fresh,host,journal,db,fault:phase=>{storageFault=phase;}};
}

test('isolate only on host evidence; exact original override and independent restore grant',async()=>{
  const {x,engine}=fixture();const r=await engine.disable(s);assert.equal(r.phase,'isolated');assert.deepEqual(r.before,prior);assert.deepEqual(x.state,off);
  await assert.rejects(engine.restore(r.id,profile),/RESTORE_NOT_SAFE/);x.activeConflict=false;
  x.config.allowActions=x.config.allowActions.filter(x=>x.action==='disable');await assert.rejects(engine.restore(r.id,profile),/NOT_AUTHORIZED/);
  x.config=clone(policy);const rr=await engine.restore(r.id,profile);assert.equal(rr.phase,'restored');assert.deepEqual(x.state,prior);
  assert.deepEqual(rr.events.map(e=>e.phase),['prepared','isolated','restoring','restored']);
});
test('forged or incomplete findings, report mode, wrong rule/peer/target and permissions do not write even a backup',async()=>{
  for(const mutate of [({x})=>x.source='plugin',({x})=>x.complete=false,({x})=>x.activeConflict=false,({x})=>x.protected=true,({x})=>x.dependents=['another'],({x})=>x.config.mode='report',({x})=>x.config.allowActions[0].target.version='99',({x})=>x.config.allowActions[0].peer.id='not-b',({x})=>x.config.allowActions[0].rule='other',({x})=>x.config.allowActions[0].resource='*']){
    const f=fixture();mutate(f);await assert.rejects(f.engine.disable(s));assert.equal(f.x.writes,0);assert.equal(f.db.size,0);
  }
  const f=fixture(); await assert.rejects(f.engine.disable({...s,findings:[{source:'host-verified'}]}),/INVALID_SELECTOR/);
  await assert.rejects(createTransactionEngine({host:{},journal:f.journal}).disable(s),/UNSUPPORTED_HOST/);
});
test('failed/partial apply is compensated; ambiguous ownership freezes without clobbering users',async()=>{
  for(const failure of ['beforeApply','throw','override','user']){
    const {engine,x}=fixture();x.fail=failure;const r=await engine.disable(s);
    assert.equal(r.phase,failure==='user'?'manual':'rolledBack');assert.deepEqual(x.state,prior);
    assert.equal(x.undoCount,['throw','override'].includes(failure)?1:0);
    if(r.phase==='manual')await assert.rejects(engine.disable(s),/BUSY/);
  }
});
test('no host change before durable backup; restart compensates ambiguous commit, idempotently',async()=>{
  const f=fixture();f.fault('prepared');await assert.rejects(f.engine.disable(s));assert.equal(f.x.writes,0);
  f.fault('isolated');await assert.rejects(f.engine.disable(s));const [r]=await f.engine.history(profile);assert.equal(r.phase,'prepared');assert.deepEqual(f.x.state,off);
  f.fault(null);const e=f.fresh();const done=await e.recover(r.id,profile);assert.equal(done.phase,'rolledBack');assert.deepEqual(f.x.state,prior);
  assert.deepEqual(await e.recover(r.id,profile),done);assert.equal(f.x.undoCount,1);
});
test('restart during restore restores quarantine ownership; subsequent restore is safe',async()=>{
  const f=fixture(),r=await f.engine.disable(s);f.x.activeConflict=false;f.fault('restored');await assert.rejects(f.engine.restore(r.id,profile));
  assert.deepEqual(f.x.state,prior);f.fault(null);assert.equal((await f.fresh().recover(r.id,profile)).phase,'isolated');assert.deepEqual(f.x.state,off);
  assert.equal((await f.engine.restore(r.id,profile)).phase,'restored');
});
test('two engine instances serialize, same-value user edit invalidates isolation ownership',async()=>{
  const f=fixture();const result=await Promise.allSettled([f.engine.disable(s),f.fresh().disable(s)]);
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.x.writes,1);const [r]=await f.engine.history(profile);
  f.x.edit(clone(off));f.x.activeConflict=false;await assert.rejects(f.engine.restore(r.id,profile),/NOT_OWNED/);assert.equal(f.x.writes,1);
});
test('recovery refuses revoked permission and refuses changes to newly protected targets',async()=>{
  const f=fixture();f.fault('isolated');await assert.rejects(f.engine.disable(s));const [r]=await f.engine.history(profile);
  f.fault(null);f.x.config.mode='report';await assert.rejects(f.fresh().recover(r.id,profile),/NOT_AUTHORIZED/);assert.equal(f.x.undoCount,0);
  f.x.config.mode='apply';f.x.protected=true;assert.equal((await f.fresh().recover(r.id,profile)).phase,'manual');assert.equal(f.x.undoCount,0);
});
test('recovery after durable undo and journal failure never repeats the undo',async()=>{
  const f=fixture();f.x.fail='throw';f.fault('rolledBack');await assert.rejects(f.engine.disable(s));const [r]=await f.engine.history(profile);assert.equal(r.phase,'undoDisable');assert.equal(f.x.undoCount,1);
  f.fault(null);assert.equal((await f.fresh().recover(r.id,profile)).phase,'rolledBack');assert.equal(f.x.undoCount,1);
});
test('Windows file journal refuses without probing the supplied path',{skip:process.platform!=='win32'},async()=>{
  await assert.rejects(openFileJournal('Z:\\must-never-be-opened',profile),/UNSUPPORTED_JOURNAL_PLATFORM/);
});
test('POSIX journal persists backup across reopen and rejects corruption, insecure directory, links',{skip:process.platform==='win32'},async t=>{
  const root=await mkdtemp(join(tmpdir(),'guardian-tx-'));t.after(async()=>{await rm(root,{recursive:true,force:true});});
  const dir=join(root,'journal');await mkdir(dir,{mode:0o700});const journal=await openFileJournal(dir,profile),f=fixture({journal});
  const r=await f.engine.disable(s);assert.deepEqual(await (await openFileJournal(dir,profile)).list(),[r]);const [name]=await readdir(dir);
  assert.deepEqual(JSON.parse(await readFile(join(dir,name),'utf8')).record.before,prior);
  await symlink(dir,join(root,'alias'));await assert.rejects(openFileJournal(join(root,'alias'),profile),/UNSAFE_DIRECTORY/);
  await chmod(dir,0o777);await assert.rejects(journal.list(),/UNSAFE_DIRECTORY/);await chmod(dir,0o700);
  await writeFile(join(dir,name),'{}');await assert.rejects(journal.list(),/JOURNAL_CORRUPT/);
});
