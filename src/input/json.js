// Strict JSON with bounded input and duplicate detection before object construction.
export const INPUT_LIMITS = Object.freeze({ maxManifestBytes: 262144, maxDepth: 32 });
export function invalid(code) { return Object.assign(new Error(code), { code }); }
export function limitOf(options, key) {
  const n = options?.[key] === undefined ? INPUT_LIMITS[key] : options[key];
  if (!Number.isSafeInteger(n) || n < 1 || n > INPUT_LIMITS[key]) throw invalid('INPUT_LIMIT_INVALID');
  return n;
}
export function parseBoundedJson(input, limits = {}) {
  const bytes = limitOf(limits, 'maxManifestBytes'), depth = limitOf(limits, 'maxDepth');
  let s;
  if (typeof input === 'string') {
    if (input.length > bytes || Buffer.byteLength(input) > bytes) throw invalid('INPUT_TOO_LARGE');
    s = input;
  } else if (input instanceof Uint8Array) {
    if (input.byteLength > bytes) throw invalid('INPUT_TOO_LARGE');
    try { s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input); }
    catch { throw invalid('INPUT_UTF8_INVALID'); }
  } else throw invalid('INPUT_TYPE_INVALID');
  let i = 0;
  const ws = /[\x20\t\r\n]*/y, number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const fail = () => { throw invalid('INPUT_JSON_INVALID'); };
  const space = () => { ws.lastIndex = i; ws.test(s); i = ws.lastIndex; };
  const string = () => {
    if (s[i] !== '"') fail();
    const start = i++;
    while (i < s.length) {
      const ch = s[i++];
      if (ch === '\\') i++;
      else if (ch === '"') {
        try { return JSON.parse(s.slice(start, i)); } catch { fail(); }
      }
    }
    fail();
  };
  const value = (level) => {
    space();
    const opener = s[i];
    if (opener === '"') return string();
    if (opener === '{' || opener === '[') {
      if (level > depth) throw invalid('INPUT_TOO_DEEP');
      const object = opener === '{', out = object ? {} : [], end = object ? '}' : ']';
      i++; space();
      if (s[i] === end) { i++; return out; }
      while (i < s.length) {
        if (object) {
          const key = string();
          if (Object.hasOwn(out, key)) throw invalid('INPUT_DUPLICATE_KEY');
          if (['__proto__', 'constructor', 'prototype'].includes(key)) throw invalid('INPUT_KEY_UNSAFE');
          space(); if (s[i++] !== ':') fail();
          out[key] = value(level + 1);
        } else out.push(value(level + 1));
        space(); const sep = s[i++];
        if (sep === end) return out;
        if (sep !== ',') fail();
        space();
      }
      fail();
    }
    for (const [literal, result] of [['null', null], ['true', true], ['false', false]]) {
      if (s.startsWith(literal, i)) { i += literal.length; return result; }
    }
    number.lastIndex = i;
    const match = number.exec(s);
    if (!match) fail();
    i = number.lastIndex;
    const n = Number(match[0]);
    if (!Number.isFinite(n)) throw invalid('INPUT_NUMBER_INVALID');
    return n;
  };
  const out = value(1); space(); if (i !== s.length) fail(); return out;
}
