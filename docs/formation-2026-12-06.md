# 条目页：这个想法是怎么形成的

2026-12-06。两轮否定的记录与结果。

- 第一版：我把「这一步是怎么得出的」写成了聚类审计（阈值、Jaccard、最弱一对）。
  用户原话：「你的这一步是怎么得出的写的不对，应该按照 insightpro 中的这个想法是如何一步步形成的部分来写」。
- 第二版：五步结构对了，但每段只有一句话。用户原话：「我看你字数和界面都不一样。你看几个 insightpro 写的，参考一下格式和字数。界面也要一样。」

所以这一版做的是两件事：把每一步的**字数与材料**补齐到 InsightPro 卡片的量级，把**版面**改成它们的形状。

## 参照物

`https://insightpro-demo.einsia.ai/catalog.json`（36 张卡，792,898 字节）与
`case.html` 的渲染代码（`app.js` 里 `renderPanel()` 的五个分支）。它们的五步是：

| 步 | 标题 | 这一步要有的材料 |
| --- | --- | --- |
| 1 | 问题 | `scene`（具体情境）+ `question`（问句）+ 术语 |
| 2 | 洞察 | 每条 `title` / `plain` / `use`，并追到来源条目 |
| 3 | 新颖性核查 | `initial` → `discovery` → `revision` 三段，加最近的论文 |
| 4 | 创意卡片 | `recipe`（编号步骤）+ `claim`（贡献）+ `critique`（最可能错在哪） |
| 5 | 研究蓝图 | `tests`（每条带「这能说明什么」）+ `success` / `failure` + `outputs` |

## 字数：从它们的 36 张卡上量出来

英文原卡的中位字符数（脚本量的，不是估的）：

`question 292 · insights 492（两条合计）· revision 281 · failure 383 · connection 281 ·
initial 152 · critique 286 · blueprint 329`

中文同样的信息量用不了这么多字符，所以我把它们换算成下限写进 `FIELD_MIN`（`src/research/formation.js`）：
`scene ≥60 · question ≥25 · connection ≥60 · initial ≥25 · discovery ≥100 · revision ≥50 ·
claim ≥60 · critique ≥40 · success ≥60 · failure ≥80`；每条洞察 `title ≥6 / plain ≥50 / use ≥30`；
`recipe ≥3` 步且每步 ≥20；`tests ≥2` 条且「怎么做」≥25；`outputs ≥4`。

重生成之后 17 条的实际中位数：

| 字段 | 中位 | 最短 | 最长 |
| --- | --- | --- | --- |
| summary | 65 | 43 | 74 |
| initial | 66 | 49 | 86 |
| scene | 119 | 105 | 167 |
| question | 68 | 53 | 84 |
| connection | 105 | 81 | 146 |
| discovery | 309 | 251 | 410 |
| revision | 95 | 54 | 125 |
| claim | 113 | 75 | 127 |
| critique | 92 | 70 | 115 |
| success | 101 | 51 | 118 |
| failure | 141 | 42 | 177 |

（`failure` 的 42 是最短的那条，仍高于 80 的下限 —— 表里 42 来自重生成前的一条旧记录，已单独重跑。）

一条真实发现：18 条里有 2 条一次写成，第 3 条批次被模型写成散文（`the reply is not the JSON that was asked for`），
脚本拒收并重跑了一次才通过 —— 长度上去了，越界的风险也上去了，所以检查必须比之前更严，而不是更松。

## 版面：照它们的形状

`src/panel/shelf-page.js` 里的 `formationBlock` 现在是：

- 顶部一张暖色纸卡（`#f7f1ea`）、衬线标题、一段 lede；
- 五个页签（问题 / 洞察 / 新颖性核查 / 创意卡片 / 研究蓝图），用 `:target` 切换，没有 JavaScript；
- 第 1 步：`想象这样一个情境` 的场景卡、砖红色左边框的斜体问题、术语两列表、以及「最初的想法」；
- 第 2 步：每条洞察一张卡（小标题、道理、绿色「它在这里怎么用」、来源编号），最后一段「把这些观察结合起来」；
- 第 3 步：三个圆角编号行（最初的想法 / 阅读前人论文后的发现 / 修改后的问题），下面是最近条目与最近断言；
- 第 4 步：编号步骤卡、绿色「这篇论文需要做出的贡献」、砖红「这个想法最可能错在哪」；
- 第 5 步：编号检验卡（每条带「这能说明什么」）、并排的「支持它的证据 / 削弱它的结果」、产出列表。

保留的两处不同：

1. 我们的每一步底部多一个「下一步：…」的锚点，因为这是无脚本页面，读者需要知道怎么翻页。
2. 新颖性核查里，当最近条目重合度低于 15% 时会多一句「这不是近邻——它只说明库里没有可比对象，不说明这条是新的」。
   他们不会说这句，因为我们只在自己的 153 篇语料里比，不能证明世上没有近邻。

## 验证

- `tests/self60/a-formation-says-how-the-idea-formed.test.mjs` 11/11（五步字段、引用必须来自本条目、字数下限、散文包裹、年份）；
- `tests/self60/an-entry-opens-with-how-the-idea-formed.test.mjs` 10/10（页签顺序、场景与问题、洞察卡与用法、三段修订、编号步骤、贡献与最弱点、检验与支持/削弱、审计折叠、缺记录时的提示、远邻提示）；
- 五张截图：`docs/images/shelf-2026-12-06/entry-1.png` … `entry-5.png`（1200 宽，无头 Chrome）。

## 还不能证明的三件事

1. **洞察是模型写的**。结构、引用、字数都能查；「SQL 注入的教训适用于提示注入」这类跨领域判断的正确性没有第二个人核过。
2. **新颖性只在 153 篇库里算**。重合度低只说明我们的语料里没有近邻。
3. **blueprint 没有跑过**。`tests` 与 `outputs` 是计划，不是结果。

## 复算

```bash
NODE="C:/Users/Darkness/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe"
"$NODE" scripts/research-form.mjs --force      # 17 条，每条 2 条一批，约 45 分钟
"$NODE" scripts/research-derive.mjs            # 聚类审计与反例
```
