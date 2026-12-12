# 生成速度与 commonMistakes 缺失修复

2026-12-12，Desktop/RecordIt main。本轮没有操作浏览器或发起新的付费调用。

## 最新一次真实请求说明了什么

Request `134388bc-4294-4e77-8dd6-56ccf8c39776-1`：6 段、995 字的短转录；HTTP 200；等待供应商完整响应约 54.6 秒；接收正文约 20ms。输出 3,427 tokens，其中思考 21、答案 3,406，结束原因 stop；JSON 解析成功，最终 v3 schema 校验失败。

因此这次已不是“全部预算用于思考”。主要时间在等待 PPIO 返回非流式结果；当前证据不能进一步拆分供应商排队、预填充和逐 token 生成各花多久。max_tokens 上限为 16,384，但实际没有用完，单纯降低上限不能可靠提速，还可能造成截断。

用户随后提供的字段错误是 `classroomExamples[1].commonMistakes` 缺失。它导致已生成的整包无法保存；不能将 stop 或 HTTP 200 等同于学习包验收成功。

## 已修改

- `src/server/teaching-output.ts`：在供应商适配边界，仅将例题遗漏的 commonMistakes 清单规范为 []，表示模型未提供该清单。显式 null、字符串、错误引用、缺失引用等仍不合法；不修改正文、公式、步骤或补造知识。
- `src/server/provider.ts`：规范化后仍执行原严格 v3 校验，并记录发生了空清单默认处理。不会额外发起一次模型请求来修复这个字段，也不把 reasoning_content 当作答案。
- `.opencode/skills/study-pack/SKILL.md`：强调每条例题都要包含 commonMistakes 数组；让短材料按实际内容展开；减少 overview、sections、keyConcepts 和 examples 之间的重复解释，保留教学逻辑和完整必要步骤。没有缩减 45 分钟课堂的教学覆盖要求。
- `src/server/__tests__/teaching-empty-list.test.ts`：复现用户提供的实际字段错误，验证安全补齐、单次模型调用和继续拒绝非法内容。Domain schema 没有放宽；未经适配的缺字段原对象仍校验失败。

## 验证与部署

Windows 当前 main 源码只读复制进 Podman：60 个套件、719 项测试通过；服务端子集 15 套件、141 项通过；typecheck、lint、服务端编译及 Web export 通过。

已构建并更新 `recordit-teaching-preview`，继续使用 `http://127.0.0.1:18082/recordit`。镜像 ID `58f2b7d84e0513d8a530a121c1928aefb962631e7a92ee5cad5df6bb06da4f74`。旧 bingyan-host/8080 保留，未清空 IndexedDB，原 calculus fixture 未修改。未做 Git commit、push 或 PR。

没有把 mock 测试当作真实教学质量或提速验证。旧的失败响应正文未保存，不能从阶段日志恢复原学习包；需要用户下一次明确生成来验收修复。

## 怎样进一步提速

1. 本轮已加入的去重复提示词有机会减少生成量，但真实效果尚未测量，不能承诺新的秒数。
2. 流式展示能更早开始阅读，不必等整个包到齐；总耗时未必减少。PPIO 支持流式调用：[官方接口指南](https://resource.ppio.com/docs/model/llm)。当前尚未实现该展示，不能声称已获得流式体验。
3. 若目标是明显缩短总耗时，需要同一材料对比其它模型／路由的速度和教学质量，或在真正分块的长课上评估有限并发。当前短材料只有一块，分块并发帮不到本次请求。模型基准测试需用户授权或自行执行，不擅自增加费用。

## 用户操作

刷新 18082；代理重启已清空内存 Key 和 Admin token，请重新保存一次凭证。新的 Admin token 在本机 `podman logs recordit-teaching-preview` 中查看。随后从 Saved 打开已有短转录，点一次 Cloud 重试即可，无需重新导入。成功后核对正文、公式、引用和教学质量，再验收完整 calculus。

如仍失败，提供 Request ID 与页面的字段错误即可，不要发送 Key 或 Admin token。
