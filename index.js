import { check, validateConfig } from './src/service.js';
import { DshHostAdapter, checkSignal } from './src/host/adapter.js';

const toolName = 'dsh_conflict_guardian_check';
const dimensions = ['identity','commands','config','routes','events','dependencies','bundle','profile','writes','order'];
const knownIssues = new Set(['host-loader-only','host-profile-unavailable','host-loader-unavailable',
  'host-entry-limit','host-specifier-unsupported','host-id-unsupported','host-gate-unknown',
  'host-entry-unavailable','host-iteration-failed','work-limit','output-limit']);

// Both the canonical tool value and its renderer are visible to callers. Never
// include profile/row names, exception messages, suppression reasons, or paths.
function summary(snapshot, report) {
  const coverage = Object.fromEntries(dimensions.map(k => [k,
    report.coverage[k]?.status === 'complete' ? 'complete' : 'partial']));
  const duplicateIds = report.findings.filter(f => f.rule === 'id.duplicate').length;
  return JSON.stringify({partial:report.incomplete, entries:snapshot.entries.length,
    count:report.count, coverage, issues:report.issues.filter(code => knownIssues.has(code)),
    diagnostics: duplicateIds ? [{rule:'id.duplicate', count:duplicateIds,
      advice:'Review duplicate enabled entry IDs in the Loader tree before changing the profile.'}] : [],
    nextStep:'Loader entries only. For versions, bundle declarations, and other scopes, use an explicit offline preflight. No changes were made.'});
}

export function apply(ctx, rawConfig = {}) {
  const config = validateConfig(rawConfig);
  const adapter = new DshHostAdapter(ctx);
  function scan(signal) {
    const snapshot = adapter.snapshot(config.limits, signal);
    try {
      const text = summary(snapshot, check(snapshot, config));
      checkSignal(signal);
      return text;
    } catch {
      checkSignal(signal);
      throw new Error('GUARDIAN_CHECK_FAILED');
    }
  }
  if (config.scanOnMount) {
    try { ctx.logger.info(scan()); }
    catch { ctx.logger.warn('GUARDIAN_STARTUP_CHECK_FAILED'); }
  }
  // Late tools service is optional; its scoped child owns the registration.
  ctx.inject(['tools'], child => {
    if (child.tools.get(toolName) !== undefined) {
      child.logger.warn('GUARDIAN_TOOL_NAME_IN_USE');
      return;
    }
    child.tools.register({
      name:toolName,
      description:'Read-only partial conflict check of this Host Loader. Returns counts and rule IDs, not an installation approval.',
      parameters:{type:'object', properties:{}, additionalProperties:false},
      output:{schema:{type:'string'}, render:(_args, text) => [{type:'text', text}]},
      async execute(args, exec) {
        if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) throw new Error('GUARDIAN_NO_ARGUMENTS');
        return scan(exec.signal);
      }
    });
  });
  // [TODO: 对齐实际 DSH SDK 钩子]
  // No universal install veto, enable interceptor, authorized writer or restore endpoint.
}
