# 静态规则协议 v1

`scan(snapshot, config={})` 只读：无 I/O、宿主调用、执行候选代码、修改输入、授权或抑制。**接口只收已经校验的普通 JSON 数据，不是反序列化边界。** 外层使用项目 `schema/snapshot.json` 校验，识别来源并限制输入大小；切勿把插件自述/离线文件中的 `source: "host"` 当作可信来源。

## 规范化输入

- 根：`{profile, entries, complete, issues?}`。`complete` 描述当前假想启用集合是否收集完整；部分结果用 `false`。`issues` 是固定诊断码，不是原始报错；引擎不回显其内容。`enabled` 是该次对比集合内的布尔选择（真实生效、保存状态、计划启用不可混用）。扫描跳过 `enabled:false`。启用前由调用方组装一个新快照，不会实际启用。
- 条目：`{id,pkg,version?,enabled,scope?,source?,candidate?,aliases?,displayName?,resources?,deps?,bundle?,mutex?,singleton?,order?}`。`id` 是唯一寻址域内的实例 ID，不是包名。`pkg` 为规范包名，`version` 是精确版本或省略，**不可用 profile 顶层版本代替**。`scope` 缺省为该 profile 的默认域（内部名字 `profile`）；若无法确定和其他目标是否同域，适配器须将快照标为不完整或省略该资源。`source:"host"` 仅由可信宿主层赋予；其他按 `declaration` 处理。若宿主混合报告了实测与自述，该整个条目采用较弱来源。`candidate:true` 始终不产生 host 来源。
- `aliases`：规范化、确属和 `id` 同一解析域的可寻址别名。`displayName` 仅表示可选展示文本，不具有排他性。`bundle`：`ok`（通过了输入层能做的检查，不等于已挂载）、`missing/invalid/duplicate/unsafe`（问题已确认）、`unknown` 或 `not-applicable`（普通依赖）。`duplicate` 表示对应声明在原始输入中重复，不能靠 JS 对象重建；解析器也可在更早阶段安全拒绝重复键。
- `deps`: `{name,range,actual?,optional?}[]`。`actual` 字符串是**该消费者**的实际解析版本，`null` 是已确认缺失，省略才是不知道；可选依赖缺失不报，若已安装则检查版本。
- `mutex: string[]` 引用同域其他条目 ID；`singleton:true` 声明同一域、同一包最多一个启用实例，非必填约束。`order: {before:string,soft?:boolean}[]` 方向是 **本条目 → 必须在它之后的条目**，不是反向；`soft:true` 表示偏好。引用目标必须在同域唯一。没有列表应省略，确认完整且为空才提供 `[]`。`displayName`、`singleton` 缺省表示没有这项附加声明。
- `resources: {kind,key,scope?,exclusive?,access?,context?,protocol?,terminal?,directory?}[]`。`scope` 优先于条目域；键比较区分大小写，**引擎不擅自折叠大小写、翻译、解析文件路径或展开环境变量**。上游先按被观察系统规范化到同一表示。`exclusive:true` 即此注册者要求排他；双方明确 `false` 才视为可共享，缺失不是共享许可。`access` 为 `read`/`write`，本模型中的排他写表示与其他写者争用（不代表屏蔽读取）。

| 维度 / coverage 键 | 输入与规则 ID | 分级与局限 |
| --- | --- | --- |
| 标识 `identity` | `id.duplicate`, `alias.duplicate`, `name.shared` | 同域 ID/别名歧义 blocker；显示名共享 info。不同实例合法，单包名相等不会触发。 |
| 命令 `commands` | `command` 键含完整子命令链；`shortcut` 键含平台/规范修饰键。`command.exclusive`, `shortcut.exclusive` | 同域同键有排他要求为 blocker；`context` 是互斥的生效域 ID，`*` 全局，缺失产生 `shortcut.overlap` warning。不同互斥上下文不报。 |
| 配置 `config` | `config` 键是同一所有权域内完整键；`config.exclusive` | 两写者且至少一方要求排他才是 blocker；读者、不同叶子不当成冲突。 |
| 路由/菜单 `routes` | `route` 键 `METHOD /path`；`menu` 键含父 ID 与稳定菜单 ID。`route.exclusive`, `menu.exclusive`, `route.overlap` | 精确排他冲突 blocker；只在同 HTTP 方法、同段数、逐段可重叠时将两个不同的简单路由标为 warning；仅支持字面段、`:name`。可选段、通配符、宿主特有匹配等不证明不重叠，标记 partial。 |
| 事件/生命周期 `events` | `event` 表订阅，`emit` 表产生，`hook` 表生命周期；同事件可有任意订阅者。`event.protocol`, `hook.terminal`, `hook.exclusive` | 声明的 `protocol` 不同或同名钩子中存在终止型 `terminal:true` 为 warning，独占 hook 为 blocker。不同协议标识不必然导致运行时失败；无法预测监听函数实际行为。 |
| 依赖 `dependencies` | `dep.missing`, `dep.version`, `dep.unknown` | 必需项确认缺失或有限版本求值确定不满足为 blocker；未知实际版本、复杂范围均 warning 且 partial。 |
| 装配声明 `bundle` | `bundle.missing/invalid/duplicate/unsafe` | blocker 指向候选或缺陷包，不选其他插件停用。`unknown` 只影响覆盖。 |
| 活动实例 `profile` | `profile.mutex`（resource=`mutual-exclusion`），`profile.singleton`（`single-instance`） | 同域实例满足明确约束，双方均宿主证据才 blocker；声明来源 warning。重复配置行 ID 在 `identity` 报告，未声明 singleton 的多实例不冲突。 |
| 写入/能力 `writes` | `path`, `env`, `capability`；`.exclusive`, `path.overlap` | 比较路径标识、变量名、能力名，不涉及内容/值。同一排他写为 blocker；`path.directory:true` 针对后代路径的可能争用 warning。上游须转换为 `/` 分段的规范键；不解析真实链接，不猜目录。 |
| 顺序 `order` | `order.cycle`, `order.soft`, `order.unknown` | 硬环 blocker，含软约束的环 warning，`subjects` 按环方向排序；不唯一/无法解析的目标 warning 且 partial。先剥离无环节点，再有预算地找短见证；提供见证而不枚举全部简单环。不会根据失败或 pending 推断因果。 |

精确键匹配的规则中，不明排他性或不明写方式会产生 `<kind>.overlap` warning 而非确定冲突；双方确认共享则不报。不扫描任意插件源码，不试验运行态副作用；对单一条目内部重复注册不作跨条目裁决。资源列表为空不等于审查了实际 JS。

### 有限 SemVer

支持严格 `major.minor.patch`、`=`精确值（精确预发布可比较，忽略 build 元数据）、`*`（不匹配预发布）、稳定版本的 `> >= < <= ^ ~` 及以空白相交的最多八个完整条件。`^0.2.3` 不跨 `0.3.0`；`^0.0.3` 只匹配同一 patch；`~1.2.3` 不跨 minor。缺段、`v` 前缀、x-range、`||`、连字符范围、别名、分支、超出安全整数的版本、预发布关系范围均 `unknown`，不擅自降为不兼容。输入层不能从 lockfile 或宿主可靠解析实际版本时保留未知。此实现不是 npm semver 的替代品。

### 输出与预算

`{findings,coverage,incomplete,issues}`。每项 finding 有 `rule`、`severity`、`scope`、`resource`、`subjects:[{id,pkg,version}]`（未知版本为 `null`）、`source`，可含规则专用 `evidence`。`blocker`=按这些输入确定不满足约束，`warning`=可疑/不确定，`info`=非处置性提示。`source:'declaration'` 的 blocker 仍只是**在声明为真的前提下**的判断，不能作为自动停用证据。见证提供可读资源和双方身份；同键报告按输入顺序呈现。排查先确认具体作用域/原始声明；收到依赖问题先修正约束或解析结果，顺序问题先复核环上硬约束，均不建议按加载先后盲目关闭插件。

`coverage` 对十个维度分别给出 `{status:'complete'|'partial',reasons:string[]}`；complete 仅限于本次规范化输入和各规则明写的模型。未提供资源、未声明依赖、未知版本等会按维度降级；快照声明不完整、包含输入诊断、超预算或形状不符，会令全部维度 partial。`incomplete` 是任一 partial 的合取否定（即任一维不完整即为 true）。有 finding 仍可能不完整，无 finding 也不代表无冲突。

固定上界：1,000 个条目，活动条目的别名、资源、依赖、互斥、顺序声明合计 20,000 项；对应 `config.limits.maxEntries/maxResources` 只能收紧。最多 100,000 次高成本成对/图遍历比较、1,000 条 finding、5,000 个输出 subject。输入计数超限不假装整批已检查；扫描中超限保留已有发现并给出 `work-limit`/`output-limit`。所有 `issues` 只返回固定码，绝不转发原始错误或环境值。未做签名验证、依赖求解、动态路由匹配或 Host 全量枚举；覆盖不完整禁止自动处理。
