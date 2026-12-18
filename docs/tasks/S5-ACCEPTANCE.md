# S5 阶段验收 — 当前产物验收与发行

验收日期：2026-12-16。范围：S5.0–S5.7。证据基线为 `6ffb7f3`（S5.0–S5.6 的全部提交，已推送）；S5.7 的改动在工作区全量门禁通过后提交，其全新克隆与远端 CI 结果由该提交自身的 check-runs 承接。环境：macOS arm64、Node v24.16.0、pnpm 9.15.9、ZCode 内置浏览器实际页面。

## 1. 结论与交付

**APPROVE：S5 范围内完成。** 四包定为原生 ESM 产物，在仓库之外经本地 tarball 安装、类型检查、构建并通过 PRD §5.1 的用例；浏览器关键路径在最终产物上复跑；全新克隆的完整门禁与远端 CI 通过。alpha 结论见 §6，限制与未解决事项见 §7。

| 单元 | 最终交付与证据 |
| --- | --- |
| S5.0 产物早期检查 | `scripts/release/check-artifacts.mjs`：四包 `pnpm pack` 后核对文件清单、入口与类型目标、原生可解析性、依赖声明；每条规则带合法对照与篡改反例 |
| S5.1 原生 ESM | 四包 `src` 的 325 处相对导入补 `.js`（71 个文件），目录导入转 `/index.js`；`tsconfig.build.json` 改 NodeNext；删除构建后修补脚本 |
| S5.2 产物定型 | 根与四包声明 Node 24；不发布 source map；core 零运行时依赖；server 的 `koa` 改为可选 peer；四包 `sideEffects: false`，逐模块加载 0 违规；public-api 测试核对构建产物 |
| S5.3 仓外安装 | 仓外 React + Node 项目只经四个本地 tarball 与公开根入口安装；两种类型检查（`skipLibCheck: false`）、Vite 构建、运行时模块来源核对 |
| S5.4 PRD §5.1 用例 | 仓外项目里 39 项用例：双 surface、自有 Catalog 全链路、九类证伪、失败语义、业务中立、Koa 与非 Koa 路径对测 |
| S5.5 浏览器 | SDK 夹具 9 行 36 项检查在开发服务器与生产构建上逐项一致；仓外项目与独立宿主 Demo 的真实页面走查；390×844 视口实测生效 |
| S5.6 门禁与 CI | 全新克隆七步全 exit 0；根 test 连续 3 次通过；CI 增加 `format:check` 与 `release:check`，远端 success |
| S5.7 报告与发行结论 | 本报告；`CHANGELOG.md`；仓库与四包的许可元数据及检查规则；README 的支持子集与限制 |

四个包仍是 private 0.1.0，尚未发布；core API 1、React API 2、Catalog Contract 2、Session 1。

## 2. 工程门禁

### 2.1 全新克隆

把 `6ffb7f3` 克隆到仓外目录，从零安装后按 S5.6.4 的顺序执行。日志在 `~/.cache/nexus-ui/commit-verify/runs/fresh-clone-6ffb7f3.*.log`（本地证据，不入库）。

| 命令 | 结果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | exit 0 |
| `pnpm build` | exit 0 |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0，1272 项 |
| `pnpm format:check` | exit 0 |
| `pnpm release:check` | exit 0，产物检查通过 |
| `pnpm fixture:install` | exit 0：安装、`tsc`（NodeNext + Bundler）、`vite build`、夹具用例 39 项、服务启动与模块来源 |

1272 项分布：core 364 Mocha + 14 Node（conformance）、client 109、server 449、React 85、playground-server 91、standalone-host-demo 45 Node + 12 DOM、Playground 前端 34、发行脚本 69。S5.7.4 为发行脚本新增 4 项证伪测试后为 73 项，根 test 1276 项。

根 test 稳定性：在 `8f866be` 的全新克隆里连续 3 次 exit 0，每次 1272 项。两份完整门禁并发运行时，`packages/nexus-server/test/api/sse-backpressure.test.ts` 的「消费方暂停读取」断言出现过一次 `54 !== 46`；该文件单独重跑 12 次、根 test 重跑 2 次都 exit 0。另有一次 vitest 工作线程在 Node 内置 CJS 词法分析器里 `FATAL ERROR: v8::ToLocalChecked Empty MaybeLocal`（exit 134），重跑通过。两者都是偶发，未定位根因。

### 2.2 远端 CI

`.github/workflows/ci.yml`：checkout → pnpm（读 `packageManager`）→ Node（读 `.nvmrc`）→ install → build → `format:check` → `release:check` → typecheck → lint → test。令牌权限 `contents: read`，三个动作固定到完整提交 SHA，`timeout-minutes: 15`，同一分支的新推送取消上一轮。

| 提交 | 工作流 | 结论 |
| --- | --- | --- |
| `8f866be` | 旧工作流（无 format 与 release 检查） | `verify` success，约 1.4 分钟 |
| `6ffb7f3` | 新工作流 | `verify` success，约 1.6 分钟 |

### 2.3 提交点复核

拆分 S5.0–S5.5 时，每个提交点导出到仓外副本各跑一遍门禁：只做格式化的一步 build、typecheck、core 测试 exit 0；原生 ESM、产物定型、检查脚本与夹具三个提交点 build、typecheck、lint、根 test 均 exit 0。原生 ESM 那一步由上一个提交的源码重新套用改写规则得到：71 个文件、325 处，与交付记录一致，其中 69 个文件与最终代码逐字相同。

conformance 旧基线不变：`specification/v0_9/test/cases` 的 9 份用例 80 条，36 pass / 44 已决策偏差 / 0 fail，随根 test 断言。

## 3. 仓外验收矩阵

全部在仓外项目里、只经四个包的公开根入口执行，随 `pnpm fixture:install` 运行；页面用例在 jsdom 里渲染真实宿主页面，网络是到夹具服务的真实 HTTP。

| 能力 / 反例 | 证据 |
| --- | --- |
| 安装来源 | 四个包各只有一个解析结果且都是本地 tarball；运行时加载的模块都位于夹具 `node_modules` 的 `file+tarballs` 目录。`.npmrc` 把 `@nexus-ui` scope 指到连不上的地址，去掉 `overrides` 后安装以 `ERR_PNPM_META_FETCH_FAIL` 失败 |
| 类型与构建 | `tsc --noEmit`（NodeNext）与 `tsc -p tsconfig.bundler.json` exit 0，两个 tsconfig 都关掉 `skipLibCheck`；`vite build` exit 0。浏览器产物里三个前端包的标记齐全，server 的标记不出现 |
| 双 surface | `surfaces.test.tsx`：更新其一，另一个的 DOM 与客户端固定提交不变；删除其一后另一个照常提交。对已删除的 surface 再提交转 `desync`，请求未发出 |
| 自有 Catalog 全链路 | 生成 → 自定义整数与布尔输入 → 自定义 action → handler → 同 surface patch；handler 收到服务端重算的参数 `{ score: 80, pinned: true }`。宿主没声明的同名组件在生成流以 `RUN_FAILED` 被拒 |
| 九类证伪 | `falsify.test.ts` 11 条，每类先有合法对照。准入拒绝为 `RUN_ADMISSION_REJECTED` + `notCommitted`；非法组件、越到别的 surface、handler 抛错为 `RUN_FAILED`；超限为 `RESOURCE_LIMIT_EXCEEDED`；非 HTTP 慢消费为 `AGENT_STREAM_ERROR`，不发布部分 UI；取消后晚到的 handler 输出被丢弃，该 actionId 不能重放 |
| 失败语义 | `failure.test.tsx` 4 条。patch 非法或 handler 抛错：页面显示 `failed：原因`，保持已提交视图，业务副作用恰好一次。传输丢失 done：页面报告 `desync`，重发被 ledger 拒绝，副作用仍只有一次；凭可信视图与服务端固定提交 `recover` 后可继续提交 |
| 业务中立 | `neutrality.test.ts`：三个名字里业务词多少不同的界面跑同一张检查表，结论序列逐字相同；没声明的 context 键不论叫什么都拒 |
| 路径对测 | `parity.test.ts` 18 条：16 个场景在 Koa 路由与原生 http 宿主上事实相同（流形状、提交基准、运行记录、handler 调用）；transport 换成进程内实现后结论与 HTTP 一致 |
| 运行器自身 | 用例必须确实执行并通过（读 TAP 汇总行）；每个注册的 Catalog 各发一次生成并核对完整流；四项判读各经反例验证 |

## 4. 浏览器记录与支持矩阵

ZCode 内置浏览器（Electron 44.7.0 / Chromium 152.0.7977.130，macOS arm64）的真实页面，输入是浏览器受信任的点击与按键；只有独立宿主 Demo 那一轮面板转到后台，改用页面内派发。截图与走查脚本在 `/tmp/nexus-s55-browser/`，是本地临时证据，不入库。

| 页面 | 结果 |
| --- | --- |
| SDK 夹具，开发服务器 4174 与生产构建 4175 | 按夹具 README 的 9 行逐项操作，36 项检查在两个入口上逐项相同；每轮控制台为空，资源 `opens=closes`、`active=0` |
| 仓外项目（原生 http，4180） | 生成反馈面 → 评分 80、置顶 → 提交后摘要为「已记录：score=80，pinned=true」；进度面推进一步；删除反馈面后进度面仍能提交 |
| 独立宿主 Demo（3100，Koa 发送层） | 反馈卡评分 52 提交成功；取消置顶后连续提交，第二次请求只带新编辑的草稿 |
| 视口 | 默认 1280×720；`390×844` 实测生效，无横向溢出，两个 surface 纵向堆叠 |
| 系统 Chrome 158（headless，CDP 模拟 `prefers-reduced-motion`） | 只验证骨架样式的层叠：默认设置下淡入只变透明度、宿主动画照常播放；`reduce` 下没有动画在跑 |

| 目标 | 结果 |
| --- | --- |
| 内置浏览器 Chromium 152；1280×720 与 390×844，DPR 1 | 已执行 |
| 系统 Chrome 158 | 只执行了骨架样式的层叠实测 |
| Firefox、Safari、Edge；触摸与移动端引擎；DPR ≠ 1；屏幕阅读器与完整 WCAG 扫描 | 未执行，属限制 |

走查暴露的骨架样式问题已修复（DESIGN D13）：挂载淡入只动透明度，`prefers-reduced-motion: reduce` 下不播放，选择器特指度为 0。React 包新增 6 项测试，判读器带 5 个证伪用例。

## 5. 官方一致性套件体检

官方 `a2ui-project/a2ui` 的 `conformance/core` 是语言无关的一致性套件。仓外判卷器（取自官方提交 `c7bb83c` 的套件，判卷口径同官方 TypeScript 判卷器的 `validate` 与 `process_messages`）驱动 `@nexus-ui/core` 的 `A2UIRuntime.dispatchChecked`，只判 v0.9。判卷器先用「全放行」「全拒绝」两个假实现证伪。脚本与逐例结果在 `~/.cache/nexus-ui/conformance-exam-2026-12-16/`（仓外，未入库）。

| 套件 | 可判 | 等价 | 结论同、报错或原因不同 | 应拒不拒 | 应过拒 |
| --- | --- | --- | --- | --- | --- |
| `validator_v0_9` | 40 | 7 | 10 | 19 | 4 |
| `message_processor_v0_9` | 37 | 12 | 11 | 7 | 6 |
| `error_responses`（v0.9） | 1 | 0 | 0 | 1 | 0 |
| 合计 | 78 | 19 | 21 | 27 | 10 |

另有 1 例的自定义 Catalog 无法等价构造。差距分四类：

1. **组件结构校验缺失（19 例）**：循环引用、自引用、悬空子引用、孤儿组件、缺 root。官方严格模式拒绝，core 放行；服务端只在生成流收尾时检查 root 是否存在。
2. **报错形状与对外错误消息（18 例）**：官方渲染端校验失败时向 Agent 发 `{ version, error: { code, surfaceId, path, message } }`，`path` 是消息内的 JSON Pointer。core 只把 `A2UIError` 交给本地回调；协议层错误不带 `surfaceId` 与路径；官方错误码 `VALIDATION_FAILED`、`INTEGRITY_ERROR`、`RECURSION_LIMIT_EXCEEDED` 在三包源码中均 0 处。
3. **能力缺口（10 例）**：FunctionCall 3 例、List 的 ChildList 模板 1 例、`sendDataModel: true` 1 例、v0.9.1 版本串 1 例；另 4 例是官方两套用例对 `Button.label` 的口径不一。
4. **结论同为拒绝、原因不同（3 例）**：2 例因 core 不支持 action 里的 FunctionCall 而整体拒绝，1 例的非法主题一步被「Surface 已存在」挡住。

其余「应拒不拒」8 例：主题字段类型不校验 3 例；`Button` 无 child、`Text` 无 text 仍通过；绑定路径的非法转义 `~2`；组件嵌套深度上限 50；`updateDataModel` 非法路径；自定义 Catalog 声明为必填的 `children` 不校验。

验收当天只判了这两个动作。其余套件在 2026-12-17 判完，见 §5.1。

### 5.1 其余套件（2026-12-17）

用同一批官方套件判完 `conformance/core` 下全部 25 个套件，共 776 例。版本按官方参考运行器的规则解析：用例未声明版本时，依次看 Catalog 的 `protocolVersion`、`catalogs[]` 与 catalogId 里的版本提示，都没有则按 v0.9。v0.9 共 395 例；其余 381 例是 v1.0（365）、v0.9.1（11）、v0.8（5），不在支持范围。

| v0.9 的 395 例 | 例数 | 说明 |
| --- | --- | --- |
| 等价 | 45 | |
| 结论同，值、报错文本或字段不同 | 26 | 含人工复核改判的 3 例：结论同为拒绝，原因不同 |
| 应拒不拒 | 29 | |
| 应过拒 | 13 | |
| 无对应 API | 43 | 路径观察者 21、相对路径解析 16、能力与数据模型取数接口 6 |
| 设计不同 | 34 | 节点解析器：core 每次变更重建整棵树，没有带身份的节点 |
| 声明不支持的能力 | 203 | 表达式 105、函数 65、官方 Catalog JSON 格式 26、公共类型等 7 |
| 官方用例未标版本 | 1 | `userMessage` 是 v1.0 新增字段 |
| 无法等价构造 | 1 | 内联 Catalog 用了 `anyOf` |

可判的 114 例里等价 45 例（39.5%）。判卷器与逐例结果仍在上述仓外目录，`classify.mjs` 从结果文件复算本节数字。

应拒不拒与应过拒共 42 例，按差距归组：

| 差距 | 例数 | 处置 |
| --- | --- | --- |
| 组件结构校验缺失：循环引用、自引用、悬空引用、孤儿组件、缺 root | 20，全为应拒不拒 | S6.3 |
| 路径语法与寻址：绑定与 `updateDataModel` 路径的非法转义 `~2`、数组下标的前导零、删除越界下标 | 5 | S6.2 |
| 主题不按 Catalog 的 theme schema 校验 | 3，全为应拒不拒 | S6.3 |
| 自定义 Catalog 声明为必填的 `children` 不校验 | 1，应拒不拒 | S6.3 |
| 有意更严的资源边界：稀疏写入数组（官方用 null 填充，下标上限 10000）、组件嵌套深度上限（官方 50，本仓 1,000） | 3 | 保持 |
| 声明不支持的能力：FunctionCall 3、List 的 ChildList 模板 1、`sendDataModel` 1、v0.9.1 版本串 1 | 6，全为应过拒 | 不进首发 |
| 官方套件自身口径：4 例消息处理用例不带 `strictMode`，写入 `Button.label` 并期望存下；v0.9 规范里 `label` 只属于 `AccessibilityAttributes`，校验套件要求拒绝同一属性 | 4，全为应过拒 | 保持拒绝 |

数据模型寻址的实测结果比官方用例测到的更宽。直接调用 core `216e96b` 产物的 `getByPath`、`setValueAtPath`、`removeAtPath`：

| 调用 | 结果 |
| --- | --- |
| 读 `/items/01`、`/items/1.0`、`/items/1e0`、`/items/0x1`、`/items/ 1` | 都落到下标 1 |
| 读 `/items/` | 落到下标 0 |
| 写 `/items/01`、`/items/0x1`、`/items/1e0` | 都写到下标 1 |
| 写 `/foo/` | 多出键为空字符串的属性 |
| 写 `//a///b//` | 每个空段各建一层对象 |
| 删 `/items/10`（长度 3） | 抛 `DataModelResourceLimitError`；官方不做任何事 |
| 写入后再改传入的对象 | 模型里的值跟着变（值按引用保存） |

规范十进制下标的检查只在输入写回路径（`strict-path.ts`）上做，Agent 的 `updateDataModel` 与读路径不经过它。同一个格子可以用多个字符串寻到，按字符串比较路径的逻辑会失效。S6.2 处理；值按引用保存是全仓的不可变约定（不就地改模型），不改。

相对路径解析只在 ChildList 模板的上下文里出现，已随模板列入不支持项。路径观察者（`watch`）是官方数据模型 API 的一部分，core 没有对应物：core 的反应性是 surface 级的，变更后整棵树重算。

**S6.2 后复判（2026-12-17）**：数据模型寻址对齐后重跑全部套件。v0.9 的 395 例变为等价 46、结论同但不同 29、应拒不拒 26、应过拒 12，其余类别不变；可判 114 例里等价 46 例（40.4%）。路径组的 5 例：删除越界下标判为等价；`~2` 两例与前导零一例改为拒绝，报错文本与官方不同；保留段读为不存在的一例保持。路径观察者用例里值断言一致的从 18 例升到 20 例，剩下的一例是值按引用保存。上面的表记录的是 S6.2 之前（`216e96b`）的实测。

**S6.3 后复判（2026-12-17）**：组件结构校验与主题校验落地后重跑全部套件。判卷器按官方判卷器的默认给 Nexus 配严格口径（`validationConfig: {}`）；Nexus 自己的默认是流式进行中的口径，与官方 Agent 相同。v0.9 的 395 例变为等价 50、结论同但不同 50、应拒不拒 1、应过拒 12，其余类别不变；可判 114 例里等价 50 例（43.9%）。结构类 20 例从全部「应拒不拒」变为「等价 4、结论同 16」；主题 3 例与自定义 Catalog 必填字段 1 例变为「结论同」。剩下的一例「应拒不拒」是保留段读为不存在（有意保持）；12 例「应过拒」全部属于有意更严的资源边界、声明不支持的能力或官方套件自身口径。适配器有两处比官方宽：schema 子集没有 `format`，主题里的 `format: uri` 被丢弃。

**S6.4 后复判（2026-12-17）**：对外错误消息落地后重跑全部套件。判卷适配器现在在被拒后用 core 的 `toA2UIErrorMessage` 产出回给 Agent 的 `error` 消息，再与官方期望的 `rendererError` 逐字段比较；判定口径不变。v0.9 的 395 例变为等价 52、结论同但不同 48、应拒不拒 1、应过拒 12，其余类别不变；可判 114 例里等价 52 例（45.6%）。`error_responses` 的 v0.9 用例（主题字段类型不对）由「结论同但字段不同」变为等价：`code`、`surfaceId`、`path`（`/theme/primaryColor`）与整条 `rendererError` 都对上；主题组另有一例因 `path` 与 `surfaceId` 对上而变为等价，主题组现为等价 2、结论同 1。另有一个只记录、不参与判定的更严口径：带官方分类的被拒 v0.9 用例 47 例里，46 例 Nexus 给出的错误码落在官方分类家族内，唯一的例外是 FunctionCall 嵌套深度（Nexus 声明不支持 FunctionCall，拒绝原因不同）。套件里的 `category` 是类家族——官方的 `A2uiIntegrityError`、`A2uiRecursionError` 都是 `A2uiValidationError` 的子类，官方实现对环发的也是 `RECURSION_LIMIT_EXCEEDED`——所以不能拿「`ValidationError` 对应 `VALIDATION_FAILED`」当错误码的判据。

## 6. alpha 结论

对照 PRD §5.2：

| PRD §5.2 的要求 | 证据 | 结论 |
| --- | --- | --- |
| 先交付可信接入切片（§5.1） | §3 的 39 项仓外用例，在 `6ffb7f3` 上复跑 exit 0 | 满足 |
| alpha 标明支持子集和限制 | README「首发支持子集与限制」、本报告 §7 | 满足 |
| 关闭已知可达安全缺陷 | 已知未关闭项：无。依据是 S1 安全基线的证伪测试与 S3、S4 的资源边界测试随根 test 全部通过，S5.4 的九类证伪与 S5.5 走查没有报出越权或资源无界。S5 没有做独立的代码评审，这不等于经过安全审计 | 满足，以已知为限 |
| 当前产物仓外安装 | §2.1 的 `pnpm fixture:install` | 满足 |
| 关键失败路径 | §3 的失败语义与九类证伪；S3、S4 的失败矩阵随根 test | 满足 |
| typecheck、lint、test、build | §2.1 | 满足 |
| 浏览器验收 | §4 | 满足，范围限于内置浏览器 Chromium 152 |
| 正式发行才要求的完整 CI | §2.2 | 满足 |
| 正式发行才要求的兼容与升级记录 | `CHANGELOG.md` | 满足 |
| 正式发行才要求的资源边界证据 | S3.6、S4.0 的预算与背压测试随根 test；S5.4.3 的超限与慢消费 | 部分：SSE 慢消费保护只在 Koa 发送层（§7） |

**alpha 就绪，范围以声明为限。** PRD §5.2 对公开 alpha 的前置条件逐条有对应证据。就绪结论不包含：官方 Basic Catalog 兼容（§5，等价 19/78）、第三方宿主（验收宿主是仓库自带的夹具）、Firefox 与 Safari、移动端与屏幕阅读器、真实模型的生成质量。不宣称生产级设计达标，也不宣称正式发行就绪。

公开发布不属于本阶段实施步骤。是否发布、版本号与许可是仓库所有者的决定。

## 7. 限制与未解决事项

| 事项 | 现状 |
| --- | --- |
| 官方一致性 | 等价 19/78。组件结构校验缺失、对外错误消息形状、FunctionCall 与 ChildList 模板是主要差距；渲染树有节点数 10,000 与深度 1,000 的上限，结构问题不会耗尽资源 |
| SSE 慢消费保护 | 只在 Koa 发送层。同一个慢客户端在 Koa 路径上运行 `failed` 且不提交；原生 http 宿主没有这层保护，3.2 MB 全部缓冲下发并提交。非 Koa 宿主要自己实现请求体校验、SSE 帧写出、断开即取消与背压 |
| 非 Koa 宿主的恢复 | done 丢失后的恢复需要完整视图加固定提交；服务端的 surface-state 查询只有 Koa 路由 |
| 会话与已删除的 surface | 会话对宿主删除的 surface 保留跟踪，再次提交时转 `desync` 并门控；没有「忘记某个 surface」的入口 |
| 根测试偶发 | SSE 背压用例在门禁并发时偶发；vitest 工作线程偶发 exit 134。两者未定位根因 |
| 浏览器与无障碍 | 见 §4；Playground（5173）S5 没有复跑，S4 跑过 |
| 未判卷的官方套件 | `data_model`、`actions`、`resolve_path` 等 |
| 独立评审 | S5 没有做独立的代码评审 |

后续处理（2026-12-17）：上表「SSE 慢消费保护」一行里的两项——慢消费保护与请求体校验——已在 S6.1 落地（`createAgentHttpHandlers`，见 [CURRENT](CURRENT.md)）。「未判卷的官方套件」一行已关闭：25 个套件全部判完，结果见 §5.1。「官方一致性」一行里的对外错误消息形状已在 S6.4 落地（复判见 §5.1 末尾）。「非 Koa 宿主的恢复」一行里的查询接口已在 S6.5 落地：`createAgentHttpHandlers` 给出查询类接口的处理器，仓外夹具的原生 http 服务上 done 丢失后的恢复经 HTTP 取回固定提交后走通；完整视图仍由宿主自己提供。本表其余各行保留验收当时量到的事实。

与官方协议的提交基准、`actionId` 防重放、提交事实三态与运行治理是本仓独有的扩展，官方协议到 1.0 都没有对应字段。它们不是标准，官方渲染器要经适配层才能接本仓服务端。
