# 输入边界：显式快照与候选包

`src/input/candidate.js` 提供三个公共入口（原生 ESM，无依赖）：

| 接口 | 输入与结果 |
| --- | --- |
| `parseBoundedJson(textOrUint8Array, limits?)` | 同步返回 JSON 值，适用于调用方已取得的文本或字节。不读取文件。调用方接收流时也须先限制字节数，不能把无界流读入内存后才传入此函数。 |
| `readBoundedJsonFile(absoluteJsonPath, limits?)` | 异步读取调用方明确指定的单个本地 `.json` 普通文件。只做语法、安全与限额检查，不证明快照结构、完整性、授权或证据真实性。 |
| `readCandidate(absolutePackageDirectory, limits?)` | 异步返回一个用于预检的假想启用条目；不确定真实挂载 ID，无权替代现有条目。 |

`limits.maxManifestBytes` 默认及硬上限均为 262144，`limits.maxDepth` 为 32；可向下调整到 1，不能突破硬限。深度统计容器（根对象或数组计为 1）。拒绝重复键（包括转义后同名）、非法 UTF-8、BOM、非有限数，以及 `__proto__`、`prototype`、`constructor` 这类可能被下游不安全合并的键。输入失败抛出带稳定 `code` 的错误，消息不含用户数据或路径。不尝试从部分清单抢救身份，不回显原文。

## 只读范围与前提

- 文件入口只面向**显式提交、已知位于真实本地磁盘、稳定且由操作者控制**的目录及其祖先；拒绝未授权的路径来源。不是面向网络请求、候选包回调、任意不可信共享目录或远程挂载的通用文件浏览器。被映射为盘符／本地路径的网络挂载无法仅由路径语法识别，调用方不得提交它们。无法建立此信任前提时，不调用文件入口；可在隔离的受控副本上检查，或显式传入已取得的 JSON 数据。
- 验证绝对路径的各组成部分，拒绝 `..`、`.`、重复分隔符、冒号数据流、UNC、设备和保留名称、符号链接、junction、非普通文件、目标硬链接及规范路径不一致。拒绝 Linux `/proc`、`/sys`、`/dev` 开头的特殊树。要求路径拼写准确，不接受短文件名别名；目录参数不带末尾分隔符。
- 逐层 `lstat`，检查规范路径；清单读取前后复核祖先身份、文件身份、长度及变更戳，按限额用单个只读句柄读取；平台支持时使用 `O_NOFOLLOW`、`O_NONBLOCK`。这是稳定目录的校验，**不是**抵抗同用户恶意并发改写／切换祖先目录的隔离机制。Node 的跨平台文件 API 不保证不可重绑定的目录相对遍历。检测到变化即失败，不能因检查通过而给不可信写者开放宿主目录。
- 候选只打开固定的 `package.json`。对 `dsh.bundle.patch` 仅在严格的包内相对 YAML 路径子集内检查元数据（允许 `./`，段为字母、数字、连字符、下划线或内嵌句点，禁隐藏段、空段或父段）；**不打开 patch 内容**。不读取 `main`、`exports`、`files`、脚本指向的文件、外部声明、README、profile 配置、环境变量或凭据。无动态导入、网络请求或进程启动。

## 投影契约与诊断

条目以 `candidate:<pkg>` 作为内部 ID，`candidate:true, source:'declaration', enabled:true`；这里的 enabled 是模拟，不是宿主状态。真实条目、保护状态、授权、scope、已解析依赖等均不能由候选自行指定。调用方应标注 `candidate-mount-id-unknown`，不要声称已验证 patch 中的挂载身份。

| `bundle` 结果 | 含义 |
| --- | --- |
| `ok` | 包的 JSON 声明形状正确，受限路径指向包内普通文件；**不验证 YAML 内容、Host 导出或安装／加载**。 |
| `missing` | 无 `dsh` 或无 `dsh.bundle`。 |
| `invalid` | 格式错误或声明的 patch 缺失。 |
| `unsafe` | 引用不符合保守路径策略或经过链接／非普通目标；不继续检查目标，不代表已经证明有恶意。 |

重复 JSON 键、清单身份无效、读权限不足或检测到竞态等不会产生可用条目；错误例如 `INPUT_DUPLICATE_KEY`、`INPUT_MANIFEST_INVALID`、`INPUT_PATH_UNSAFE`、`INPUT_UNAVAILABLE`、`INPUT_CHANGED`。CLI 应将其报告为输入预检失败，并以非零状态退出，绝不可报告“未发现冲突”。

`dependencies`、`optionalDependencies`、`peerDependencies`、`engines.dsh` 只投影为声明，解析到的实际版本留空；不能推定缺失。含 URL、本地路径或不支持的 spec 不回显原值，不发起查询。没有 `conflictGuardian` 时省略 `resources`，不能解释成确认没有资源。可选清单根字段 `conflictGuardian` 仅支持 `resources` 数组（最多 1024 项），这是本工具的自述约定，不是 DSH 标准：

```json
{"conflictGuardian":{"resources":[{"kind":"command","key":"build preview","scope":"workspace","exclusive":true}]}}
```

每项必须有 `kind` 和 `key`，可选 `scope`、`exclusive`、`access`、`protocol`、`terminal`、`context` 和仅用于 `path` 的 `directory`。键为标识符数据，不得解引用；声明中不应包含秘密或完整用户记录。种类：`command/shortcut/config/route/menu/event/emit/hook/path/env/capability`。这里不支持自述的互斥授权、顺序授权或处置动作。候选能力声明只作为低信任诊断依据，不能触发停用或恢复。

测试：`node --test test/input.test.js`。测试目录在系统临时目录下生成，验证过前缀与父目录后注册清理，不读取真实 profile。
