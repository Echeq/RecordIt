# RecordIt — 2026-12-12

## 中文

- **学习包升级**：Cloud AI 统一使用 v3，覆盖录音、转录导入和命令行；清理旧版重复生成逻辑，保留独立的离线 Basic。
- **教学质量**：讲解更像同学之间交流，减少重复、否定句和防御性说明；作业与考试提醒精简，保留完整公式和必要推导。
- **体验改进**：中英文界面、手机布局、Saved 快捷删除、PDF 导出、标题公式渲染，以及作业截止/考试时间高亮。
- **稳定性**：补充超时、取消、分块进度和安全格式整理；修复重复 ID 导致整包校验失败的问题。
- **交付**：最新版作为 8080 主环境；代码推送到 `recordit-studypack` 分支，PR 由项目成员创建。自动化验证结果见本文件末尾。
- **注意**：容器重启后需重新配置内存中的 API Key；不同端口的 Saved 数据独立，可通过 Transcript JSON 导出/导入迁移。真实模型质量、长课耗时与手机实机仍需人工验收。

## English

- **Study Pack v3:** one Cloud AI pipeline for recordings, transcript imports and the CLI. Removed duplicate legacy generation; retained explicit offline Basic mode.
- **Teaching quality:** more natural explanations, less repetition and defensive wording, concise announcements, complete formulas and necessary derivations.
- **User experience:** English/Chinese UI, mobile layouts, quick deletion in Saved, PDF export, rendered formulas in titles, and highlighted deadlines/exam dates.
- **Reliability:** bounded timeouts, cancellation, chunk progress and safe output normalization, including duplicate content-ID repair.
- **Delivery:** the latest app is the primary 8080 environment. Changes are published on `recordit-studypack`; a team member will open the PR. Validation results are recorded below.
- **Notes:** restart clears in-memory API credentials. Saved data is separate per browser origin; move transcripts with JSON export/import. Real-model quality, long-lecture latency and native mobile behavior still need manual acceptance.

## Validation / 验证

72 suites / **777 tests passed**; server subset: 16 suites / **164 tests passed**. Typecheck, lint, server build and web export passed.

72 个套件 / **777 项测试通过**；其中服务端专项 16 个套件 / **164 项通过**。类型检查、lint、服务端构建及 Web 导出通过。旧版云端功能退役后，对应测试已替换为 v3 唯一入口和旧接口停用测试。
