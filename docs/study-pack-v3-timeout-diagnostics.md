# RecordIt v3 超时修复与真实模型验收

2026-12-12；桌面 `C:\Users\谷雨\Desktop\RecordIt`，main。没有 Git commit、push、PR、Podman 重装、WSL 或代理修改。两个原始 calculus fixture 的 SHA256 与上一轮一致。

**当前结果：请求生命周期、诊断和界面修复已部署；尚未证明真实 PPIO 生成稳定。真实模型未授权给代理执行，本轮未发出付费推理请求。浏览器后续验收按用户最新要求由用户操作。**

## 1. 根因与证据边界

已经证实的代码缺陷：原前端在 180 秒终止 v3 POST；原服务端上游 fetch 没有请求截止和客户端断开取消关联，无法判断是否还在计算；原界面直接透传 signal timeout，且没有阶段和耗时。因此原来的失败会结束前端等待，却不一定终止供应商计算，也容易引发重复手动生成。

修复前新增的回归测试确实失败：上游 fetch 的 `signal` 为 undefined，阶段事件缺失。修复后 mock 和真实 Node HTTP 到 mock 上游验证了这些行为。

**尚未查明的真实根因**：PPIO 那次请求为什么没有在 180 秒内完成。原日志没有响应头、正文、token 或解析阶段证据，不能追溯认定是排队、推理时长、参数兼容、响应截断或其它错误。models 地址 HTTP 200、health live、settings configured 均不是成功推理的证据。本文不将延长窗口或 mock 通过视为真实生成修复完成。

## 2. 供应商核对

[PPIO 的 GLM-5.3-Flash 页面](https://resource.ppio.com/model/zai-org/glm-5.3-flash)列出模型 ID、常驻思考、1M 上下文、约 131.1K 最大输出及结构化输出支持。18,000 未超过页面公布的最大输出，但这不能证明当前账号路由的真实行为。

[PPIO Chat Completions 文档](https://resource.ppio.com/docs/models/reference-llm-create-chat-completion)说明 max_tokens、SSE 和 usage；[结构化输出指南](https://resource.ppio.com/docs/model/llm-structured-outputs)说明 response_format 配置。模型页面支持结构化输出不等于此次请求的 json_object 已通过真实推理验证。

本轮没有盲目加入未经该 PPIO 路由验证的 reasoning_effort、enable_thinking 或其它专用参数。没有把其它供应商对同名模型的实现当作 PPIO 保证。现阶段继续使用非流式调用，先测出实际阶段；若实测显示持续在响应头等待超过预算，最小下一步是代理侧 SSE 接收及安全进度传递，最终仍完整校验 v3，无需直接引入队列或复杂账号系统。

## 3. 本轮修改文件

| 文件 | 本轮职责 |
| --- | --- |
| `src/domain/generation-policy.ts` | 共享预算、生成阶段、请求 ID、可取消 deadline；按输入长度选择输出预算 |
| `src/server/generation-context.ts` | 服务端公开策略、安全日志字段投影 |
| `src/server/teaching-route.ts` | v3 请求 ID、阶段日志、断开取消、重复生成保护、结构化错误 |
| `src/server/provider.ts` | 上游 AbortController、响应头与正文计时、usage/finish_reason、JSON/schema 结果和错误分类 |
| `src/server/main.ts` | v3 路由接线、预算接口、health 的策略元数据、请求头 CORS |
| `src/features/study-pack/teaching-pipeline.ts` | 整个生成窗口、分块进度、取消、友好超时、手动重试及同课程防重复 |
| `src/features/session-ui/ports.ts`、`study-pack-port.ts`、`types.ts`、`useLiveSession.ts` | 将进度与取消接入录课后的生成流程 |
| `src/app/recordit/import.tsx` | 先保存转录再检查服务；失败可打开原转录；进度、取消及重试 |
| `src/app/recordit/session.tsx`、`src/app/(session)/live.tsx` | 历史课程和录课页面的生成状态与取消 |
| `GenerationStatus.tsx` | 真实阶段、实际耗时、完成分块数量、Request ID 和取消按钮 |
| `scripts/collect-study-pack-diagnostics.ps1` | 仅导出白名单诊断元数据，排除启动 Admin token 与正文 |
| 新增 diagnostics、transport、generation-status 测试及现有 pipeline 测试 | 截止、断开、正文等待、截断、隐私、重复请求、重试和 UI 时间回归 |

原转录、v2/v3 校验标准和三栏目教学要求保留。未修改 Skill 来缩短教学内容，也未变更旧 8080 的代码。

## 4. 超时与重复请求策略

默认策略是待实测校准的初始值，不是已被真实模型证明的最终 SLA：

| 项目 | 默认预算 |
| --- | --- |
| 服务健康检查 | 5 秒 |
| 代理翻译 completion | 30 秒 |
| 凭证探测 | 10 秒，独立于教学请求 |
| 教学生成整体客户端窗口 | 最多 600 秒，包含分块、合并和保存前检查 |
| 单次上游提取 | 最多 420 秒，并服从剩余整体窗口 |
| 单次上游合并 | 最多 540 秒，并服从剩余整体窗口 |
| 客户端与上游之间余量 | 至少预留 15 秒用于错误返回；越临近整体截止，上游预算越短 |

服务端 `STUDY_PACK_TIMEOUT_MS` 可设置 30,000—600,000 毫秒的整体窗口，公开的 health/config 响应让前端使用同一策略。输出预算按原文字符数设置为 6,000（≤2,000 字符）、12,000（≤8,000 字符）、18,000（更长或合并），没有要求模型用完预算。短文本仍走完整教学 schema；真实思考 token 分配和教学质量需要按日志检验。

客户端取消、导航离开和 HTTP 断开尽可能取消上游。截止覆盖 fetch 和正文接收。取消不能保证供应商停止计算或计费。超时、网络错误、无效输出均不自动重试；只有明确 HTTP 400/422 拒绝 response_format 时，允许在同一截止内去掉该参数重发一次。

前端即时锁、pipeline 同课程锁，以及服务端同 session 的在途锁共同减少重复点击；请求 ID 重用也会被拒绝。服务端保护仅针对当前单进程，不等于正式部署的配额、身份验证或分布式幂等系统。

失败保留 session 和 Transcript；用户可以明确手动重试或主动选 Basic，不会静默降级。导入健康检查失败也能在 Saved 找到已保存的转录。

## 5. 可观测性

每次提取/合并都有 Request ID，记录模型、字符数、片段数、分块数及当前分块、阶段、HTTP 状态、等待响应头耗时、接收正文耗时、总耗时、输入/输出/推理 tokens（供应商提供时）、finish_reason、JSON 解析、schema 结果、取消/超时/供应商错误。

不记录 API Key、Authorization、prompt、原始响应内容或课堂正文。usage 缺失时不估造 token 数；非流式等待没有虚构的百分比。

```powershell
cd 'C:\Users\谷雨\Desktop\RecordIt'
.\scripts\collect-study-pack-diagnostics.ps1 -Since 30m -Output '.run\study-pack-diagnostics.json'
```

这份 JSON 可用于分析失败阶段。不要发送 `podman inspect` 的环境变量、原始 Key 或 Admin token。

## 6. 测试与真实验收状态

| 验证 | 结果 |
| --- | --- |
| 最新 Windows main 只读复制进 Podman，typecheck / lint | 通过 |
| Jest 全量 | 58 套件 / 700 项通过 |
| Server 专项 | 13 套件 / 128 项通过，包含在全量内 |
| Server build / Web export | 通过 |
| mock 响应头迟迟不到、正文卡住、输出 length 截断、schema 错误 | 通过，明确区分失败并且不自动重复调用 |
| 真实本地 HTTP 客户端断开 → mock 上游取消 | 通过 |
| 同课程重复 HTTP 请求 | 409，未启动第二次上游 |
| 客户端取消、保留转录、明确重试 | 通过 |
| UI 实际耗时、分块计数和取消 | 自动化通过 |
| 普通用户不传 Admin token 使用服务器共享凭证生成 v3 | mock HTTP 200；管理员设置安全测试仍通过 |
| 6 段短材料 | 本地 Basic CLI 通过，995 字、324 秒原课程内容、有效 v3、无提醒；不是 Cloud 质量结论 |
| 完整 45 分钟 fixture | 原有 mock 提取/长文本合并/引用测试通过；本轮真实模型未运行 |
| 真实短转录 / 45 分钟 PPIO 耗时、完整性 | **未测，无实际耗时结论** |
| 浏览器导出 | 已操作现有 Basic v3 与 Transcript 的导出按钮，用户已看到保存框；文件保存、解析、UTF-8 与重新导入待用户完成 |
| v2 真实浏览器导出 | 未完成；不能用已有自动化导出测试替代 |

浏览器最初因旧的停止操作要求被自动审批拦截；按本轮明确授权重试后允许访问。下载事件等待和内部下载页访问受到工具限制；随后用户明确要求停止浏览器操作，已停止，不再继续控制浏览器。

## 7. 当前 Podman 状态

新版 `recordit-teaching-preview` 已重新创建并运行于 **http://127.0.0.1:18082/recordit**，镜像 ID：`fa52e6dc6b6f56687df88530fcc4927f911b0720d7d3d42d952eade2b80ef648`。health、config、首页 HTTP 检查通过。刚重启时 health 为 stub、configured 为 false，这是内存凭证清空的预期结果，需重新配置后再做 Cloud 验收。

旧 `bingyan-host` / 8080 未停止或删除。未清理浏览器 IndexedDB。刷新页面即可使用新静态资源；仍使用相同 `127.0.0.1:18082`，不要切换 localhost 或 8080。

```powershell
cd 'C:\Users\谷雨\Desktop\RecordIt'
.\scripts\podman-check.ps1
# 后续源码改动需要重新构建时：
.\scripts\podman-preview.ps1
```

预览脚本构建最新源码；已有容器不会被它自动替换，按脚本输出命令更新即可。当前本轮更新已经执行。

## 8. 你现在的操作步骤

1. 当前保存框可以自行选择位置保存；不需要把 Key 或令牌发给 Codex。刷新 18082，进入 Settings，使用 `podman logs recordit-teaching-preview` 在本机查看新的 Admin token，然后重新保存 PPIO Key、原 Base URL 和模型。Save 后即可做真实 v3 验收；Test connection 是另一个探测，不能代替 v3 成功。
2. Import transcript 选择本报告旁的 `calculus-short-diagnostic.json`，输出英文、Cloud 模式。先只点一次 Generate，等成功或明确失败，记下耗时和 Request ID。这个步骤会调用真实 PPIO，可能计费。
3. 短材料成功后，再导入原始 45 分钟 calculus（或使用内置示例）跑一次。核对定义、平均/瞬时变化率、切线、链式法则、驻点与极值、真实作业和暂定考试；检查例题和引用。不要同时启动多次，失败后先收集阶段日志再决定重试。
4. 要验证取消，可另开一次明确测试并按取消，核对课程原文仍在 Saved；不能因此假定供应商不收费。无需清除数据库。
5. 对成功 v3 及 Transcript 分别点 Export，选择位置保存，用编辑器以 UTF-8 打开，确认中文正常、JSON 可解析。Transcript 的版本应为 `RecordIt Transcript JSON v1`，学习包为 `LecturePack JSON v3`。把实际导出的 Transcript 再选入 Import，先用 Basic 验证往返，避免为文件格式测试额外调用模型。
6. v2 可用已有历史 v2，或在新版首页 Demo & diagnostics 离线 replay 得到旧版演示学习包后导出；必须在 18082 的新版前端验证。不要用旧 8080 前端的 File.create 行为判断新版。
7. 如仍失败，运行第 5 节的收集命令，提供 Request ID 和诊断 JSON。可据 upstream_request/headers/body、finish_reason 和 schema 结果确定下一步；在真实证据出现前不宣布模型问题解决。

## 9. 正式上线权限

本地管理员用 Admin token 修改服务器凭证；普通学生不需要管理权限。正式部署可由服务器环境或运维 secret 注入共享 AI 凭证，启用 live 模式，学生只做课程上传授权和生成，不接触共享 Key。

当前教学接口不要求学生 Admin token，管理员 POST/DELETE settings 和凭证探测仍受原权限保护。公开上线前需要访问控制、每用户配额、频率限制和多实例一致性设计；本轮没有新增账号系统。当前防重复锁不能替代这些上线要求。
