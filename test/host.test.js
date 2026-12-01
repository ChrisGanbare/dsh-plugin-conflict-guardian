import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';
import { DshHostAdapter } from '../src/host/adapter.js';

const limits = {maxEntries:100, maxDepth:32};
const exec = () => ({signal:new AbortController().signal});
const no = () => { throw new Error('RAW_PRIVATE_VALUE'); };
const root = Object.freeze({});
const row = (id, name, disabled, owner) => ({id,
  options:{id,name,disabled,get config(){return no();}},
  parent:owner ? {} : root, get disabled(){return no();}, get fiber(){return no();}});
function host(rows) {
  const services = {loader:{root,entries:()=>rows},profileContext:{name:'profile-private',get overlays(){return no();}}};
  let definition, callback;
  const logs = [], reads = [];
  const ctx = {
    get(k){reads.push(k); assert.ok(k==='profileContext' || k==='loader'); return services[k];},
    logger:{info:v=>logs.push(v),warn:v=>logs.push(v)},
    inject(names,fn){assert.deepEqual(names,['tools']); callback=fn;}
  };
  return {ctx, logs, services, reads, mountTools(existing){callback({logger:ctx.logger,tools:{get:()=>existing,register(d){assert.equal(existing,undefined);assert.equal(definition,undefined); definition=d;}}});return definition;}};
}

test('fresh scans at mount and on each call; count conflicts without disclosing names', async () => {
  const rows = [row('private-row','@demo/example')];
  const h = host(rows);
  apply(h.ctx,{mode:'apply'});
  const startup = JSON.parse(h.logs[0]);
  assert.equal(startup.entries,1); assert.equal(startup.partial,true);
  rows.push(row('private-row','other'));
  const d = h.mountTools();
  assert.equal(d.name,'dsh_conflict_guardian_check');
  assert.equal(d.parameters.additionalProperties,false);
  const value = await d.execute({},exec()), report=JSON.parse(value);
  assert.equal(report.entries,2); assert.equal(report.count.blocker,1);
  assert.deepEqual(report.diagnostics.map(x=>x.rule),['id.duplicate']);
  assert.equal(report.coverage.commands,'partial');
  assert.deepEqual(d.output.render({},value),[{type:'text',text:value}]);
  assert.doesNotMatch(value+h.logs[0], /private|@demo|RAW_PRIVATE_VALUE/);
  rows.pop(); assert.equal(JSON.parse(await d.execute({},exec())).count.blocker,0);
  assert.deepEqual(h.reads,Array(3).fill(['profileContext','loader']).flat());
});

test('projection reads no secret config, runtime getters, arbitrary paths or preset composition', () => {
  const rows = [row('tree:leaf','@org/package'),row('off','simple',true,row('parent','parent',true)),
    {options:{group:true,get name(){return no();}}},row('path','file:///private'),row('sub','pkg/sub'),
    row('gate','pkg', {get __jsExpr(){return no();}}),row('anc','pkg',undefined,row('a','a',{})),
    row('../bad','pkg')];
  const result = new DshHostAdapter(host(rows).ctx).snapshot(limits);
  assert.deepEqual(result.entries,[{id:'tree:leaf',pkg:'@org/package',enabled:true,source:'host'},
    {id:'off',pkg:'simple',enabled:false,source:'host'}]);
  assert.equal(result.complete,false);
  assert.deepEqual(result.issues,['host-loader-only','host-specifier-unsupported','host-gate-unknown','host-id-unsupported']);
});

test('unknown service, iterator exception and malformed entry always yield partial results', async () => {
  const h = host([]); delete h.services.loader; delete h.services.profileContext;
  apply(h.ctx,{scanOnMount:false}); assert.deepEqual(h.reads,[]); assert.deepEqual(h.logs,[]);
  const d = h.mountTools(); const initial=JSON.parse(await d.execute({},exec()));
  assert.equal(initial.partial,true); assert.ok(initial.issues.includes('host-loader-unavailable'));
  assert.ok(initial.issues.includes('host-profile-unavailable'));
  h.services.loader={*entries(){ yield {get options(){return no();}}; no(); }};
  const next=await d.execute({},exec()); assert.doesNotMatch(next,/RAW_PRIVATE_VALUE/);
  assert.deepEqual(JSON.parse(next).issues.filter(x=>x.includes('failed')||x.includes('entry-unavailable')),['host-entry-unavailable','host-iteration-failed']);
});

test('caps iterator work including groups and refuses to inspect owner ancestry', () => {
  let yielded=0,closed=false;
  const h=host([]); h.services.loader={*entries(){try{for(;;){yielded++;yield {options:{group:true}};}}finally{closed=true;}}};
  assert.ok(new DshHostAdapter(h.ctx).snapshot({maxEntries:2,maxDepth:1}).issues.includes('host-entry-limit'));
  assert.equal(yielded,3); assert.equal(closed,true);
  const e=row('owner:a','a'); e.options.id='a';
  assert.ok(new DshHostAdapter(host([e]).ctx).snapshot(limits).issues.includes('host-gate-unknown'));
});

test('an already visible registration is retained without calling register', () => {
  const h=host([]), existing=Object.freeze({name:'dsh_conflict_guardian_check'});
  apply(h.ctx,{scanOnMount:false}); assert.equal(h.mountTools(existing),undefined);
  assert.deepEqual(h.logs,['GUARDIAN_TOOL_NAME_IN_USE']);
});

test('abort and unexpected tool arguments never initiate a scan or disclose their content', async () => {
  const h=host([]); apply(h.ctx,{scanOnMount:false}); const d=h.mountTools();
  await assert.rejects(d.execute({}, {signal:AbortSignal.abort('RAW_PRIVATE_VALUE')}), /^Error: GUARDIAN_CANCELLED$/);
  await assert.rejects(d.execute({path:'RAW_PRIVATE_VALUE'},exec()), /^Error: GUARDIAN_NO_ARGUMENTS$/);
  assert.deepEqual(h.reads,[]);
});
