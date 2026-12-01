// Presentation only: raw keys stay inside the evaluator for exact policy matching.
// No system paths, free-form scopes, profile names or caller diagnostics in CLI logs.
const tips = {
  id:'为两个挂载行分配不同的条目 ID。',alias:'给别名分配不同的绑定。',name:'核对展示名；同名本身不妨碍运行。',command:'核对命令注册者、子命令及独占声明。',shortcut:'核对平台、按键和生效上下文。',config:'核对命名空间的所有者与读写方式。',route:'核对 HTTP 方法、路径模板及路由优先级。',menu:'在同一父菜单下核对菜单键。',event:'核对事件协议；多个订阅者本身不构成冲突。',hook:'核对独占钩子及提前结束调用链的处理器。',dep:'向宿主核实实际解析版本；不要用顶层包版本代替。',bundle:'核对 bundle 声明、patch 路径与文件类型。',profile:'核对实际挂载条目与互斥声明，勿按包名批量停用。',path:'核对两方写入范围和目录所有者。',env:'核对环境变量名和写入者，不要收集变量值。',capability:'核对能力是否只允许一个提供者。',order:'核对 before 边，优先调整软顺序约束。'
};
export function advice(rule) { return tips[rule.split('.')[0]] ?? '核对相关条目的静态声明与宿主证据。'; }
export function forConsole(report, entries=[]) {
  const refs = new Map();
  // Refer back to one-based snapshot rows, without logging the identity itself.
  const rows = new Map();
  if(entries.length<=1000) for (let i=0;i<entries.length;i++) { const e=entries[i]; if(!e) continue; const k=JSON.stringify([e.pkg,e.version??null,e.id]); rows.set(k,rows.has(k)?'ambiguous':`row#${i+1}`); }
  function entryRef(e) { const identity=[e.pkg,e.version,e.id]; return rows.get(JSON.stringify(identity)) ?? ref('entry',identity); }
  function ref(kind,value) {
    const key=JSON.stringify([kind,value]);
    if(!refs.has(key)) refs.set(key,`${kind}#${refs.size+1}`);
    return refs.get(key);
  }
  // This is deliberately not a regex-based guess whether a string is a secret.
  // Pseudonyms are local to a single rendered report; never authorize against them.
  return {...report,profile:ref('profile',report.profile),issues:report.issues.map(s=>known.has(s)?s:'input-diagnostics').filter((s,i,a)=>a.indexOf(s)===i),
    findings:report.findings.map(f=>({rule:f.rule,severity:f.severity,source:f.source,scope:ref('scope',f.scope),resource:ref('resource',f.resource),subjects:f.subjects.map(e=>({entry:entryRef(e)})),advice:advice(f.rule)}))};
}
const known = new Set(['work-limit','output-limit','inventory-limit','entry-limit','declaration-limit','no-profile-snapshot','candidate-mount-id-unknown','snapshot-partial','input-diagnostics']);
