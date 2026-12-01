# 单条目隔离与可验证的恢复

**本模块是独立协议，不是 rc.5 的写 SDK。当前真实 DSH 只报告，不会因 `mode: apply` 而获得停用权限。** 没有经审查、满足下述契约的真实宿主，不能装配执行器。Windows 拒绝内置文件日志，不回退到内存日志、临时目录、`chmod` 或 shell。测试替身不进入宿主入口。

## 调用与信任边界

`src/transaction/index.js` 导出 `createTransactionEngine({host,journal,validateConfig?})`、`openFileJournal(trustedPrivateDir,profile)`。内部服务构造它们；不向用户输入、工具参数或候选插件开放依赖注入。未指定校验器时从 `../service.js` 加载 `validateConfig(raw)`。只能从受信宿主 `lease.readPolicy()` 读取原始策略，不得合并请求参数。仅提供方法：

- `disable({profile,target,peer,rule,resource})`：这是**查询条件**而非 finding。target/peer 均为精确 `{id,pkg,version}`。多余字段（包括 findings、policy 或权限）无效。检查新快照的同域、身份、反依赖、核心/管理/守卫保护与可信 blocker。完整证据缺失则不写备份，也不调用宿主变更。
- `restore(id,profile)`：仅处理 `isolated` 记录。重新检查独立 `restore` 允许项、原隔离操作所有权、原保存/运行态及重新启用模拟；检查不通过则不作变更。对方卸载可以消除冲突，但授权仍针对记录中的原始双方。
- `history(profile)`：只读。`recover(id,profile)` 用于处置**未完成**的已授权操作；只对账/补偿，不重放正向操作。撤销授权转为不写；`manual` 冻结（不得通过改日志强制恢复）。

只有 `mode==='apply'` 且 `allowActions` 精确匹配 profile + 双方三元身份 + rule + resource + action 才可动作。报告、扫描、候选自述不能触发操作。报告模式不构造文件日志。调用方只应将 `disable` 的 `isolated` / `restore` 的 `restored` 视为相应成功；例如 restore 返回 `isolated` 说明恢复失败、隔离已原样保留；返回 `manual` 或抛出 I/O 错误代表需要对账，不可声称恢复成功。

## 受信宿主必须提供的原语

以下是本项目协议，不是已存在的 DSH API 名称：

|接口|必须保证的语义|
|---|---|
|`host.protocol`、`withProfileLease(profile, fn)`|协议值 `guardian-conditional-v1`；跨会话、跨进程的排他租约，覆盖**所有**该 profile 的守卫事务及日志读改写；进程死亡释放并 fencing 旧操作者。不能以进程内 JS 锁冒充跨进程锁。外部 profile 写者要么受同一锁约束，要么导致下面 CAS 失效。|
|`lease.readPolicy()`|当前管理员策略；执行前捕获且变更纳入 revision。宿主必须独立实施用户授权与审批。|
|`lease.snapshot({selector,simulate})`|新鲜、白名单投影的 `profile, complete, revision, entries, findings`。`complete` 必须涵盖所有作用域、遮蔽、多实例、保护和反依赖闭包。唯一字符串 revision 是**非秘密**、可随更改失效的世代标识，不得返回凭据。`entry` 给出 identity、`protected/core/guardian/management/writable`、`state`、`reverseDependents`。`simulate` 非空时给出当前实际 entry 状态，另用 `simulated, safeToRestore, findings` 指示虚拟启用的全量影响。冲突条目须由宿主基于经过核实的注册/策略重新计算，具备与 selector 相同的字段及 `source:'host-verified',severity:'blocker',definite:true`。封装用户传入的 JSON 并贴标签绝不是核实。|
|`lease.change({id,selector,action,expectedRevision,expectedOwner,from,to})`|单条目原子条件操作：同一提交内复核策略、身份与保护、整个快照世代、原状态、所有权、反依赖/恢复模拟，拒绝需级联或需要重启才受控的操作。首次隔离 expectedOwner 为 null（无既有隔离），恢复须为原隔离 UUID。UUID 同时是宿主持久幂等键，**在副作用发生前或与副作用同事务**建立可查询凭据。不可出现结果返回后才执行的晚到写。仅 `'applied'` 表示宿主确认实际应用；仍须读回。|
|`lease.inspectMutation({id,selector})`|从宿主持久账本而非本地猜测得到 `kind: owned/never/undone/other/unknown`、当前 `current` 三元状态及非秘密 `generation`。只有 `owned` 证明当前最后一次变更仍属于本操作；即使用户手工改回同一值，也必须失效。`never` 证明从未产生副作用且不能晚到生效；`undone` 证明本特定操作已被条件补偿。完全成功的 restore 保留收据，但不应形成阻碍将来隔离的新“隔离所有权”。|
|`lease.undo({id,selector,expectedRevision,expectedOwner,expectedGeneration,to})`|在同一提交中确认所有者和世代、身份/版本、安全与权限未变；精确恢复开始前 override（含 inherit）、保存态、运行态及先前所有权；幂等且有独立可查的 `undone` 结果。不能精确恢复前态的条目必须在 snapshot 时令 `writable:false`。|

所有 capability 均必须预先由受信装配方验证，不因方法同名或字符串协议标签就自动信任第三方对象。公开的列表与 toggle 接口本身不满足要求。未知处 fail closed，不读取用户配置文件或 loader 私有数据来伪造世代。

## 备份、故障、并发

每个记录 v1 持久化 ID、精确 selector、非秘密 baseRevision、目标原态 `{override:inherit|enabled|disabled,saved:boolean,running:boolean}`、恢复操作 ID、单调 seq 及带时间的转换日志。仅支持原本有效启用且运行的条目，期望隔离态为 `disabled,false,false`。不保存完整配置、环境变量、插件源码和自由文本异常。调用方仅允许非敏感、稳定的资源键，禁止将凭据、参数串当作资源键或 revision。

```
prepared ── 成功并读回 ──> isolated ── 通过恢复预检 ──> restoring ── 成功并读回 ──> restored
    └─ 失败/中断 ──> undoDisable ── 已核实补偿 ──> rolledBack
                                                        
restoring ── 失败/中断 ──> undoRestore ── 已核实补偿 ──> isolated
上述补偿中所有权不明、CAS 被拒、保护/反依赖不明或无法核验 ──> manual
```

先 `prepared` / `restoring` 落盘，再请求宿主。补偿前也先落盘。宿主与文件系统不是同一事务：进程中断后在新租约下读取记录，按持久收据判断“从未生效／仍属我／已撤销／不明”；不会因看到后态相同就覆盖。补偿只撤销原来被授权的单个操作，不等于正常重新启用。未完成或 manual 记录阻断同 profile 的新动作。日志损坏、磁盘满、锁失效时停止，管理员应在独占维护窗口配合宿主审计核对，不自动删日志或清锁。

## 文件日志信任前提与限制

- `openFileJournal` 只接收由宿主预置的**独占、每 profile 一个、本地 POSIX 文件系统**目录。路径绝对且规范，最终目录属当前有效 UID、权限恰 `0700`，祖先不允许 symlink 和不可信写入；允许 root-owned sticky 临时父目录用于测试。根目录、共享目录、网络文件系统、恶意同 UID 进程不在支持范围。宿主负责确认挂载及访问控制；这些可信前提无法证明则不创建写适配器。SHA-256 用于发现损坏，不是抗同 UID 篡改签名。
- 文件名由校验过的 UUID 派生；拒绝意外项目、链接、非普通文件、不安全权限或 owner、超限与校验不符。原状态先备份入单条 JSON；随后每次转换完整保留事件并用同目录 `O_EXCL` 的 `0600` 临时文件 → 文件 fsync → rename → 目录 fsync 原子替换。CAS seq 仅是额外检查，跨进程序列化必须由宿主租约提供。合法未发布的临时文件不算已提交记录，积累超限即停止。每 profile 最多 1024 条，无自动回收。
- Windows 的 Node mode 位不证明 ACL，且无法提供同等的无 reparse/目录 fsync 保证。故 `win32` 直接返回 `UNSUPPORTED_JOURNAL_PLATFORM`，不尝试探测目录。在 Windows 上的内存测试只验证协议语义，不证明文件日志可靠。其他平台也必须具备受支持、已实测的本地文件系统；离线、只读检查不依赖此日志。

## 验证入口

`node --test test/transaction.test.js`。测试仅对自研模拟宿主和临时夹具执行；涵盖授权分离、伪造证据、部分提交、用户并发变更、崩溃后的逆操作及 Windows 拒绝。POSIX 持久化用例仅在 POSIX 上运行。未使用真实 profile、未绑定生产 rc.5 写能力。卸载插件前先在受支持宿主独占核实并处理仍隔离/未决的记录；卸载本身不自动恢复或擦除日志。
