# 条目页的「这个想法是怎么形成的」

2026-12-06。用户看完第一版推导链（阈值、Jaccard、最弱一对）后的原话：

> 你的这一步是怎么得出的写的不对，应该按照 insightpro 中的这个想法是如何一步步形成的部分来写，
> 看看 insightpro 是如何生成的？

于是对照了 InsightPro demo 的 `catalog.json`（`.tmp/ip-catalog.json`，792,898 字节，36 张卡）
里每张卡的 `guide` 字段。它的十六个键是：

`title / summary / scene / question / terms / insights / connection / initial / discovery /
revision / recipe / claim / success / failure / tests / outputs / example`

并把它压成用户指定的五段：

| 段 | 用户的话 | 这一页上是什么 |
| --- | --- | --- |
| 1 · 问题 | 阅读领域问题，审视具体情境 | `scene`（一个具体场景）+ `question`（一句话问题）+ `terms`（术语表） |
| 2 · 洞察 | 阅读洞察，并追溯到来源论文 | `insights[]`，每条 `plain`（道理）+ `use`（和这条路有什么关系）+ `cite`（账本里的 `c-…`） |
| 3 · 新颖性检查 | 把候选想法与最接近的前人工作比较 | `discovery`（逐年，带 `[c-…]`）+ 最近的条目（重合度、共享词、只有这条有的词）+ 账本里最近的断言 |
| 4 · 创意卡片 | 把修改后的主张变成明确的步骤 | `revision` + `claim`（可被推翻的一句话）+ `recipe`（≥2 步）+ `success` / `failure` |
| 5 · 研究蓝图 | 把创意卡片展开为研究计划 | `tests[]`（三列：名字 / 怎么做 / 这条实验能排除什么）+ `outputs[]` |

## 哪些字是模型写的，哪些数是脚本算的

- 模型（`cc`，`auto/deepseek-v4.1-flash`，`--effort high`）写：scenario、question、terms、
  insights 的 `plain`/`use`、discovery 的叙述、revision、claim、recipe、success/failure、tests、outputs。
  它的输入只有 `research/out/insights.json`（条目与成员引文）与账本里那些引用的断言，
  **没有给它任何外部知识**。
- 脚本写：年份（从 arXiv id 推）、`discovery` 的时序（按年份排，无年份置尾）、
  新颖性检查的全部数字（共享词、重合度 Jaccard、只有这条有的词、最近的账本断言）。
  页面底部明说「第三、五步的数字由脚本算出，其余由 … 写成」。

## 五条硬约束（`checkFormation` 会拒）

1. `insights` 每条必须带 `cite`，且是这一条自己的成员 id —— 防止「洞察」悬空。
2. `discovery` 必须引用 ≥1 条证据（`[c-…]`）—— 防止「前人没做过」这种没有出处的断言。
3. `recipe` ≥2 步、`tests` ≥1 条、`outputs` ≥2 项 —— 防止「研究设想」写成一句口号。
4. 八段文字字段非空。
5. 五段一次生成、整条落盘或整条丢弃（`mergeFormation`），不写半条。

17 条全部一次通过，0 次重写。

## 换掉了什么

上一版把「这一步是怎么得出的」写成**聚类审计**：阈值 0.12、Jaccard、最弱的一对、0.6×/1.4×
重跑会拆成几组。它证明「这组是怎么聚起来的」，但没回答「这个想法是怎么长出来的」。
现在聚类审计收进 `<details class="audit">`，标题是「这些数字是怎么算的（聚类审计，不是形成过程）」，
默认折叠 —— 想复核的人仍在，不想看的人不必看。

## 远邻的诚实处理

新颖性检查会算最近的条目重合度。真实数据里这个数常常很低（样例条目最近的一条只有 7.6%）。
页面在这种情况下打印：

> 注意：最近的一条也只有 8% 重合，这不是近邻——它只说明库里没有可比对象，不说明这条是新的。

因为「库里没有近邻」与「世上没有前人工作」是两件事，而这里只能证明前者。

## 不能证明的三件事

1. **洞察是模型写的**。五段有 temp1 结构、有引用约束，但「A-MEM 是 MemGPT 的记忆条目版」
   这类判断的正确性没有第二个人核过；能核的只有它引的那条断言确实在账本里、确实逐字命中快照。
2. **新颖性只在 153 篇库里算**。重合度低不代表新，只代表我们的语料里没有近邻；
   语料本身是「2011–2026、arXiv HTML 可渲染、九个方向」的子集。
3. **blueprint 没有跑过**。`tests` 与 `outputs` 是计划，不是结果；
   这一页能证明的是「条目可追溯到断言」，不能证明「条目提出的实验可行」。

## 复算

```bash
"C:/Users/Darkness/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe" \
  scripts/research-form.mjs --force            # 17 条，含 novelty
"C:/Users/Darkness/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe" \
  scripts/research-derive.mjs                  # 聚类审计与反例
```
