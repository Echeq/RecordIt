# 中英文四种学习包组合修复

2026-12-12，桌面 RecordIt main；没有 Git commit、push、PR、真实模型调用或浏览器操作。

原因：v3 请求和 Transcript 导入复用了 `src/server/contracts.ts` 的旧版课程校验，旧规则只允许 zh→en、zh→es、en→zh，漏掉同语言。界面及 v3 类型支持四种组合，但之前测试没有穿过实际 HTTP 请求校验，漏检了这个问题。

修复：课程／学习包语言组合独立允许 zh→zh、zh→en、en→zh、en→en，并保留历史 zh→es；翻译 API 的语言对规则保持独立。同语言课程直接使用原文，翻译协调器不会调用云端、本地或 mock 翻译引擎。授课语言、学习包语言和原 Session.targetLanguage 的用途保持独立。

已验证：

- 四种组合分别经过真实 Node HTTP → 请求校验 → mock provider → v3 返回，提取和长课合并均成功。
- 四种组合的 Transcript 导出／重新导入均保持原授课语言、独立学习包语言及翻译目标字段。
- zh→zh、en→en 的普通／高质量翻译入口均返回原文，翻译引擎调用为 0。
- 最新 Windows main 只读复制进 Podman：59 套件、715 项全量测试通过；服务端子集 14 套件、137 项通过。typecheck、lint、服务端编译和 Web export 通过。
- 原 calculus JSON fixture SHA256 仍为 `F0FA4EEEE4270275E7855FCB04A07DFD99B315543CED3381044D98CF6E35034F`。

已更新独立预览 `http://127.0.0.1:18082/recordit`，镜像 `cd9b60dc3335f6e2c807fd6bece8557317309b6b61dd3b550bddf61a1f5cf42d`。原 8080 保留，未清空 IndexedDB。

代理更新需要重启，内存 Key 与 Admin token 会重新初始化。刷新 18082 后在 Settings 重新保存一次凭证；新的 Admin token 可在本机运行 `podman logs recordit-teaching-preview` 查看。再在 Import 选择中文输出并重试即可。

本次验证了校验与数据流；没有代用户调用真实模型，模型输出语言与教学质量仍由用户实际生成后验收。
