import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
const root=new URL('../',import.meta.url), text=p=>readFile(new URL(p,root),'utf8'), json=async p=>JSON.parse(await text(p));
test('lockfile, SBOM, manifest and bundle describe the same dependency-free package',async()=>{
 const p=await json('package.json'), lock=await json('package-lock.json'), bom=await json('sbom.cdx.json');
 assert.deepEqual(Object.keys(lock.packages),['']);assert.equal(lock.lockfileVersion,3);
 assert.equal(lock.packages[''].version,p.version); assert.equal(lock.name,p.name);assert.deepEqual(lock.packages[''].engines,p.engines);
 for(const k of ['dependencies','devDependencies','optionalDependencies','peerDependencies','bundledDependencies']) assert.ok(!p[k]);
 assert.deepEqual(p.scripts,{test:'node --test'});assert.equal(p.engines.dsh,'0.2.2-rc.5');assert.equal(p.private,true);
 assert.equal(bom.metadata.component.name,p.name);assert.equal(bom.metadata.component.version,p.version);assert.deepEqual(bom.components,[]);assert.deepEqual(bom.dependencies[0].dependsOn,[]);
 assert.equal(typeof (await import(p.name)).apply,'function');assert.equal(p.dsh.bundle.patch,'./cordis.patch.yml');
 assert.deepEqual((await text(p.dsh.bundle.patch)).trim().split(/\r?\n/).map(s=>s.trim()),['- insert:',`- id: ${p.name}`,`name: ${p.name}`,'config: {}']);
 for(const lang of ['zh','en']) {const loc=await json('locale/'+lang+'.json');assert.ok(loc.meta.title&&loc.meta.description);assert.ok(import.meta.resolve(`${p.name}/locale/${lang}.json`).endsWith(`/${lang}.json`));}
 assert.ok(import.meta.resolve(`${p.name}/icon`).endsWith('/icon.svg'));assert.match(await text('icon.svg'),/<svg\b/);
});
test('runtime source static inventory: imports, no shell, network or environment API',async()=>{
 const files=['index.js','bin/check.js',...(await readdir(new URL('src/',root),{recursive:true})).filter(s=>s.endsWith('.js')).map(s=>'src/'+s.replaceAll('\\','/'))];
 const allowed=new Set(['node:path','node:url','node:crypto','node:fs','node:fs/promises']);
 for(const f of files){const s=await text(f);assert.doesNotMatch(s,/\b(?:fetch|eval|Function|require)\s*\(|process\.env\b/);for(const [,spec] of s.matchAll(/\b(?:from\s*|import\s*\()\s*['"]([^'"]+)['"]/g)) assert.ok(spec.startsWith('.')||allowed.has(spec),`${f}: ${spec}`);}
});
