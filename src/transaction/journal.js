// POSIX local filesystem only. The host must supply the pre-provisioned
// per-profile (non-shared) directory and serialize access across ALL processes.
import { constants as C } from 'node:fs';
import { lstat, realpath, open, opendir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validRecord } from './index.js';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const recordName=new RegExp(`^(${uuid})\\.json$`), tempName=new RegExp(`^\\.txn-${uuid}\\.tmp$`);
const cap=32768;
const fail=code=>{throw Object.assign(new Error(code),{code});};
const digest=s=>createHash('sha256').update(s).digest('hex');
export async function openFileJournal(trustedPrivateDir,profile) {
  if(process.platform==='win32' || typeof process.getuid!=='function' || !C.O_NOFOLLOW || !C.O_DIRECTORY) fail('UNSUPPORTED_JOURNAL_PLATFORM');
  const root=trustedPrivateDir, uid=process.geteuid();
  if(typeof profile!=='string' || !profile || profile.length>256 || typeof root!=='string' || !path.isAbsolute(root) || path.resolve(root)!==root || root==='/' || /[\\\u0000-\u001f\u007f]/u.test(root)) fail('UNSAFE_DIRECTORY');
  let rootDev,rootIno;
  async function verifyDir() {
    // Every ancestor is a real directory controlled by root or by this uid.
    // A root-owned sticky /tmp is OK: it does not permit replacing our owned child.
    const chain=[]; for(let p=root;;p=path.dirname(p)){ chain.push(p); if(p===path.dirname(p)) break; }
    for(const p of chain.reverse()) {
      const st=await lstat(p); const sticky=p!==root && st.uid===0 && (st.mode&0o1000)!==0;
      if(!st.isDirectory() || (st.uid!==uid && st.uid!==0) || (!sticky && (st.mode&0o022)!==0) || (p===root && (st.uid!==uid || (st.mode&0o777)!==0o700))) fail('UNSAFE_DIRECTORY');
      if(p===root && rootDev!==undefined && (st.dev!==rootDev || st.ino!==rootIno)) fail('DIRECTORY_REPLACED');
      if(p===root && rootDev===undefined){rootDev=st.dev;rootIno=st.ino;}
    }
    if(await realpath(root)!==root) fail('UNSAFE_DIRECTORY');
  }
  await verifyDir();
  const safeFile=st=>st.isFile() && st.uid===uid && (st.mode&0o777)===0o600 && st.nlink===1 && st.dev===rootDev && st.size<=cap;
  async function load(name) {
    if(!recordName.test(name)) fail('INVALID_RECORD_NAME');
    const dest=path.join(root,name);
    const st=await lstat(dest); if(!safeFile(st)) fail('UNSAFE_JOURNAL_FILE');
    const f=await open(dest,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try {
      const actual=await f.stat(); if(!safeFile(actual) || st.ino!==actual.ino || st.dev!==actual.dev) fail('UNSAFE_JOURNAL_FILE');
      const buffer=Buffer.alloc(actual.size+1); let n=0;
      while(n<buffer.length){const {bytesRead}=await f.read(buffer,n,buffer.length-n,n); if(!bytesRead) break; n+=bytesRead;}
      if(n!==actual.size) fail('JOURNAL_CORRUPT');
      let a; try{a=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,n)));} catch{fail('JOURNAL_CORRUPT');}
      if(!a || Object.keys(a).length!==2 || !validRecord(a.record) || a.record.selector.profile!==profile || a.record.id+'.json'!==name || a.sha256!==digest(JSON.stringify(a.record))) fail('JOURNAL_CORRUPT');
      return a.record;
    } finally {await f.close();}
  }
  return Object.freeze({profile,
    async list(){
      await verifyDir(); const records=[]; let count=0; const directory=await opendir(root);
      for await(const entry of directory){
        if(++count>1152) fail('JOURNAL_LIMIT');
        if(tempName.test(entry.name)){if(!safeFile(await lstat(path.join(root,entry.name)))) fail('UNSAFE_JOURNAL_FILE');continue;}
        if(!recordName.test(entry.name)) fail('UNEXPECTED_DIRECTORY_ENTRY');
        if(records.length>=1024) fail('JOURNAL_LIMIT'); records.push(await load(entry.name));
      }
      return records.sort((a,b)=>a.id.localeCompare(b.id));
    },
    async put(r,expectedSeq){
      if(!validRecord(r) || r.selector.profile!==profile || r.seq!==expectedSeq+1) fail('INVALID_RECORD');
      await verifyDir(); const name=r.id+'.json', dest=path.join(root,name);
      let previous=null; try{previous=await load(name);}catch(e){if(e.code!=='ENOENT') throw e;}
      if((previous?.seq??-1)!==expectedSeq) fail('JOURNAL_REVISION_CONFLICT');
      const body=JSON.stringify({sha256:digest(JSON.stringify(r)),record:r});
      if(Buffer.byteLength(body)>cap) fail('JOURNAL_LIMIT');
      const d=await open(root,C.O_DIRECTORY|C.O_NOFOLLOW|C.O_RDONLY);
      const tmp=path.join(root,'.txn-'+randomUUID()+'.tmp'); let created=false;
      try {
        const dst=await d.stat(); if(dst.ino!==rootIno || dst.dev!==rootDev) fail('DIRECTORY_REPLACED');
        const f=await open(tmp,C.O_NOFOLLOW|C.O_CREAT|C.O_EXCL|C.O_WRONLY,0o600); created=true;
        try{await f.writeFile(body);if(!safeFile(await f.stat())) fail('UNSAFE_JOURNAL_FILE');await f.sync();}finally{await f.close();}
        await verifyDir(); await rename(tmp,dest); created=false; await d.sync();
      }finally{
        try{if(created){await verifyDir();await unlink(tmp);}}finally{await d.close();}
      }
    }
  });
}
