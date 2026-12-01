import { satisfies } from './semver.js';

const dimensions = ['identity','commands','config','routes','events','dependencies','bundle','profile','writes','order'];
const kinds = new Map(Object.entries({command:'commands',shortcut:'commands',config:'config',route:'routes',menu:'routes',event:'events',emit:'events',hook:'events',path:'writes',env:'writes',capability:'writes'}));
const maxWork = 100000, maxFindings = 1000, maxSubjects = 5000;
const tuple = (...x) => JSON.stringify(x);
const atom = x => typeof x === 'string' && x.length > 0 && x.length <= 512 && !/[\u0000-\u001f\u007f]/u.test(x);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const project = ({id,pkg,version}) => ({id,pkg,version:version ?? null});
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const cap = (n, max) => Number.isSafeInteger(n) && n > 0 ? Math.min(n,max) : max;
const unit = e => e.scope ?? 'profile';
const param = x => /^:[A-Za-z_][A-Za-z0-9_]*$/.test(x);
const simpleRoute = /^([A-Z]+) (\/(?:[A-Za-z0-9_.~:\/-]*))$/;

/** Pure; input is a validated, bounded, plain-data projection. No host imports. */
export function scan(snapshot,config={}) {
  const findings = [], issues = new Set(), misses = new Map(dimensions.map(d=>[d,new Set()]));
  const unknown = (d,code) => misses.get(d).add(code);
  let work = 0, outputSubjects = 0;
  const exhausted = Symbol('bounded-scan');
  function tick(n=1) { if ((work+=n) > maxWork) { issues.add('work-limit'); throw exhausted; } }
  function emit(rule,severity,resource,scope,entries,evidence) {
    if (findings.length >= maxFindings || (outputSubjects+=entries.length)>maxSubjects) { issues.add('output-limit'); throw exhausted; }
    findings.push({rule,severity,resource,scope,subjects:entries.map(project),source:entries.every(e=>e.source==='host' && e.candidate!==true)?'host':'declaration',...(evidence?{evidence}:{})});
  }
  const byKey=new Map(), byId=new Map(), routes=new Map(), paths=new Map();
  function bucket(map,key) { if (!map.has(key)) map.set(key,[]); return map.get(key); }
  function compareExisting(map,key,value,fn) { const list=bucket(map,key); for (const v of list) {tick();fn(v);} list.push(value); }
  function collision(e,r,o,s) {
    if (e===o) return;
    const k=r.kind, scope=r.scope??unit(e), resource=r.key, subjects=[o,e];
    if (['event','emit','hook'].includes(k)) {
      if (s.protocol && r.protocol && s.protocol!==r.protocol) emit('event.protocol','warning',resource,scope,subjects);
      if (k==='hook' && s.kind==='hook') {
        if (s.exclusive===true || r.exclusive===true) emit('hook.exclusive','blocker',resource,scope,subjects);
        else if (s.terminal || r.terminal) emit('hook.terminal','warning',resource,scope,subjects);
      }
      return;
    }
    if (k==='shortcut') {
      if (s.context && r.context && s.context!=='*' && r.context!=='*' && s.context!==r.context) return;
      if (!s.context || !r.context) {unknown('commands','shortcut-context-unknown');emit('shortcut.overlap','warning',resource,scope,subjects);return;}
    }
    if (['path','env','config','capability'].includes(k)) {
      if (s.access==='read' || r.access==='read') return;
      if (!s.access || !r.access) {unknown(kinds.get(k),'access-unknown');emit(k+'.overlap','warning',resource,scope,subjects);return;}
    }
    if (s.exclusive===true || r.exclusive===true) emit(k+'.exclusive','blocker',resource,scope,subjects);
    else if (s.exclusive===undefined || r.exclusive===undefined) {unknown(kinds.get(k),'exclusivity-unknown');emit(k+'.overlap','warning',resource,scope,subjects);}
  }
  function addResource(e,r) {
    if (!object(r) || !kinds.has(r.kind) || !atom(r.key) || (r.scope!==undefined&&!atom(r.scope))) {issues.add('invalid-resource');return;}
    const k=r.kind,scope=r.scope??unit(e);
    compareExisting(byKey,tuple('resource', k==='emit'?'event':k,scope,r.key),[e,r],([o,s])=>collision(e,r,o,s));
    if (k==='route') {
      const m=simpleRoute.exec(r.key);
      if (!m) {unknown('routes','route-pattern-unsupported');return;}
      const parts=m[2].split('/');
      if (parts.some(x=>x.includes(':')&&!param(x))) {unknown('routes','route-pattern-unsupported');return;}
      const id=tuple(scope,m[1],parts.length), dynamic=parts.some(param);
      if (!routes.has(id)) routes.set(id,{dynamic:[],literal:[]});
      const group=routes.get(id);
      for (const list of dynamic?[group.dynamic,group.literal]:[group.dynamic]) for (const [o,s,other] of list) {
        tick(); if (o!==e && r.key!==s.key && parts.every((v,i)=>v===other[i] || (other[i]&&param(v)) || (v&&param(other[i]))))
          emit('route.overlap','warning',r.key,scope,[o,e],{otherRoute:s.key});
      }
      group[dynamic?'dynamic':'literal'].push([e,r,parts]);
    }
    if (k==='path' && r.access!=='read') bucket(paths,scope).push([e,r]);
  }
  // First peel a DAG in O(V+E); find bounded shortest witnesses in the residual.
  // The soft pass requires a soft FIRST edge; every mixed cycle has such a rotation.
  function cycles(entries,graph,soft) {
    const indegree=new Map(entries.map(e=>[e,0]));
    for (const edges of graph.values()) for (const edge of edges) if (soft || !edge.soft) indegree.set(edge.e,indegree.get(edge.e)+1);
    const peel=entries.filter(e=>indegree.get(e)===0);
    for (let i=0;i<peel.length;i++) for (const edge of graph.get(peel[i])??[]) if (soft || !edge.soft) {
      const d=indegree.get(edge.e)-1; indegree.set(edge.e,d); if (d===0) peel.push(edge.e);
    }
    const seenStarts=new Set();
    for (const start of entries) {
      if (!indegree.get(start) || seenStarts.has(start) || !graph.get(start)?.length) continue;
      const q=[start],prev=new Map([[start,null]]); let found=false;
      for(let i=0;i<q.length&&!found;i++) for (const next of graph.get(q[i])??[]) {
        tick(); if ((!soft && next.soft) || (soft && i===0 && !next.soft)) continue;
        if (next.e===start) {
          const cycle=[q[i]]; let p=q[i];
          while(p!==start){p=prev.get(p);cycle.push(p);}
          cycle.reverse(); for (const s of cycle) seenStarts.add(s);
          emit(soft?'order.soft':'order.cycle',soft?'warning':'blocker',start.id,unit(start),cycle); found=true;break;
        }
        if (!prev.has(next.e)) {prev.set(next.e,q[i]);q.push(next.e);}
      }
    }
  }
  function evaluate() {
    if (!object(snapshot)||!atom(snapshot.profile)||!Array.isArray(snapshot.entries)) {issues.add('invalid-snapshot');return;}
    if (snapshot.complete!==true) issues.add('snapshot-partial');
    if (snapshot.issues?.length) issues.add('input-diagnostics');
    if (snapshot.entries.length>cap(config?.limits?.maxEntries,1000)) {issues.add('entry-limit');return;}
    let count=0; const limit=cap(config?.limits?.maxResources,20000);
    const active=[];
    for (const e of snapshot.entries) {
      if (!object(e)||![e.id,e.pkg].every(atom)||(e.version!==undefined&&!atom(e.version))||typeof e.enabled!=='boolean'||(e.scope!==undefined&&!atom(e.scope))) {issues.add('invalid-entry');continue;}
      if (!e.enabled) continue;
      if (e.version===undefined) unknown('identity','version-unknown');
      for (const field of ['aliases','resources','mutex','order','deps']) {
        if (e[field]!==undefined && !Array.isArray(e[field])) {issues.add('invalid-shape');return;}
        count+=e[field]?.length??0; if(count>limit){issues.add('declaration-limit');return;}
      }
      active.push(e);
    }
    for(const e of active) {
      const scope=unit(e);
      bucket(byId,tuple(scope,e.id)).push(e);
      const instances=bucket(byKey,tuple('instance',scope,e.pkg)),singletons=bucket(byKey,tuple('singleton',scope,e.pkg));
      for(const o of e.singleton===true?instances:singletons) {
        tick(); if(e.id===o.id) continue;
        const trusted=[e,o].every(x=>x.source==='host' && !x.candidate);
        emit('profile.singleton',trusted?'blocker':'warning','single-instance',scope,[o,e]);
      }
      instances.push(e); if(e.singleton===true) singletons.push(e);
      const labels = new Set([e.id]);
      if (e.aliases===undefined) unknown('identity','aliases-unknown');
      for(const a of e.aliases??[]) if (atom(a)) labels.add(a); else unknown('identity','invalid-alias');
      for(const a of labels) compareExisting(byKey,tuple('label',scope,a),e,o=>emit(o.id===a && e.id===a?'id.duplicate':'alias.duplicate','blocker',a,scope,[o,e]));
      if (atom(e.displayName)) compareExisting(byKey,tuple('name',scope,e.displayName),e,o=>emit('name.shared','info',e.displayName,scope,[o,e]));
      if (e.bundle===undefined || e.bundle==='unknown') unknown('bundle','bundle-unknown');
      else if (['missing','invalid','duplicate','unsafe'].includes(e.bundle)) emit('bundle.'+e.bundle,'blocker',e.pkg,scope,[e]);
      else if (!['not-applicable','ok'].includes(e.bundle)) unknown('bundle','bundle-invalid-status');
      if (!e.deps) unknown('dependencies','dependency-list-unknown');
      for(const dep of e.deps??[]) {
        if (!object(dep)||!atom(dep.name)||!atom(dep.range)) {unknown('dependencies','invalid-dependency');continue;}
        if(dep.actual===null) {if (!dep.optional) emit('dep.missing','blocker',dep.name,scope,[e]);continue;}
        const result=satisfies(dep.actual,dep.range);
        if(result===null) {unknown('dependencies','version-or-range-unknown');emit('dep.unknown','warning',dep.name,scope,[e]);}
        else if(!result) emit('dep.version','blocker',dep.name,scope,[e],{actual:dep.actual,required:dep.range});
      }
      if (!e.resources) for (const d of new Set(kinds.values())) unknown(d,'resource-list-unknown');
      for (const r of e.resources??[]) addResource(e,r);
      if (!e.mutex) unknown('profile','mutex-unknown');
      if (!e.order) unknown('order','order-unknown');
    }
    for(const [scope,list] of paths) {
      list.sort((a,b)=>cmp(a[1].key,b[1].key));
      const dirs=new Map();
      // Include all directories first; a file and its parent may arrive in either order.
      for(const [e,r] of list) if(r.directory===true) bucket(dirs,r.key.endsWith('/')?r.key:r.key+'/' ).push([e,r]);
      for(const [e,r] of list) for(let i=r.key.indexOf('/');i>=0;i=r.key.indexOf('/',i+1)) {
        if(i+1===r.key.length) break;
        for(const [o,s] of dirs.get(r.key.slice(0,i+1))??[]) {tick();if (o!==e && s.key!==r.key) emit('path.overlap','warning',r.key,scope,[o,e]);}
      }
    }
    const graph=new Map(), mutexSeen=new Set();
    for(const e of active) {
      const scope=unit(e);
      for(const id of e.mutex??[]) {
        if(!atom(id)||id===e.id) {unknown('profile','invalid-mutex');continue;}
        const matches=byId.get(tuple(scope,id))??[];
        if(matches.length>1 || byId.get(tuple(scope,e.id)).length!==1) {unknown('profile','ambiguous-entry');continue;}
        if (!matches.length) continue;
        const pair=[e.id,id].sort(cmp), k=tuple(scope,...pair); if(mutexSeen.has(k))continue;
        mutexSeen.add(k);const o=matches[0], trusted=e.source==='host' && o.source==='host' && !e.candidate && !o.candidate;
        emit('profile.mutex',trusted?'blocker':'warning','mutual-exclusion',scope,[e,o]);
      }
      for(const edge of e.order??[]) {
        if (!object(edge)||!atom(edge.before)) {unknown('order','invalid-edge');continue;}
        const targets=byId.get(tuple(scope,edge.before))??[];
        if(targets.length!==1 || byId.get(tuple(scope,e.id)).length!==1) {unknown('order','unresolved-order-target');emit('order.unknown','warning',edge.before,scope,[e]);continue;}
        bucket(graph,e).push({e:targets[0],soft:edge.soft===true});
      }
    }
    cycles(active,graph,false);
    if([...graph.values()].some(edges=>edges.some(x=>x.soft))) cycles(active,graph,true);
  }
  try {evaluate();} catch(err){if(err!==exhausted) throw err;}
  const globalIssues=[...issues].sort(cmp);
  const coverage=Object.fromEntries(dimensions.map(d=>{
    const reasons=[...new Set([...globalIssues,...misses.get(d)])].sort(cmp);
    return [d,{status:reasons.length?'partial':'complete',reasons}];
  }));
  findings.sort((a,b)=>cmp(a.rule,b.rule)||cmp(a.scope,b.scope)||cmp(a.resource,b.resource));
  return {findings,coverage,incomplete:Object.values(coverage).some(x=>x.status!=='complete'),issues:globalIssues};
}
