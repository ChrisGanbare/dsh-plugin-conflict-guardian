import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { invalid, limitOf, parseBoundedJson } from './json.js';

const win = process.platform === 'win32';
const reserved = /^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]) *(?:\.|$)/i;
function validSegment(s) {
  return s && s.length <= 255 && !/[\x00-\x1f\x7f<>:"|?*\\/]/u.test(s) && !/[. ]$/.test(s) && !reserved.test(s);
}
// These APIs take explicit, local paths in an operator-controlled, stable directory.
// Never promote them to network/request parameters or unattended hostile-tree readers.
export function localPath(input) {
  if (typeof input !== 'string' || input.length > 4096 || !path.isAbsolute(input)) throw invalid('INPUT_PATH_UNSAFE');
  const s = win ? input.replaceAll('/', '\\') : input;
  if (win ? !/^[A-Za-z]:\\(?!\\)/.test(s) : !/^\/(?!\/)/.test(s)) throw invalid('INPUT_PATH_UNSAFE');
  const root = path.parse(s).root, parts = s.slice(root.length).split(path.sep);
  if (parts.length > 64 || !parts.every(validSegment)) throw invalid('INPUT_PATH_UNSAFE');
  if (!win && ['proc', 'sys', 'dev'].includes(parts[0])) throw invalid('INPUT_PATH_UNSAFE');
  return s;
}
export function patchSegments(value) {
  if (typeof value !== 'string' || value.length > 512) throw invalid('INPUT_PATH_UNSAFE');
  const s = value.startsWith('./') ? value.slice(2) : value;
  const parts = s.split('/');
  if (parts.length > 16 || !parts.every(p => validSegment(p) && /^[a-z0-9_-][a-z0-9._-]*$/i.test(p)) || !/\.ya?ml$/i.test(parts.at(-1))) throw invalid('INPUT_PATH_UNSAFE');
  return parts;
}
const sameId = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a, b) => sameId(a,b) && a.nlink === b.nlink && a.mode === b.mode && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
function publicError(e) {
  if (typeof e?.code === 'string' && e.code.startsWith('INPUT_')) return e;
  if (e?.code === 'ENOENT') return invalid('INPUT_NOT_FOUND');
  return invalid('INPUT_UNAVAILABLE');
}
export async function inspect(pathname, directory = false) {
  try {
    const p = localPath(pathname), root = path.parse(p).root, parts = p.slice(root.length).split(path.sep);
    let current = root;
    const chain = [];
    // Check every component before asking the OS to look below it. Never recurse.
    for (let i = 0; i <= parts.length; i++) {
      if (i) current = path.join(current, parts[i-1]);
      const st = await lstat(current, { bigint: true });
      if (!st.ino || st.isSymbolicLink()) throw invalid('INPUT_PATH_UNSAFE');
      if (i < parts.length || directory) {
        if (!st.isDirectory()) throw invalid('INPUT_PATH_UNSAFE');
      } else if (!st.isFile() || st.nlink !== 1n) throw invalid('INPUT_PATH_UNSAFE');
      chain.push(st);
    }
    // Refuse aliases, 8.3 spellings and unexpected reparse redirections too.
    const resolved = await realpath(p);
    if (resolved !== p && !(win && resolved.slice(1) === p.slice(1) && resolved[0].toUpperCase() === p[0].toUpperCase())) throw invalid('INPUT_PATH_UNSAFE');
    return chain;
  } catch (e) { throw publicError(e); }
}
export function checkChain(before, after, directory = false) {
  if (before.length !== after.length || before.some((st,i) => !(i === before.length - 1 && !directory ? sameFile : sameId)(st, after[i]))) throw invalid('INPUT_CHANGED');
}
export async function readBoundedJsonFile(filename, limits = {}) {
  const p = localPath(filename);
  if (!/\.json$/i.test(p)) throw invalid('INPUT_PATH_UNSAFE');
  const cap = limitOf(limits, 'maxManifestBytes'); limitOf(limits, 'maxDepth');
  let fd;
  try {
    const chain = await inspect(p), expected = chain.at(-1);
    if (expected.size > BigInt(cap)) throw invalid('INPUT_TOO_LARGE');
    fd = await open(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await fd.stat({ bigint: true });
    if (!opened.isFile() || !sameFile(expected, opened)) throw invalid('INPUT_CHANGED');
    checkChain(chain, await inspect(p));
    const buf = Buffer.alloc(Number(expected.size) + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await fd.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (BigInt(n) !== expected.size || !sameFile(expected, await fd.stat({ bigint: true }))) throw invalid('INPUT_CHANGED');
    checkChain(chain, await inspect(p));
    return parseBoundedJson(buf.subarray(0, n), limits);
  } catch (e) { throw publicError(e); }
  finally { if (fd) await fd.close().catch(() => { throw invalid('INPUT_UNAVAILABLE'); }); }
}
