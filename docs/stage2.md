# 阶段 2 工作范围

基线：用户批准进入阶段 2；目标是工作区独立实现与测试。禁止安装、停用或改写真实 profile，阶段 3 的真机验证另行进行。阶段 1 核对的目标是 DSH 0.2.2-rc.5；当前项目初始为空且未初始化 Git。候选项目均不引入代码，运行时仅依赖 Node 内置与已核实的宿主契约。未证明前不声明全局前置拦截或真实宿主安全写能力。

文件所有权：rules 负责 src/rules、test/rules.test.js、docs/rules.md；candidate 负责 src/input、test/input.test.js、docs/input.md；host 负责 index.js、src/host、test/host.test.js、docs/host.md；transactions 负责 src/transaction、test/transaction.test.js、docs/transactions.md；其余由主会话负责。交接后先核对现有文件和作业终态，不覆盖其他写者。四组已分别交接，最终由主会话整合复测。

## 2026-12-01 工作区验收

- Windows，Node v22.22.1、npm 10.9.4。`node --test --test-reporter=spec`：43 个用例，42 通过、0 失败、1 跳过。跳过的是 POSIX 私有目录文件日志持久化；Windows 直接拒绝不受支持日志的用例通过。未声称验证 POSIX 实盘可靠性。
- 覆盖十维规则、共享反例、作用域和展示名、未知版本和证据、超预算、伪造来源、限时抑制、JSON/本地路径边界、只读 Host 注册与诊断、模拟事务拒绝/失败补偿/重入及打包元数据。模拟测试不证明实际 DSH 能提供这些事务原语。
- 独立 Node 进程：示例默认退出 0；模拟启用 beta 退出 1，报告两行 `command.exclusive`；扫描项目本身作为候选退出 3（部分覆盖）。输入错误退出 2 亦由测试覆盖。
- 复核 `engines.dsh`、入口、locale、图标、patch、根 lockfile 与 SBOM；运行时源码静态导入清单只含相对模块和 Node 内置。该清单核对不是任意行为证明，也不是漏洞审计。
- 从项目根目录 `npm pack --ignore-scripts --offline` 可重做本地包。检查 `tar -tf <包路径>`、`Get-FileHash -Algorithm SHA256 <包路径>`；包内不应含 node_modules、测试、开发 lockfile、额外交付物或用户 profile。源码与测试另行交付。

## 阶段 3 前置条件（未执行）

先取得独立授权，再在可丢弃的隔离 profile 验证安装、启动日志、工具作用域、热重载/卸载清理以及管理器展示。记录 DSH、Node、OS、包摘要和实际退出状态。安装/启用全局否决、授权的单条目条件写与可靠恢复原语没有核实时，继续仅报告；不能用真实 profile 试错来替代能力证明。
