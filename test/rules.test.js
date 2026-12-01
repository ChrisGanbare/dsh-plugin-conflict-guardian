import test from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../src/rules/scan.js';
import { satisfies } from '../src/rules/semver.js';
const e=(id,more={})=>({id,pkg:'pkg-'+id,version:'1.0.0',enabled:true,source:'host',aliases:[],resources:[],bundle:'ok',deps:[],mutex:[],order:[],...more});
const snap=(entries,more={})=>({profile:'sandbox',entries,complete:true,...more});
const run=(...entries)=>scan(snap(entries));
const r=(kind,key,fields={})=>({kind,key,...fields});
const pair=(r1,r2)=>run(e('left',{resources:[r1]}),e('right',{resources:[r2]}));
const ids = result => result.findings.map(x=>x.rule);
const check=(result,rule,severity)=>assert.ok(result.findings.some(f=>f.rule===rule&&f.severity===severity),JSON.stringify(result.findings));

test('complete empty inventory is nonmutating; disabled entries do not conflict',()=>{
  const input=snap([e('a'),e('a',{enabled:false})]), before=JSON.stringify(input), a=scan(input);
  assert.equal(JSON.stringify(input),before); assert.equal(a.incomplete,false);assert.deepEqual(a.findings,[]);
  assert.equal(Object.keys(a.coverage).length,10);assert.deepEqual(scan(input),a);
});
test('unique identities, aliases and display labels; legal multi-instance scopes',()=>{
  check(run(e('x'),e('x',{pkg:'new'})),'id.duplicate','blocker');
  check(run(e('x',{aliases:['y']}),e('y')),'alias.duplicate','blocker');
  check(run(e('x',{displayName:'editor'}),e('y',{displayName:'editor'})),'name.shared','info');
  assert.deepEqual(run(e('x',{pkg:'shared'}),e('x',{pkg:'shared',scope:'sibling'})).findings,[]);
});
test('full command chain and shortcut context; includes provenance and identities',()=>{
  const cmd=r('command','project lint',{exclusive:true});
  const out=run(e('x',{resources:[cmd]}),e('y',{resources:[cmd],source:'declaration'}));
  const [f]=out.findings;assert.deepEqual([f.rule,f.resource,f.source],['command.exclusive','project lint','declaration']);
  assert.deepEqual(f.subjects,[{id:'x',pkg:'pkg-x',version:'1.0.0'},{id:'y',pkg:'pkg-y',version:'1.0.0'}]);
  assert.deepEqual(pair(cmd,{...cmd,key:'project clean'}).findings,[]);
  const hot=r('shortcut','win:ctrl+e',{exclusive:true,context:'editor'});
  assert.deepEqual(pair(hot,{...hot,context:'dialog'}).findings,[]);check(pair(hot,{...hot,context:'*'}),'shortcut.exclusive','blocker');
  const unknown=pair(hot,{...hot,context:undefined});check(unknown,'shortcut.overlap','warning');assert.equal(unknown.incomplete,true);
});
test('config: independent leaves and reads are not competing writers',()=>{
  const a=r('config','lang.theme',{access:'write',exclusive:true});check(pair(a,a),'config.exclusive','blocker');
  assert.deepEqual(pair(a,{...a,key:'lang.mode'}).findings,[]);assert.deepEqual(pair(a,{...a,access:'read'}).findings,[]);
  check(pair({...a,access:undefined},a),'config.overlap','warning');
});
test('routes: methods, literal/parameter overlap, unsupported pattern coverage; menu uses stable ID',()=>{
  const a=r('route','GET /users/:id',{exclusive:true});check(pair(a,a),'route.exclusive','blocker');
  check(pair(a,{...a,key:'GET /users/me'}),'route.overlap','warning');
  assert.deepEqual(pair(a,{...a,key:'POST /users/me'}).findings,[]);
  assert.equal(run(e('a',{resources:[{...a,key:'GET /u/(.*)'}]})).coverage.routes.status,'partial');
  const m=r('menu','tools:open',{exclusive:true});check(pair(m,m),'menu.exclusive','blocker');
});
test('broadcast listeners normally coexist; event protocol and hook behavior are distinct',()=>{
  const sub=r('event','open',{protocol:'1'});assert.deepEqual(pair(sub,sub).findings,[]);
  check(pair(sub,r('emit','open',{protocol:'2'})),'event.protocol','warning');
  const h=r('hook','before:open',{terminal:true});check(pair(h,h),'hook.terminal','warning');
  check(pair(h,{...h,exclusive:true}),'hook.exclusive','blocker');
});
test('finite semver fragment: exact/strict SemVer, intervals, ^0, ~, prerelease and unknown',()=>{
  for(const [v,range,expected] of [
    ['1.2.3','1.2.3',true],['1.2.3+x','=1.2.3+z',true],['1.2.3-rc.1','1.2.3-rc.1',true],
    ['1.2.3-rc.2','1.2.3-rc.1',false],['1.2.3-01','1.2.3',null],['01.2.3','1.2.3',null],
    ['1.2.3','>=1.0.0 <2.0.0',true],['2.0.0','>=1.0.0 <2.0.0',false],['1.3.0','~1.2.3',false],
    ['2.0.0','^1.2.3',false],['1.4.0','^1.2.3',true],['0.3.0','^0.2.5',false],['0.2.8','^0.2.5',true],
    ['0.0.4','^0.0.3',false],['1.2.3-rc.1','*',false],['1.2.3-rc.1','>=1.0.0',null],
    ['1.2.3','^1.2',null],['1.2.3','1.x || 2.x',null],['1.0.0','>=2.0.0 nonsense',null],
    ['9007199254740992.1.0','*',null],['1.2.3','file:../pkg',null],
  ]) assert.equal(satisfies(v,range),expected,`${v} ${range}`);
});
test('peer resolution is per consumer; missing optional versus missing or incompatible required',()=>{
  const base={name:'peer',range:'^1.2.3'};
  const deps=ds=>run(e('a',{deps:ds}),e('peer',{pkg:'peer',version:'1.3.0'}));
  check(deps([{...base,actual:null}]),'dep.missing','blocker');check(deps([{...base,actual:'2.0.0'}]),'dep.version','blocker');
  assert.deepEqual(deps([{...base,actual:null,optional:true}]).findings,[]);
  const partial=deps([base]);assert.equal(partial.incomplete,true);check(partial,'dep.unknown','warning');
});
test('bundle status applies only to normalized bundle intent, not ordinary libraries',()=>{
  for(const code of ['missing','invalid','duplicate','unsafe']) check(run(e('candidate',{bundle:code})),'bundle.'+code,'blocker');
  assert.deepEqual(run(e('lib',{bundle:'not-applicable'})).findings,[]);assert.equal(run(e('lib',{bundle:'unknown'})).coverage.bundle.status,'partial');
});
test('mutex requires matching active scope; no automatic trust from candidate',()=>{
  const a=e('a',{mutex:['b']}),b=e('b',{mutex:['a']});assert.deepEqual(ids(run(a,b)),['profile.mutex']);
  check(run(a,b),'profile.mutex','blocker');assert.equal(run(a,b).findings[0].resource,'mutual-exclusion');check(run(a,{...b,candidate:true}),'profile.mutex','warning');
  assert.deepEqual(run(e('a',{pkg:'shared'}),e('b',{pkg:'shared'})).findings,[]);
  check(run(e('a',{pkg:'shared',singleton:true}),e('b',{pkg:'shared'})),'profile.singleton','blocker');
  assert.deepEqual(run(a,{...b,enabled:false}).findings,[]);assert.deepEqual(run(a,{...b,scope:'other'}).findings,[]);
});
test('writes: path segment boundaries plus explicit directory and no read comparison',()=>{
  const a=r('path','home:data',{exclusive:true,access:'write',directory:true});check(pair(a,a),'path.exclusive','blocker');
  check(pair(a,{...a,key:'home:data/item',directory:false}),'path.overlap','warning');
  assert.deepEqual(pair(a,{...a,key:'home:dataset/item'}).findings,[]);assert.deepEqual(pair(a,{...a,access:'read'}).findings,[]);
  for(const kind of ['env','capability']){const op=r(kind,'cache',{access:'write',exclusive:true});check(pair(op,op),kind+'.exclusive','blocker');}
});
test('hard vs soft order cycles, DAG, missing and ambiguous targets',()=>{
  const a=e('a',{order:[{before:'b'}]}),b=e('b',{order:[{before:'a'}]});check(run(a,b),'order.cycle','blocker');
  check(run(a,{...b,order:[{before:'a',soft:true}]}),'order.soft','warning');assert.deepEqual(run(a,e('b')).findings,[]);
  check(run(a),'order.unknown','warning');check(run(a,b,b),'order.unknown','warning');
  check(run(e('a',{order:[{before:'a'}]})),'order.cycle','blocker');
});
test('unknowns and hostile cardinalities cannot silently obtain complete coverage',()=>{
  const sparse=scan(snap([{id:'a',pkg:'a',enabled:true}]));assert.ok(sparse.incomplete);assert.ok(Object.values(sparse.coverage).every(x=>x.status==='partial'));
  assert.ok(scan(snap([],{complete:false})).incomplete);
  const issues=scan(snap([],{issues:['sensitive-text']}));assert.ok(issues.incomplete);assert.ok(!JSON.stringify(issues).includes('sensitive-text'));
  assert.deepEqual(scan(snap([e('a'),e('b')]),{limits:{maxEntries:1}}).issues,['entry-limit']);
  const cmd=r('command','x',{exclusive:true});
  assert.deepEqual(scan(snap([e('a',{resources:[cmd,cmd]})]),{limits:{maxResources:1}}).issues,['declaration-limit']);
  const storm=run(...Array.from({length:100},(_,i)=>e(String(i),{resources:[cmd]})));
  assert.equal(storm.findings.length,1000);assert.deepEqual(storm.issues,['output-limit']);assert.ok(storm.incomplete);
  const shared=run(...Array.from({length:500},(_,i)=>e(String(i),{resources:[r('event','shared')]})));
  assert.deepEqual(shared.issues,['work-limit']);assert.ok(shared.incomplete);
});
