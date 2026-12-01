// Independent transaction protocol. This is NOT a binding to the rc.5 SDK.
import { randomUUID } from 'node:crypto';
export { openFileJournal } from './journal.js';
const keys = (v, names) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v,k));
const fail = code => { throw Object.assign(new Error(code), {code}); };
const check = (b, code) => { if (!b) fail(code); };
const text = (s, n=256) => typeof s === 'string' && s.length > 0 && s.length <= n && !/[\u0000-\u001f\u007f]/u.test(s);
const token = s => typeof s === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(s);
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const identity = x => keys(x,['id','pkg','version']) && [x.id,x.pkg,x.version].every(v=>text(v) && !/[*?]/u.test(v));
const same = (a,b) => identity(a) && identity(b) && a.id===b.id && a.pkg===b.pkg && a.version===b.version;
const selectorKeys = ['profile','target','peer','rule','resource'];
const selector = s => keys(s,selectorKeys) && text(s.profile) && identity(s.target) && identity(s.peer) && s.target.id!==s.peer.id && text(s.rule) && text(s.resource,1024);
const matches = (a,b) => a && a.profile===b.profile && same(a.target,b.target) && same(a.peer,b.peer) && a.rule===b.rule && a.resource===b.resource;
const state = b => keys(b,['override','saved','running']) && ['inherit','enabled','disabled'].includes(b.override) && typeof b.saved==='boolean' && typeof b.running==='boolean';
const eqState = (a,b) => state(a) && state(b) && a.override===b.override && a.saved===b.saved && a.running===b.running;
const off = Object.freeze({override:'disabled',saved:false,running:false});
const phases = ['prepared','isolated','restoring','undoDisable','undoRestore','rolledBack','restored','manual'];
const pending = r => ['prepared','restoring','undoDisable','undoRestore','manual'].includes(r.phase);
export function validRecord(r) {
  return keys(r,['v','id','selector','before','baseRevision','restoreOp','phase','seq','events']) && token(r.baseRevision) && r.v===1 && uuid(r.id) && selector(r.selector) && state(r.before) && r.before.saved && r.before.running && r.before.override!=='disabled' && (r.restoreOp===null || uuid(r.restoreOp) && r.restoreOp!==r.id) && phases.includes(r.phase) && Number.isSafeInteger(r.seq) && r.seq>=0 && r.seq<128 && Array.isArray(r.events) && r.events.length===r.seq+1 && r.events.every(e=>keys(e,['phase','at']) && phases.includes(e.phase) && Number.isSafeInteger(e.at) && e.at>=0) && r.events[0].phase==='prepared' && r.events.at(-1).phase===r.phase && (!['restoring','undoRestore','restored'].includes(r.phase) || uuid(r.restoreOp));
}

export function createTransactionEngine({host,journal,validateConfig = async raw => (await import('../service.js')).validateConfig(raw)}={}) {
  // [TODO: 对齐实际 DSH SDK 钩子] Only trusted composition may supply these objects.
  async function locked(profile, body) {
    check(text(profile) && profile===journal?.profile,'PROFILE_MISMATCH');
    check(host?.protocol==='guardian-conditional-v1' && typeof host.withProfileLease==='function','UNSUPPORTED_HOST');
    return host.withProfileLease(profile,async lease=>{
      check(['readPolicy','snapshot','change','inspectMutation','undo'].every(k=>typeof lease?.[k]==='function'),'UNSUPPORTED_HOST');
      const records=await journal.list();
      check(Array.isArray(records) && records.length<=1024 && records.every(r=>validRecord(r) && r.selector.profile===profile) && new Set(records.map(r=>r.id)).size===records.length,'JOURNAL_CORRUPT');
      return body(lease,records);
    });
  }
  async function authorize(l,s,a) {
    const c=await validateConfig(await l.readPolicy());
    check(c?.mode==='apply' && Array.isArray(c.allowActions) && c.allowActions.some(x=>x.action===a && matches(x,s)),'NOT_AUTHORIZED');
  }
  async function save(r,p,extra={}) {
    const next={...r,...extra,phase:p,seq:r.seq+1,events:[...r.events,{phase:p,at:Date.now()}]};
    check(validRecord(next),'HISTORY_LIMIT_OR_INVALID');
    await journal.put(next,r.seq); return next;
  }
  async function snapshot(l,s,action,before) {
    // Adapter attests completeness over all active entries, including shadows and
    // dependency closure; findings are host-recomputed, never request payloads.
    const n=await l.snapshot({selector:s,simulate:action==='restore'?before:null});
    check(n?.profile===s.profile && n.complete===true && token(n.revision) && Array.isArray(n.entries) && Array.isArray(n.findings),'INCOMPLETE_SNAPSHOT');
    const entry=n.entries.filter(x=>x?.identity?.id===s.target.id);
    check(entry.length===1 && same(entry[0].identity,s.target),'IDENTITY_CHANGED');
    const t=entry[0];
    check(t.protected===false && t.core===false && t.guardian===false && t.management===false && t.writable===true && state(t.state),'PROTECTED_OR_UNKNOWN');
    if(action==='disable') {
      const peers=n.entries.filter(x=>x?.identity?.id===s.peer.id);
      check(peers.length===1 && same(peers[0].identity,s.peer) && peers[0].state?.running===true && peers[0].state?.saved===true,'PEER_NOT_ACTIVE');
      check(Array.isArray(t.reverseDependents) && !t.reverseDependents.length,'DEPENDENTS_OR_UNKNOWN');
      check(t.state.saved && t.state.running && t.state.override!=='disabled','NOT_ACTIVE');
      check(n.findings.some(f=>matches(f,s) && f.source==='host-verified' && f.severity==='blocker' && f.definite===true),'NO_TRUSTED_BLOCKER');
    } else {
      check(eqState(t.state,off) && n.simulated===true && n.safeToRestore===true && !n.findings.some(f=>f?.target?.id===s.target.id || f?.peer?.id===s.target.id),'RESTORE_NOT_SAFE');
    }
    return {revision:n.revision,before:{...t.state}};
  }
  const manual = r=>save(r,'manual');
  async function inspect(l,r,action) {
    let result;
    try { result=await l.inspectMutation({id:action==='disable'?r.id:r.restoreOp,selector:r.selector}); } catch { return {kind:'unknown'}; }
    return result || {kind:'unknown'};
  }
  async function abort(l,r,action) {
    const original=action==='disable'?r.before:off;
    const op=action==='disable'?r.id:r.restoreOp;
    const undone=action==='disable'?'rolledBack':'isolated';
    const stage=action==='disable'?'undoDisable':'undoRestore';
    if(r.phase!==stage) r=await save(r,stage);
    let obs=await inspect(l,r,action);
    if(obs.kind==='owned') {
      if(!token(obs.generation)) return manual(r);
      // Rollback is compensation, not a normal restore. Reassess protection and
      // blast radius but do not require the original blocker to have vanished.
      let n;
      try { n=await l.snapshot({selector:r.selector,simulate:null}); } catch { return manual(r); }
      const entries=Array.isArray(n?.entries)?n.entries.filter(t=>t?.identity?.id===r.selector.target.id):[];
      const t=entries[0];
      if(!n || n.profile!==r.selector.profile || n.complete!==true || !token(n.revision) || entries.length!==1 || !same(t.identity,r.selector.target) || t.protected!==false || t.core!==false || t.guardian!==false || t.management!==false || t.writable!==true || !Array.isArray(t.reverseDependents) || t.reverseDependents.length) return manual(r);
      // Atomic undo must restore prior ownership as well as exact original state.
      try { await l.undo({id:op,selector:r.selector,expectedOwner:op,expectedRevision:n.revision,expectedGeneration:obs.generation,to:original}); } catch { /* inspect definitive receipt; never retry an ambiguous write */ }
      obs=await inspect(l,r,action);
    }
    if(['never','undone'].includes(obs.kind) && eqState(obs.current,original)) {
      if(action==='restore') {
        const old=await inspect(l,r,'disable');
        if(old.kind!=='owned' || !token(old.generation) || !eqState(old.current,off)) return manual(r);
      }
      return save(r,undone);
    }
    return manual(r);
  }
  async function perform(l,r,action,rev) {
    const id=action==='disable'?r.id:r.restoreOp;
    const to=action==='disable'?off:r.before;
    let outcome;
    try { outcome=await l.change({id,selector:r.selector,action,expectedRevision:rev,expectedOwner:action==='disable'?null:r.id,from:action==='disable'?r.before:off,to}); } catch { /* durable prepared record covers exceptions after commit */ }
    const obs=await inspect(l,r,action);
    if(outcome==='applied' && obs.kind==='owned' && token(obs.generation) && eqState(obs.current,to)) return save(r,action==='disable'?'isolated':'restored');
    return abort(l,r,action);
  }
  function byId(records,id) {check(uuid(id),'INVALID_ID'); const r=records.find(x=>x.id===id); check(r,'RECORD_NOT_FOUND'); return r;}
  return Object.freeze({
    async disable(input) {
      check(selector(input),'INVALID_SELECTOR'); const s=structuredClone(input);
      return locked(s.profile,async(l,rs)=>{
        await authorize(l,s,'disable');
        check(rs.length<1024 && !rs.some(r=>pending(r) || (r.phase==='isolated' && r.selector.target.id===s.target.id)),'BUSY_OR_HISTORY_FULL');
        const n=await snapshot(l,s,'disable');
        const r={v:1,id:randomUUID(),selector:s,before:n.before,baseRevision:n.revision,restoreOp:null,phase:'prepared',seq:0,events:[{phase:'prepared',at:Date.now()}]};
        await journal.put(r,-1); return perform(l,r,'disable',n.revision);
      });
    },
    async restore(id,profile) {return locked(profile,async(l,rs)=>{
      const r=byId(rs,id); await authorize(l,r.selector,'restore'); check(r.phase==='isolated' && !rs.some(pending),'NOT_RESTORABLE');
      check(r.seq<=120,'HISTORY_LIMIT_OR_INVALID');
      const n=await snapshot(l,r.selector,'restore',r.before);
      const obs=await inspect(l,r,'disable'); check(obs.kind==='owned' && token(obs.generation) && eqState(obs.current,off),'ISOLATION_NOT_OWNED');
      const next=await save(r,'restoring',{restoreOp:randomUUID()}); return perform(l,next,'restore',n.revision);
    });},
    async recover(id,profile) {return locked(profile,async(l,rs)=>{
      const r=byId(rs,id); if(!pending(r) || r.phase==='manual') return r;
      const a=['prepared','undoDisable'].includes(r.phase)?'disable':'restore'; await authorize(l,r.selector,a);
      return abort(l,r,a);
    });},
    async history(profile) {return locked(profile,async(_l,rs)=>structuredClone(rs));}
  });
}
