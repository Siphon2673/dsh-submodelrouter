# dsh-submodelrouter

为 DSH 子代理委派提供两档 effort。主 agent 必须选择 `effort: normal | high`
（允许继承时还可显式选择 `inherit`），不必再填写裸 provider、model 和
reasoning effort；由你配置每一档使用哪条路由。

这是一个标准双端 DSH bundle：Host 适配器为原生 `subagent` 工具加遮罩，Web 端提供
自己的 Configure 页面。它不修改原生 DSH 包、原生 Subagent 设置页、preset 或主输入框
的模型选择器；它只读取原生 Subagent 授权，不会修改授权。

## 模型看到什么

- `subagent` 保留原生委派参数（`description`、原生存在时的 `name`、`prompt`，
  以及原生存在时的 `agent_preset`），移除 `provider`、`model`、
  `reasoning_effort`。
- `effort` 是必填参数；缺少它的调用会在原生执行前被参数校验拒绝。继承开关打开时
  接受 `normal`、`high`、`inherit`；关闭时只接受 `normal` 和 `high`，schema 与
  描述中都不出现 `inherit`。
- `normal` 用于常规、可检查或容易重做的工作；`high` 用于结果会被直接信任或错误代价
  高昂的工作。它表达“花多少能力”，不是任务类型或难度分数。
- `inherit` 是显式选择，不是第三个档位。它让子代理从父路由启动（原生 Default route
  替代时除外），不产生警告，不检查 Native allowlist，且仅在允许父路由继承时可用；
  只有子代理必须与主 agent 同能力时才应选择它。
- 遮罩后的描述保留原生委派前言中不涉及被移除路由字段的句子，再追加当前模式对应的
  必填 effort 说明；描述不解释 Parent fallback。
- `list_subagent_models` 被替换为只含档位信息的发现工具：档位含义、是否已配置、
  必选规则和修复指引。它跟随当前模式，不返回裸路由，也不声称某条路由已获授权。
- 遮罩生效期间恢复原生通用委派/深度提示；不增加额外的选档提醒；`subagent_fork` 和
  workflow 子代理保持原生行为。

## Parent fallback

配置的档位只有在原生委派接受时才会使用。以下情况会执行一次回退委派（父路由，或
配置了原生 Default route 时的该路由）并显示警告：

- 该档位未配置；
- 原生类型化的模型选择拒绝（`SubagentError` 代码 `MODEL_ROUTE_NOT_ALLOWED`）：
  DSH `0.3.0-rc.1` 每次调用读取实时 Host 设置；插件按类型识别，不匹配消息文本；
- 评审过的 adapter 返回不支持 reasoning effort、未注册 provider 或未知模型
  （包括 typed `NO_ADAPTER`）。

Parent fallback 在两种模式下都会发生。关闭继承只是移除 `inherit` 选择，不会把未配置
或未授权的档位变成硬失败。

回退调用只执行一次，且位于所选调用的 catch/重试路径之外。取消、深度/容量限制、
provider generation 变化、启动/admission/catalog 失败、输出失败、参数错误和未知错误
都会原样抛出，不触发回退。回退自身失败会原样传播，插件不会创建第二个子代理。显式
结果包含 `(effort: normal|high|inherit)`；回退结果包含警告和父路由或原生
Default route 说明。规范结果值是
原生 `{ kind: 'activation', name }`。身份字段可识别时警告使用原生名字，不可识别时写作
`the subagent`；原生 `started subagent <name>` 行始终标明是哪个子代理。

对任意启动错误无法证明“没有创建 child”，因此回退只覆盖上述评审过的 pre-creation
失败。极少数 LLM adapter 瞬时缺失时，接受结果是一个带警告的父路由 child，绝不重复
创建 child。

## 配置

通过标准插件流程安装，然后在 **Plugins** 中启用对应行：

```sh
dsh plugin --profile web add /absolute/path/to/dsh-submodelrouter
```

发布后可改用 registry spec。运行中的 Plugin Manager 也提供相同的安装与行开关。

需要配置两个页面：

1. **Plugins → Subagent → Model selection**：启用原生授权并加入允许的路由。
2. **Plugins → Submodel router → Configure**：先用“允许继承父路由”开关选择策略，
   再为 Normal 和 High 选择 provider、model 和可选 reasoning effort。页面只提供当前
   已授权的路由。

开关默认打开；profile 中没有 `allowInheritance` 键时也按打开处理。两档和开关共用
插件自己的一个 Save。某一档只填了路由的一半时会阻止 Save，直到补全或清空。切换
model 会把 effort 重置为“模型默认”，该选项不存储 effort 字段；模型没有声明 effort
时不显示 effort 菜单。离开页面会丢弃未保存草稿；revision 过期会报告冲突而不是覆盖
较新的值；插件从不写入原生授权命名空间。已保存但后来未授权、不可用或 effort 不再
受支持的值仍会显示并标记，可继续修复。

原生 Subagent 授权在每次委派时读取；修改后对每个 Session（包括已存在的 Session）的
下一次调用生效。档位映射修改同样对下一次委派生效；当前设置未授权的路由会走 Parent fallback。
开关修改会从下一步起重建每个 live Agent 的模型可见 schema 与 discovery，无需重启，
也不会重复注册；当前 step 中已发出但未开始的调用可能收到运行时的 unknown-tool 错误，
并在下一步恢复。已经创建的子代理保持启动时的路由。

## 从 0.1.x 升级

旧版本允许调用时省略 `effort` 并隐式继承父路由。该形状现在是参数错误，这是有意的：
每次委派都必须说明意图。请把这类调用改写成显式 `inherit`（继承开关打开时），或选择
`normal` / `high`。已保存的档位映射会保留；没有新开关键的 profile 按允许继承解析。
依赖旧省略形状的旧提示词和重放 Session 调用也需要同样迁移。

## 停用与卸载

停用该行或 bundle 会移除遮罩、发现工具替换、插件提示、监听器和 Configure 页面；原生
`subagent` 工具和提示按原生机制恢复。重新启用不会产生重复注册。卸载会把已保存配置留在
profile 中，重装同一 row id 可恢复；插件不会删除配置或 Session。

安装期间创建的父子 Session 只使用原生执行与核心 Session 记录，所以卸载后历史仍可恢复。
若环境不支持运行中 profile 重组，安装、卸载或启停后请重启 profile。

## 范围与支持边界

- v1 只支持 shipped standard Web preset 中启用原生 model selection 的本地
  in-process `spawn` `subagent` 行。该 standard preset 的 `subagent` 表面是插件有意
  遮罩并路由的作用面，其模型可见 schema 按上文发生变化；`subagent_fork`、workflow
  子代理及其模型选择行为不受影响。
- 外部 provider 的 `subagent` 行不在 v1 支持范围内。识别基于结构：只有捕获到的
  定义名为 `subagent`、description 非空、包含 `description`/`prompt`/`provider`/
  `model`/`reasoning_effort`、`output.render` 是函数且声明 `kind: 'activation'`
  时才接管。插件无法证明 row provenance，因此暴露相同结构的外部 provider 行可能被
  适配；这不在 v1 保证内，并由一个 test-only fixture 记录限制。结构不同的行不会被
  修改：若激活期已可见，激活失败、Plugins 行显示未运行；否则 Host 按检测到的形状各记
  一次 `error`，保持原生委派不变。激活被拒绝后不会在后台自动重试：修好原生表面后需
  重新启用该插件行或重启 profile 才会再次尝试激活。成功激活之后才检测到的结构不匹配会
  在 `tools/change` 和新 Agent 上重试，原生表面恢复后自动自愈，无需重启。原生描述无法
  安全改写时，插件会使用自有描述并按检测到的形状各记一次 `error`。文案从不是识别门槛；
  身份字段未知时仍会路由，只降级回退措辞。
- 若依赖显式 `inherit` 或 Parent fallback 的父路由保证，`subagent` 行不能配置固定
  child `agentOptions` 或 provider 路由默认值。在 DSH `0.3.0-rc.1` 上，配置了原生
  `defaultModel` 时，不带路由字段的调用也会改用该默认路由，因此 `inherit` 与
  Parent fallback 会从该路由启动。该限制记录为
  [ADR-0002](docs/adr/0002-required-effort-explicit-inherit.md) 的修订。标准 preset
  两者都没有；自定义 profile 覆盖不在 v1 保证内。原生 Default route 存在时，回退
  警告会指出该路由；但插件看不到优先于它的 provider 或工具路由默认值。
- reasoning effort 是原生模型能力，不是档位。编辑器只列出所选模型声明的 efforts，
  “模型默认”对应不存储该字段；切换路由会重置 effort。

## DSH 兼容性

| DSH 版本 | 验证状态 |
| --- | --- |
| `0.3.0-rc.1` | 已测试 |

manifest 不声明 `engines.dsh`，也不固定 DSH peer 版本，因此未验证的 DSH 版本不会仅因
“未验证”被拒绝。包会把它实际导入的 Host 运行时模块声明为 `*` peer，并在
`devDependencies` 中固定同一版本以便构建/测试可复现。`*` 表示有意不设版本门禁，不代表
所有版本都经过测试：在其他 DSH 版本上，可用服务与 API 形状可能不同，应根据实际失败诊断。
正常安装路径不需要 version exemption。除非完整矩阵已在某个版本通过，否则不要向表中新增行。

上一代 `0.2.x` 插件线在 DSH `0.2.2-rc.5` 上验证通过；DSH `0.2.2-rc.1` 在该版本线中
结构兼容。本条 `0.3.x` 线面向 DSH `0.3`：浏览器端使用 DSH 0.3 的 `models` Remote
命名空间（DSH `0.2.2` 不提供），Host 端识别类型化的 `MODEL_ROUTE_NOT_ALLOWED` 拒绝。
继续使用 DSH `0.2.2` 时请搭配插件 `0.2.x`。

### DSH 0.3 升级说明

- DSH `0.3.0-rc.1` 不再按 Session 记录模型选择授权；原生设置在每次委派时读取。
  日志里仍带旧 policy 事件的 Session 会遵循当前设置，因此旧日志记录、但当前设置
  未授权的路由会走 Parent fallback。
- 插件要求原生 `subagent` 行暴露 `provider`、`model`、`reasoning_effort`（Web 与
  Desktop 标准 preset 已启用 model selection）。关闭 model selection 的 preset 会
  保持原生委派，并被报告为未审查的结构。
- DSH 升级可能把第三方 bundle 从 `dsh.profile.bundles` 中移除，但保留依赖与配置
  patch。如果 Plugin Manager 显示 `dsh-submodelrouter` 已安装但被停用，请重新启用；
  已有的 `submodelrouter` patch 行会重新作用于插入的 bundle 行。

## 开发

Host 适配器是普通 ESM JavaScript；浏览器端是手写的 lazy-CJS 模块工厂，本地安装无需构建。

```sh
npm install
npm run typecheck
npm test
```

完整矩阵以 DSH `0.3.0-rc.1` 为准；`0.2.2-rc.1` 只保留为旧结果形状的单元
fixture。端到端 helper 在创建一次性 profile 前会校验 `dsh` 二进制报告与
`package.json` 固定的版本一致。浏览器端到端套件需要 Playwright 的 Chromium，因此
默认按需运行：

```sh
npx playwright install --with-deps chromium
DSH_E2E=1 npm test
```

它会在 `.scratch/e2e-runs` 下创建一次性 `DSH_HOME` 和 Web profile，只把脱敏证据
留在 `.scratch/submodelrouter/e2e-evidence`，并在成功或失败后删除临时根目录。其中一个
套件通过真实 Configure 页面保存继承开关，并在两个 live Agent 上观察下一步的 schema、
discovery 与工具行为；另一个覆盖安装、Configure、停用/启用、卸载和 Session 恢复；
第三个在 linked profile 中触发未授权档位，验证一次父路由 Parent fallback。每份
evidence 都记录校验过的 `dsh` 版本。

测试使用真实 DSH 工具运行时、脚本化 LLM adapter、生产 AgentLoop 和真实 Session。
端到端套件会创建一次性 `DSH_HOME` 和 Web profile，安装 bundle，走真实 Configure 页面
和生命周期，并在成功或失败后删除临时根目录；不会使用或修改当前 DSH home/profile。
