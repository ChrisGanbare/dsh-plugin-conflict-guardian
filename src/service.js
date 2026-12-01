import snapshotSchema from '../schema/snapshot.json' with {type:'json'};
import { decoder, validateConfig } from './config.js';
import { scan } from './rules/scan.js';
export {validateConfig};
const decodeSnapshot = decoder(snapshotSchema, 'INVALID_SNAPSHOT');
const same = (a,b) => !!a && !!b && a.id === b.id && a.pkg === b.pkg && a.version === b.version;
const budgetFields = ['resources','aliases','order','mutex','deps'];

export function normalizeSnapshot(snapshot, config) {
  // Count by array length BEFORE copying normalized records or generating pairs.
  if (!Array.isArray(snapshot?.entries)) throw new TypeError('INVALID_SNAPSHOT');
  let excess = snapshot.entries.length > config.limits.maxEntries;
  if (!excess) {
    let n = 0;
    for (const e of snapshot.entries) {
      for (const k of budgetFields) if (Array.isArray(e?.[k])) n += e[k].length;
      if (n > config.limits.maxResources) { excess = true; break; }
    }
  }
  return decodeSnapshot(excess ? {profile:snapshot.profile,complete:false,entries:[],issues:['inventory-limit']} : snapshot);
}

export function check(snapshot, rawConfig = {}) {
  const config = validateConfig(rawConfig);
  const data = normalizeSnapshot(snapshot, config);
  const r = scan(data,config);
  const now = Date.now();
  const visible = r.findings.filter(f => !(['info','warning'].includes(f.severity) && f.subjects.length === 2 && config.suppressions.some(s =>
    s.profile === data.profile && s.scope === f.scope && s.rule === f.rule && s.resource === f.resource && Date.parse(s.until)>now &&
    ((same(s.target,f.subjects[0]) && same(s.peer,f.subjects[1])) || (same(s.target,f.subjects[1]) && same(s.peer,f.subjects[0]))))));
  const issues = [...new Set([...(data.issues ?? []), ...(r.issues ?? [])])];
  return {...r, schemaVersion:1,profile:data.profile, findings:visible, issues,
    incomplete:!data.complete || issues.length>0 || r.incomplete, suppressed:r.findings.length-visible.length,
    count:{blocker:0, warning:0, info:0, ...visible.reduce((v,f) => (v[f.severity]=(v[f.severity]??0)+1,v),{})}};
}

export function formatText(r) {
  const lines = [`${r.profile} | ${r.incomplete?'PARTIAL':'COMPLETE'} | blocker=${r.count.blocker} warning=${r.count.warning} info=${r.count.info} suppressed=${r.suppressed}`];
  for (const f of r.findings) lines.push(`[${f.severity}] ${f.rule} ${f.resource} (${f.subjects.map(e=>e.entry??e.id).join(', ')})${f.advice?' — '+f.advice:''}`);
  if (r.issues.length) lines.push('issues: '+r.issues.join(', '));
  lines.push('coverage: '+JSON.stringify(r.coverage));
  return lines.join('\n');
}
