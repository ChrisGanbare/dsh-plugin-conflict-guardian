import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {readCandidate,readBoundedJsonFile} from '../src/input/candidate.js';
import {forConsole} from '../src/report.js';
import {check,formatText,validateConfig,normalizeSnapshot} from '../src/service.js';
const usage = 'node bin/check.js [--snapshot FILE] [--candidate LOCAL_DIR | --enable ENTRY_ID] [--config FILE] [--json]\nExit: 0 complete without blockers; 1 blockers; 2 invalid input; 3 incomplete without blockers. Read-only.';

export async function run(argv, io = console) {
  try {
    if (argv.length===1 && argv[0]==='--help') { io.log(usage); return 0; }
    const opts = Object.create(null);
    for (let i=0;i<argv.length;i++) {
      const key=argv[i];
      if (!['--json','--snapshot','--enable','--config','--candidate'].includes(key) || Object.hasOwn(opts,key)) throw Error();
      if(key==='--json') opts[key]=true;
      else if(!argv[i+1] || argv[i+1].startsWith('--')) throw Error();
      else opts[key]=argv[++i];
    }
    if ((!opts['--snapshot'] && !opts['--candidate']) || (opts['--enable'] && (opts['--candidate'] || !opts['--snapshot']))) throw Error();
    const config=validateConfig(opts['--config'] ? await readBoundedJsonFile(opts['--config']) : {});
    const input=opts['--snapshot'] ? await readBoundedJsonFile(opts['--snapshot'],config.limits) : {profile:'offline',complete:false,entries:[],issues:['no-profile-snapshot']};
    // Validate before simulating any change, then drop any claimed host provenance.
    const normalized=normalizeSnapshot(input,config);
    const data={...normalized,entries:normalized.entries.map(e=>({...e,source:'declaration'}))};
    if(opts['--candidate']) {
      data.entries.push(await readCandidate(opts['--candidate'],config.limits));
      data.complete=false;
      data.issues=[...new Set([...(data.issues??[]),'candidate-mount-id-unknown'])];
    } else if(opts['--enable']) {
      const matches=data.entries.filter(e=>e.id===opts['--enable']);
      if(matches.length!==1) throw Error();
      matches[0].enabled=true;
    }
    const report=forConsole(check(data,config),data.entries);
    io.log(opts['--json'] ? JSON.stringify(report,null,2) : formatText(report));
    return report.count.blocker ? 1 : report.incomplete ? 3 : 0;
  } catch(error) {
    // Do not reflect filesystem diagnostics, paths, JSON input or hostile strings to logs.
    const code = typeof error?.code==='string' && /^INPUT_[A-Z_]{1,48}$/.test(error.code) ? error.code : 'INVALID_INPUT_OR_OPTIONS';
    io.error(code); return 2;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode=await run(process.argv.slice(2));
