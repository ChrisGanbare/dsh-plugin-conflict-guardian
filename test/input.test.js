import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, realpath, mkdir, writeFile, rm, symlink, link, stat } from 'node:fs/promises';
import { parseBoundedJson, readBoundedJsonFile, readCandidate } from '../src/input/candidate.js';

const fails = code => e => e.code === code && e.message === code;
async function sample(t) {
  const tmp = await realpath(os.tmpdir()), root = await mkdtemp(path.join(tmp,'guardian-input-'));
  assert.equal(path.dirname(root), tmp); assert.match(path.basename(root), /^guardian-input-[a-zA-Z0-9]+$/);
  t.after(async () => { await rm(root,{recursive:true,force:true}); });
  const dir = path.join(root,'pkg'); await mkdir(dir);
  const manifest = {name:'@test/example',version:'1.0.0',dsh:{bundle:{patch:'./cordis.patch.yml'}}};
  const save = async (data) => writeFile(path.join(dir,'package.json'), typeof data === 'string' ? data : JSON.stringify(data));
  await save(manifest); return {root,dir,manifest,save};
}

test('strict parser: standard values, duplicate unicode-equivalent keys and dangerous keys', () => {
  assert.deepEqual(parseBoundedJson(' { "s" : "a\\\"b", "items":[true,false,null,-2.3e2,{}] }'),{s:'a"b',items:[true,false,null,-230,{}]});
  assert.throws(() => parseBoundedJson('{"dsh":{"a":0,"\\u0061":1}}'),fails('INPUT_DUPLICATE_KEY'));
  for (const key of ['constructor','__proto__','prototype']) assert.throws(() => parseBoundedJson(`{"${key}":0}`),fails('INPUT_KEY_UNSAFE'));
  for (const s of ['[1,]', '{"a":1,}', '01','0 {}','truefalse','[NaN]','{"x":', '"\\x00"','\ufeff{}']) assert.throws(() => parseBoundedJson(s),fails('INPUT_JSON_INVALID'));
});
test('parser: byte-accurate limits, depth, non-finite and invalid UTF-8', () => {
  assert.equal(parseBoundedJson('"猫"',{maxManifestBytes:5}), '猫');
  assert.throws(() => parseBoundedJson('"猫"',{maxManifestBytes:4}),fails('INPUT_TOO_LARGE'));
  assert.deepEqual(parseBoundedJson('[1]',{maxDepth:1}),[1]);
  assert.throws(() => parseBoundedJson('[[]]',{maxDepth:1}),fails('INPUT_TOO_DEEP'));
  assert.throws(() => parseBoundedJson('1e9999'),fails('INPUT_NUMBER_INVALID'));
  assert.throws(() => parseBoundedJson(Uint8Array.of(0xff)),fails('INPUT_UTF8_INVALID'));
  assert.throws(() => parseBoundedJson('1',{maxDepth:99}),fails('INPUT_LIMIT_INVALID'));
});
test('candidate: metadata only, restrict claims, never execute entry or YAML', async t => {
  const {dir,manifest,save} = await sample(t);
  await writeFile(path.join(dir,'cordis.patch.yml'), Buffer.from([0xff,0])); // Not YAML: existence only.
  manifest.main = '../never-read.js'; manifest.scripts = {install:'this must not run'};
  manifest.dependencies = {foo:'^1.0.0',bar:'https://secret@example.invalid/repo.git'};
  manifest.peerDependencies = {other:'~2.0.0'}; manifest.peerDependenciesMeta = {other:{optional:true}};
  manifest.conflictGuardian = {resources:[{kind:'command',key:'search docs',scope:'editor',exclusive:true}]};
  manifest.trusted = true; manifest.id = 'core'; manifest.enabled = false;
  await save(manifest);
  const got = await readCandidate(dir);
  assert.equal(got.bundle,'ok'); assert.equal(got.id,'candidate:@test/example'); assert.equal(got.enabled,true); assert.equal(got.source,'declaration');
  assert.equal(got.trusted,undefined); assert.equal(got.deps[1].range,'unknown'); assert.equal(got.deps[2].optional,true);
  assert.deepEqual(got.resources,manifest.conflictGuardian.resources);
  assert.equal(JSON.stringify(got).includes('secret'),false);
  manifest.conflictGuardian.resources[0].trusted=true; await save(manifest);
  await assert.rejects(readCandidate(dir),fails('INPUT_MANIFEST_INVALID'));
});
test('safe classification: missing, malformed, absent patch and unsafe references', async t => {
  const {dir,manifest,save} = await sample(t);
  assert.equal((await readCandidate(dir)).bundle,'invalid');
  for (const patch of ['../sensitive.yml','./../s.yml','a//b.yml','CON.yml','aux .yml','C:\\windows\\x.yml','\\\\server\\x.yml','https://x/y.yml','inner./x.yml','x.json','NUL.txt.yml','//host/x.yml']) {
    await save({...manifest,dsh:{bundle:{patch}}}); assert.equal((await readCandidate(dir)).bundle,'unsafe',patch);
  }
  await save({...manifest,dsh:{bundle:false}}); assert.equal((await readCandidate(dir)).bundle,'invalid');
  await save({...manifest,dsh:{}}); const got=await readCandidate(dir); assert.equal(got.bundle,'missing'); assert.equal(got.resources,undefined);
  await save('{"name":"a","version":"1.0.0","dsh":{"bundle":{},"bundle":{}}}');
  await assert.rejects(readCandidate(dir),fails('INPUT_DUPLICATE_KEY'));
});
test('reject symlink/junction for directory, ancestors, patch subtree; reject hard links', async t => {
  const {root,dir,manifest,save} = await sample(t);
  const outside = path.join(root,'unrelated'); await mkdir(outside);
  await writeFile(path.join(outside,'x.yml'),'ignored');
  const junction = path.join(dir,'linked'); await symlink(outside,junction,process.platform === 'win32'?'junction':'dir');
  await save({...manifest,dsh:{bundle:{patch:'linked/x.yml'}}});
  assert.equal((await readCandidate(dir)).bundle,'unsafe');
  await assert.rejects(readCandidate(junction),fails('INPUT_PATH_UNSAFE'));
  await assert.rejects(readBoundedJsonFile(path.join(junction,'x.json')),fails('INPUT_PATH_UNSAFE'));
  await link(path.join(dir,'package.json'),path.join(outside,'alias.json'));
  await assert.rejects(readCandidate(dir),fails('INPUT_PATH_UNSAFE'));
});
test('CLI file: single explicit JSON only, no traversal, inheritance or secret-bearing errors', async t => {
  const {dir} = await sample(t);
  const p = path.join(dir,'case.json'); await writeFile(p,'{"items":[]}');
  assert.deepEqual(await readBoundedJsonFile(p),{items:[]});
  for (const v of ['relative.json',path.join(dir,'unsafe.txt'),dir+path.sep+'..'+path.sep+'case.json',dir+path.sep+'safe.json:stream','\\\\?\\C:\\case.json']) await assert.rejects(readBoundedJsonFile(v),fails('INPUT_PATH_UNSAFE'));
  await assert.rejects(readBoundedJsonFile(p,{maxManifestBytes:1}),fails('INPUT_TOO_LARGE'));
  await assert.rejects(readBoundedJsonFile(p,{maxDepth:1}),fails('INPUT_TOO_DEEP'));
  await assert.rejects(readCandidate(dir,{maxManifestBytes:1}),fails('INPUT_TOO_LARGE'));
  await assert.rejects(readBoundedJsonFile(path.join(dir,'absent.json')),fails('INPUT_NOT_FOUND'));
  assert.ok((await stat(p)).isFile());
});
