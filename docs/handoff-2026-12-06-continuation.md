# 旧会话交接：session-c383fa7d（2026-11-15 → 2026-12-06）

旧会话在 2026-12-06 12:35（本地 20:35）因 232 MB 上下文无法压缩而停摆。这份文件是把它搬到新会话的上下文摘要，不是又一份设计文档。

## 一句话

围绕 `C:\Projects\RSI` 的 **dsh-loom（RSI 插件）**：先做 RSI 循环与质量/成本控制，再做 Auto 编排（spec-superflow 规划 + 按角色/难度调度 harness 与 magpie 模型），最后把调研库做成 InsightPro 的形状（五步形成过程、完整创意卡片、技术概要、研究蓝图实跑）。

## 会话里发生了什么（按用户原话的主线）

### 11-15 → 11-17：把插件做到"比市面大多数好"
- 调研先行，逐项优化；用 DeepSWE 子集替代有缺陷的 SWE-bench Verified。
- 指出当时的调研能力不行：只读摘要、方向覆盖太浅、没有自己的思考与融会贯通。
- 做 T1/T2/T3 实验（预算从 ¥0.5 加到 ¥2），把单轮做便宜，建立台账。
- 要求写一份协议，让别的对话使用 RSI 时也能按同一套实验/上报流程走（`docs/rsi-experiment-protocol.md`）。

### 11-19 → 11-25：调研能力与结构化调研库
- 八个方向（r1–r8）精读，每个方向 30 篇量级，并行 subagent；要求交叉结论、桥接工作、共引矩阵（`docs/research/synthesis-2026-11-23.md`、`scripts/research-synthesis.mjs`）。
- 把调研沉淀成结构化库：每篇工作有出发点、pipeline 图、分点机制、总结与展望、不足；人看 Markdown，agent 看结构化数据。
- 给 RSI 面板加只读调研 route（索引 + 单篇），前端入口、分类、mermaid 与 arXiv 原图。
- 用户反复要求：不要闷头干，要 ReAct 式 research-do 平衡；不要做到一半就问。

### 11-28 → 12-02：Auto 编排与面板
- 两个胶囊开关：RSI、Auto；Auto 要先用 spec-superflow 规划角色，再按角色/难度自动选 harness（dsh/cc/codex/agy/grok）与 magpie 模型。
- T3 code 前后端都不好用，去掉；harness 路由改用 T3 已有的那套。
- 面板参考 dsh-maestro-codex、dsh-ccgui、magpie：上边栏加面板，展示角色分配、harness、模型；CLI/模型选择、图标、Pass rate 与 Intelligence Index 两张图（可切 cost/speed）、自动识别 CLI 版本。
- 多次修复 RSI/Auto 开关与面板不出现、风格不对齐、编排页空白/黑白/排版挤在左上角等问题。

### 12-06：InsightPro 形状的调研库（最后一轮）
用户给出 InsightPro 的论文、GitHub、数据集与 demo，要求取长补短；随后连续四轮否定与细化：

1. 面板 UI 太丑、全英文、未编译 markdown、乱码。
2. 每条只有一句话，看不出怎么分析；要中文形成过程、引文中文翻译、反例核对。
3. "这一步是怎么得出的"写错；要按 InsightPro 的"问题 → 洞察 → 新颖性检查 → 创意卡片 → 研究蓝图"。
4. 字数与界面要和 InsightPro 一样；随后指出四个具体 bug：
   - 点「问题」后卡片空白
   - 下一步按钮太小，缺上一步
   - 每个想法卡片要能跳完整创意卡片与技术概要
   - 研究蓝图需要跑

这四件事的落地记录见 `docs/blueprint-2026-12-06.md`；最后一次修复是本仓库的 `64d61ad`。

## 项目当前状态（2026-12-06 22:00）

- 仓库 `C:\Projects\RSI`，HEAD `64d61ad`，工作区干净。
- 调研库：17 条条目、153 篇读过正文的工作、10 个方向；页面在 `/dsh-loom/research`、`/dsh-loom/research/insights`。
- 条目三视图：条目（五步）/ `card`（完整创意卡片）/ `tech`（技术概要）。
- 研究蓝图：`research/out/insights/runs.json` 已有 `ins-4db8b038725d` 的 18 次注入试点（干净 0/6、被注入 6/6、加固后 6/6，1 次失败计入分母），并已共享给其余 11 个注入检验（`sharedFrom`）。
- 验证：`tests/self60/` 104/104；`scripts/test-all.mjs` 452/452；`scripts/verify.mjs` 124/124。
- 运行中的 DSH 仍加载旧模块：界面修复要按右上角刷新（或重启）后才看得到。

## 没做完 / 下一步

1. ~~其余条目的研究蓝图~~ **已完成（2026-12-06 22:05）**：11 个未跑的注入检验共享 `ins-4db8b038725d` 的试点，页面标注「共用试点」；余下 7 个里 6 个已标 `blocked` 并写清缺项（人工审阅 / 冻结评测集），只有「干净任务回归」仍是 `not-run`（`cost-latency` 执行器未实现）。
2. **运行中的 UI 验收**：刷新后逐页看五步 tab、上一步/下一步、卡片两个视图、蓝图数字。
3. **调研库已知缺口**（页面与文档都承认）：
   - 译文只覆盖现有 40 条 gloss；新增条目会退化成英文；
   - 聚类是词面 Jaccard，不是语义；
   - `kind` 是从措辞读的启发式；
   - 没有线索图（citegraph 的共引矩阵值得单独做）；
   - RSI 面板的「调研」一节只到方向/论文，条目入口是独立路由。
4. **Auto/RSI 的真实路由验证**：用户多次要求用真实战役验证 Auto 的规划、角色分配、harness/模型组合；当前活跃战役见 `rsi_dashboard`（pill-route2 / inflight-recover 已停，t3-trial 已收敛）。

## 旧会话本身

- 日志：`~/.dsh/sessions/--C-Projects-RSI--/session-c383fa7d-.../session.v4.jsonl.zstd`
- 备份：同目录 `session.v4.jsonl.zstd.bak-20261206T135140`（21:00，压缩前的原始状态）
- 2026-12-06 21:51 曾在文件末尾补过一次合法的手动压缩（保留 system，替换 25,196 个表面节点）；21:56 宿主仍持有旧内存态，按旧 seq 追加，产生重复 seq，修复未生效。已回滚到 21:00 的备份，不再原地修。
- 结论：这个会话不能靠自身压缩恢复；上下文以本文件 + 新会话为准。

## 入口：不要记端口

桌面版启动宿主时固定传 `--port 0`（`dsh-desktop-host/lib/index.js` 的 `args`），端口由系统每次重新分配，所以**任何写死的 `http://127.0.0.1:<端口>/…` 在下次启动时都会失效**。这不是插件要单独起的服务，页面就是运行中的宿主自己提供的。

- 服务端页面（`/dsh-loom/research`、`/insights`、条目页、创意卡片、技术概要）随时可用，与端口无关，只跟当前窗口同源。
- 面板里现在有两个相对链接：会话头部「RSI」下拉里的「灵感卡片 →」，和完整面板「调研」一节标题右侧的「灵感卡片 →」。它们都指向 `/dsh-loom/research/insights`，打开的是当前端口的页。
- 客户端改动（`client/index.js`）用右上角刷新（unlag 重新下发 bundle，端口不变）；只有服务端模块改动才需要重启。别为了看界面反复重启。

规格：`tests/self60/the-shelf-is-one-click-from-the-panel.test.mjs`。

## 常用复算命令

```bash
NODE="C:/Users/Darkness/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe"
"$NODE" scripts/test-all.mjs
"$NODE" scripts/research-blueprint.mjs --plan
"$NODE" scripts/research-blueprint.mjs --entry ins-4db8b038725d --run
```
