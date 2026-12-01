# DSH 冲突守卫

`dsh-plugin-conflict-guardian` 是面向 DSH `0.2.2-rc.5` 的 Host bundle。它回答两个问题：**哪些条目按现有证据会争用同一资源？哪些地方还不知道？** 默认只报告，不会改动真实 profile。

| 使用时机 | 入口 | 能确定什么 |
| --- | --- | --- |
| 安装前 | 离线 `--candidate`，可加 `--snapshot` | 静态读取指定目录的包清单，检查 bundle 路径和自述资源与快照的重叠。不安装、不运行包；不能据此判定可安全安装。 |
| 启用前 | 离线 `--snapshot … --enable ID` | 只在内存中启用一个唯一匹配的条目，扫描**整个假想启用集合**，包括原本就存在的问题。不调用 DSH。 |
| 启动后或手动复查 | Host `apply` 时默认扫描；零参数工具 `dsh_conflict_guardian_check` | 读取当前 Loader 能安全投影的条目，返回计数、固定诊断和覆盖情况。不是全 profile/所有 preset 的清单，也不是安装、启用前的全局拦截器。 |

## 用随包示例复现一个冲突

在项目根目录执行下面的 PowerShell 命令；Node 测试环境为 `22.22.1`，无须安装 npm 依赖。文件和候选目录参数必须是明确选择的、规范的**绝对本地路径**。

```powershell
$s = (Resolve-Path 'docs/example-snapshot.json').Path
node bin/check.js --snapshot $s                 # exit 0：第二行停用
node bin/check.js --snapshot $s --enable beta    # exit 1：两行争用同一独占命令
node bin/check.js --snapshot $s --enable beta --json
node bin/check.js --candidate (Get-Location).Path  # exit 3：无宿主快照、挂载 ID / 解析版本未知
```

示例中的 `command.exclusive` 指向 `row#1` 和 `row#2`，即输入数组第 1、2 行。请核对这两个条目的命令声明，决定改名或撤去独占，不要按包名批量停用。文本和 JSON 输出均不回显原始标识、路径或环境值。资源编号只在本次报告内有效，不是策略键。同一身份不能唯一定位时显示 `ambiguous`。

| 退出码 | 含义 |
| --- | --- |
| `0` | 本次模型覆盖完整且没有 blocker；仍可能有 warning/info。 |
| `1` | 发现 blocker，优先于覆盖不完整。查看 `incomplete`/`PARTIAL`。 |
| `2` | 输入、路径、参数或配置不合法；停止，勿按“无冲突”处理。 |
| `3` | 没有已知 blocker，但覆盖不完整。补证据后重试。 |

## 输入、策略与处置

- 输入格式见[快照 schema](schema/snapshot.json)和[十维规则表](docs/rules.md)。`[]` 表示已知为空，缺省表示未知；不要为换取绿色报告补空数组。`complete` 仅描述输入视野；离线自述的 `source:host` 一律降为 `declaration`。同名显示文本不等于碰撞，两个普通事件订阅者也不构成冲突。
- 指定 `--config ABSOLUTE_JSON` 可收紧限额和设置抑制。默认等价于 `{"schemaVersion":1,"mode":"report","scanOnMount":true,"allowActions":[],"suppressions":[]}` 加默认限额。未知字段和通配授权均拒绝；[配置 schema](schema/config.json)列出所有字段。抑制仅适用于双方身份含版本、profile、scope（默认 `profile`）、规则、资源完全匹配的 warning/info，须有原因和未到期的 UTC 时间；不消除覆盖缺口，也不能隐藏 blocker。
- 真实 Host 和 CLI 没有 repair、卸载或恢复命令。`mode:apply` 本身不会赋予权限。另有供可信适配器使用的[单条目事务引擎](docs/transactions.md)，在**模拟宿主**中验证停用/恢复授权、前态留存、条件写、补偿和对账；不与真实 rc.5 写接口绑定。
- 无网络、遥测、shell、包安装脚本，无第三方 npm 依赖。不能判定任意 JavaScript 的行为，也不能抵御同进程恶意插件。使用前请读[输入边界](docs/input.md)、[Host 能力](docs/host.md)和[安全说明](SECURITY.md)。

## 开发验证与交付范围

源码工作区运行 `node --test`。`npm pack --ignore-scripts --offline` 仅打本地包，不安装或激活它；分发包不含开发测试。见[阶段 2 验证记录](docs/stage2.md)、[来源说明](docs/provenance.md)与[组件清单](sbom.cdx.json)。此阶段**没有**安装进真实或隔离 DSH profile；加载、热重载、管理器详情展示与真实恢复路径均不作为验收通过项。
