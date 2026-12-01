# 来源与供应链

本项目在空工作区独立编写。包名 `dsh-plugin-conflict-guardian`，项目源码、测试、图标采用 MIT。没有从 a1141171521/dsh-plugin-conflict-guard 复制实现，未复用 baisama-cloud/dsh-conflict-guardian 的代码、图标、补丁或依赖，也不是上述任一项目的版本升级。命名接近不代表维护者或代码有联系。

设计阶段的公开比较只涉及元数据：[参考包一清单](https://raw.githubusercontent.com/a1141171521/dsh-plugin-conflict-guard/master/package.json)、[参考包二清单](https://raw.githubusercontent.com/baisama-cloud/dsh-conflict-guardian/HEAD/package.json)、[DSH 目录](https://www.dsh.so/zh/artifact/dsh-plugin-conflict-guard/)。这些链接用于来源追溯，不是运行时依赖；没有进行第三方源代码安全审计。宿主契约核对以本机打包的 `@deepseek-ai/dsh` 和插件管理器 `0.2.2-rc.5`、Cordis `4.1.0` 的公开文档/导出及本机实现为依据；这不等于插件在真实宿主已加载。

`package-lock.json` v3 仅含根包。`sbom.cdx.json` 是阶段 2 的 CycloneDX 1.5 组件清单，列出根组件，分发中无第三方 npm 包。Node/DSH 由环境提供，不嵌入分发物。`private:true` 防止误发布。无依赖不等于已通过 CVE 扫描；没有运行联网漏洞审计、签名、npm 发布或复现构建验证。阶段 3 应以实际交付 tarball 重核内容、SBOM 和 SHA-256，分发校验值应从独立可信渠道取得。
