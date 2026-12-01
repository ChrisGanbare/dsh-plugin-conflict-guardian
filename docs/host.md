# Host 检查的能力边界（DSH 0.2.2-rc.5）

**这是只读的可见条目检查，不是安装许可。** 默认为每次挂载执行一次；`scanOnMount:false` 关闭这条启动日志，不影响手动检查。`dsh_conflict_guardian_check({})` 重新读取当前 Loader，不复用启动结果。`mode:"apply"` 也不会使 Host 写入。工具只返回固定诊断码、覆盖状态、计数和建议；`entries` 是成功投影的行数，不是已启用或已安装包数。零个 blocker 并不代表无冲突。

## 读取什么

- `ctx.get('loader')?.entries()` 递归枚举 Loader 行；组不作为插件，最多检查 `limits.maxEntries` 个节点（另取一个判断截断；包括被跳过的组）。此上限约束适配器消费的节点数，不保证 SDK 内部迭代器无需分配。快照里的标识为 `entry.id`（包括树前缀），仅接受简单包根 specifier；不解析路径、子路径、别名或版本。
- 本地 `disabled:true` 足以确认停用；仅在条目所属组就是 `loader.root`，且公开 `entry.id` 等于本地 `options.id` 时，才将缺省或 `false` 标为启用。其余无法静态证明的行（包括表达式和普通嵌套行）跳过，报告 `host-gate-unknown`。不读 `entry.disabled`，不计算表达式，不顺着 Fiber 链找祖先。布尔值只表示配置启用，不保证成功加载。
- 可选 `profileContext.name` 仅用于内部快照；缺失时使用哨兵和诊断。不枚举 profile 目录、配置、覆盖层、环境变量或子进程，不输出 profile 名、包名、资源、路径、异常内容或 suppressions。版本、声明清单、命令、依赖、实际资源和精确层不从 Loader 名字推断；所有 Host 扫描都为 partial。假服务的重复 ID 用例验证了能对可见证据计数，不表示 Loader 一定保留所有重名源声明。
- `ctx.inject(['tools'], ...)` 在工具服务可用的作用域注册一次，不注册写操作。全局视图中有同名工具则跳过；同层注册器会在写入前拒绝重名。适配器不删除工具、不尝试接管名字或重新注册。上下文负责生命周期清理。不同 agent 层仍可能各有同名工具，SDK 允许遮蔽；无跨层唯一性保证。输入架构禁止参数；执行入口复核；读取前、中及返回前观察 `AbortSignal`，不输出取消原因。扫描是限量同步操作，不能保证正在执行的 JavaScript 被异步中断。

## 本机 SDK 证据

下表路径相对于已安装 `@deepseek-ai` 包目录。没有用未验证的在线 API，也没有在真实 profile 挂载本插件。

| 契约 | 已核实的来源 |
|---|---|
| Loader 树的根及迭代；嵌套 ID 与 `:` 的歧义 | `cordis-plugin-loader/src/config/tree.ts:43–70,88–115`；`config/entry.ts:67–95`；同树的根组和所有者见 `config/group.ts:6–29`。`entry.disabled` 可执行 `!!js`，不得读；`resolve(id)` 不可作为写目标依据。 |
| profile 名与库存边界 | `dsh-app-boot/src/profile-context.ts:14–36`；`dsh-host-plugin-inventory/src/index.ts:50–120` 暴露 Remote `pluginInventory/list`，不是本地 `ctx.pluginInventory.list()`；其投影和 composition 不作为本适配器输入。 |
| Host 插件、原生工具 | `dsh-agent-preset/skills/dsh-doc/references/host-plugin.md:58–65`、`cordis/src/context.ts:25–32`；`dsh-tools/src/schema.ts:555–602` 为 `defineTool` 的输出形式，`dsh-tools/src/contracts.ts:16–40` 为 renderer 契约；`dsh-tools/src/index.ts:128–153,229–241` 为原生注册及全局视图。名称先在 `dsh-scope/src/store.ts:43–53` 检查后才写入。 |
| 展示资源 | 同一 `host-plugin.md:20–54`。本包 patch 插入根包一行；导出中英文 `meta.title/description`、`./icon` 对应的本地 SVG。不声明 `meta.detail` 时回退包 README。这里只核对文件与格式，未验证安装后的图标、语言或实际面板渲染。 |
| 安装/启用拦截 | `dsh-plugin-manager/README.md:132`：`plugin-manager/operation` 不会否决操作，也不覆盖直接 CLI 路径。未证明统一安装前/启用前拦截、可信版本写前置条件和授权写入/恢复契约。 |

`// [TODO: 对齐实际 DSH SDK 钩子]`：以上未证实的操作不注册、不模拟成功。候选预检由显式离线 CLI 运行，不给 agent 工具传任意包路径。真实启用/停用/恢复、安装与管理器可视化验证留给另行同意的集成阶段。

## 验证

Node v22.22.1，`node --test test/host.test.js`：6 个假 Host 用例通过。覆盖挂载与手动重扫、禁用启动扫描、元数据缺失、表达式和嵌套不求值、缺服务、迭代截断与异常、返回值与日志脱敏、取消、拒绝非空参数以及保留已有同名注册。没有使用 npm、安装包、修改 profile 或进行真实写入。
