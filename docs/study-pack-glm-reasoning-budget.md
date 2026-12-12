# GLM-5.3-Flash 思考预算耗尽：确认结果与修复

2026-12-12，桌面 RecordIt main。用户提供了真实失败截图，本轮没有控制浏览器、没有新增真实付费调用，没有读取或导出 API Key。

## 已确认的直接原因

对应请求 `0ec48937-a72e-4e22-bd67-617cf3fc8fe3-1` 的安全日志：

| 指标 | 实际结果 |
| --- | --- |
| 输入 | 短转录 6 段、995 字符 |
| 模型 | zai-org/glm-5.3-flash |
| 供应商 HTTP | 200 |
| 等待响应头 | 120,889 ms |
| 接收正文 | 26 ms |
| 总耗时 | 120,919 ms，约 120.9 秒 |
| 输入 tokens | 2,316 |
| 请求 max_tokens | 6,000 |
| 生成 tokens | 6,000 |
| 其中 reasoning_tokens | 6,000 |
| finish_reason | length |

这次是模型生成 token 全部用于思考后截断。根据供应商 usage，最终答案没有获得 token 份额。失败发生在模型返回之后、JSON/schema 校验之前，不是用户没配好 Key，也不是这次网络超时。原 45 分钟课程最早的超时没有完整日志，不能一并认定为同一个原因。

此前按转录字符数分配 6,000/12,000/18,000 预算，漏掉了这类模型把思考计入 max_tokens 的行为。官方模型说明表示 GLM-5.3-Flash 不传 reasoning_effort 时默认 max，支持 low/high/max。见 [Z.ai 模型说明](https://huggingface.co/zai-org/GLM-5.3-Flash#note)。PPIO 页面也明确该模型常驻思考：[PPIO 模型页](https://resource.ppio.com/model/zai-org/glm-5.3-flash)。

## 已实施

- 新增 `src/server/teaching-model-policy.ts`：仅对 `api.ppio.com` 的 `zai-org/glm-5.3-flash` 应用模型策略，显式请求 `reasoning_effort: low`。
- 保留原教学答案预算，增加约 8K 思考余量并取整：短文本总预算 16,384，中等文本 24,576，较长文本或合并 32,768。这里是总预算余量，不是供应商保证的硬分区。
- 当前 995 字短材料使用 16,384；45 分钟 calculus 为 7,326 字，使用 24,576。
- `provider.ts` 区分“仅思考耗尽”和“答案写到一半截断”；不把 reasoning_content 当学习包，不因截断自动追加付费请求，不放宽 v3 校验。
- 参数被供应商拒绝时明确报 `reasoning_parameter_unsupported`，不会悄悄移除参数再请求。运维可用 `STUDY_PACK_GLM_REASONING_EFFORT=high|max|provider_default` 调整，普通用户无需改这个设置。
- 日志和安全诊断导出增加请求的 reasoningEffort、最终文本字符数及可计算时的 answerTokens；不记录思考原文或答案原文。
- 将失败记录中的“No cloud model”改为“No completed model result”，避免误导用户认为未配置模型。

Skill 的教学解释、真实课堂例题和引用约束未缩减；原转录与失败课程未删除；没有切分支或 Git commit/push/PR。

## 验证与限制

新增回归先复现了原来未发送 reasoning_effort、错误分类不准确的问题。修复后：typecheck、lint、59 套件/705 项全量测试、14 套件/133 项服务端专项、服务端编译、Web 导出全部通过。服务端专项包含在全量数内。

测试覆盖模型选择、思考总预算、完整课程答案容量、复现 6,000/6,000 思考耗尽、隐私、不兼容参数不重发。均使用 mock；不等于真实 PPIO 成功。

**尚需确认**：PPIO 当前路由是否接受并实际遵循 reasoning_effort，以及新预算下是否完整生成、教学质量是否合格。原生模型支持参数的文档不能替代 PPIO 真实推理验证。本轮未擅自追加付费调用。

## 当前预览和你的下一步

新版运行镜像 `2ec90cd1a8cde2cb65fd1971b8806ca0fa1d4eb7054db955bf0716292ec906f6`，继续使用 `http://127.0.0.1:18082/recordit`。旧 bingyan-host/8080 保留。代理更新需要重启，内存 Key 和 Admin token 因此重新初始化；IndexedDB 与 Saved 不受影响。

1. 刷新 18082。Settings 重新保存 PPIO Key，并填入本机 `podman logs recordit-teaching-preview` 显示的新 Admin token。
2. 打开 Saved 中已有的“Diagnostic: 导数短转录（6 段）”，点一次 Generate / retry Cloud AI；无需重新导入，也无需先反复点 Test connection。
3. 成功后再跑完整 calculus；如果仍失败，把新的 Request ID 告诉 Codex。可用下列命令导出不含 Key、令牌和正文的阶段记录：

```powershell
cd 'C:\Users\谷雨\Desktop\RecordIt'
.\scripts\collect-study-pack-diagnostics.ps1 -Since 30m -Output '.run\study-pack-diagnostics.json'
```

真实重试仍可能计费；不建议同时重复启动。不要把 Key 或 Admin token 发到聊天。
