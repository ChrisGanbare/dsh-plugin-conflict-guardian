// Projection verified against @deepseek-ai/cordis-plugin-loader in DSH 0.2.2-rc.5.
// Module specifiers are not installed-package identities. Keep only simple package roots.
const packageRoot = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const label = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const safe = (value, re, limit) => typeof value === 'string' && value.length <= limit && re.test(value) && value.trim() === value;

export function checkSignal(signal) {
  if (signal?.aborted) throw new Error('GUARDIAN_CANCELLED'); // Do not forward signal.reason.
}

// Entry.disabled may execute a !!js expression (including in an ancestor). Observe
// a literal true on any row or a static gate on a proven top-level row. Root
// group identity alone is not enough: a nested EntryTree can also have a root.
function staticEnabled(entry, loader, id) {
  const gate = entry.options.disabled;
  if (gate === true) return false;
  if (gate !== undefined && gate !== false) return undefined;
  return entry.parent && entry.parent === loader.root && id === entry.options.id ? true : undefined;
}

export class DshHostAdapter {
  constructor(ctx) { this.ctx = ctx; }

  snapshot(limits, signal) {
    checkSignal(signal);
    const issues = new Set(['host-loader-only']);
    let profile = 'unavailable';
    try {
      const name = this.ctx.get('profileContext')?.name;
      if (safe(name, label, 128)) profile = name;
      else issues.add('host-profile-unavailable');
    } catch { issues.add('host-profile-unavailable'); }
    const entries = [];
    let visited = 0;
    try {
      const loader = this.ctx.get('loader');
      if (!loader || typeof loader.entries !== 'function') issues.add('host-loader-unavailable');
      else for (const entry of loader.entries()) {
        checkSignal(signal);
        if (++visited > limits.maxEntries) { issues.add('host-entry-limit'); break; }
        try {
          if (entry.options.group === true) continue;
          const pkg = entry.options.name;
          if (!safe(pkg, packageRoot, 214)) { issues.add('host-specifier-unsupported'); continue; }
          const id = entry.id;
          if (!safe(id, label, 256)) { issues.add('host-id-unsupported'); continue; }
          const enabled = staticEnabled(entry, loader, id);
          if (enabled === undefined) { issues.add('host-gate-unknown'); continue; }
          entries.push({id, pkg, enabled, source:'host'});
        } catch { issues.add('host-entry-unavailable'); }
      }
    } catch { issues.add('host-iteration-failed'); }
    checkSignal(signal);
    // Never assert that Loader entries exhaust preset compositions or declarations.
    return {profile, entries, complete:false, issues:[...issues]};
  }
}
