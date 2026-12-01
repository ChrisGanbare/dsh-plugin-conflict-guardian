// Deliberately partial npm range evaluator: null means unknown, never compatible.
const number = '(0|[1-9][0-9]*)';
const ident = '[0-9A-Za-z-]+';
const version = new RegExp(`^${number}\\.${number}\\.${number}(?:-(${ident}(?:\\.${ident})*))?(?:\\+${ident}(?:\\.${ident})*)?$`);
function parse(text) {
  if (typeof text !== 'string' || text.length > 128) return null;
  const m = version.exec(text);
  if (!m || m[0] !== text) return null;
  const nums = m.slice(1, 4).map(Number);
  if (!nums.every(Number.isSafeInteger)) return null;
  const pre = m[4]?.split('.') ?? [];
  if (pre.some(x => /^0[0-9]+$/.test(x))) return null;
  return {nums, pre};
}
function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
export function satisfies(actual, range) {
  const v = parse(actual);
  if (!v || typeof range !== 'string' || range.length > 256) return null;
  const spec = range.trim();
  if (spec === '*') return !v.pre.length;
  const terms = spec.split(/\s+/);
  if (terms.length > 8 || !spec) return null;
  let result = true;
  for (const term of terms) {
    const [,op,raw] = /^(>=|<=|>|<|=|\^|~|)(.*)$/.exec(term) ?? [];
    const ref = parse(raw);
    if (!ref) return null;
    const d = cmp(v.nums, ref.nums);
    if (!op || op === '=') {
      result = result && d === 0 && v.pre.join('.') === ref.pre.join('.');
      continue;
    }
    // We support exact prerelease pins, not prerelease range admission rules.
    if (ref.pre.length || v.pre.length) return null;
    if (op === '^' || op === '~') {
      const index = op === '~' ? 1 : ref.nums[0] ? 0 : ref.nums[1] ? 1 : 2;
      result = result && d >= 0 && v.nums.slice(0, index + 1).every((n,i) => n === ref.nums[i]);
    } else result = result && ({'>': d > 0, '<': d < 0, '>=': d >= 0, '<=': d <= 0})[op];
  }
  return result;
}
