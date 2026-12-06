# 条目层：把 1987 条已核验的 claim 变成人能读的页

2026-12-06。这一层是照 InsightPro 的形态做的（他们 105,159 条 insight/problem、856 个领域、256,227 篇论文），
但我们能搬的只有**形状**，不能搬他们最省事的那一步。

## 为什么不是照抄

InsightPro 自己发布的数据集 `Einsia/InsightPro` 的 `statistics.json` 写着：

| 字段 | 值 |
| --- | --- |
| `unique_papers` | 256,227 |
| `source_cards` | 256,129 |
| `source_card_basis.abstract` | 116,660 |
| `source_card_basis.unspecified` | 110,330 |
| `source_card_basis.fulltext` | **29,139（11.4%）** |

也就是说，他们 25.6 万张 card 里只有一成出头是建在全文上的，其余建在摘要上，或者没记依据。
我们这边：153 篇工作记录全是 arXiv HTML 正文读下来的，1987 条 claim 每条带逐字引文与 SHA-256 快照，
1,941 条带章节定位符。**质量这条路我们不必抄他们；缺的是把已有的东西变成页面的那一层。**

所以这一层要守住的是一条：**页面上出现的每一句话，都必须是账本里已有的字节，而不是模型写的一句概括。**

## 三层结构

1. **claim（账本）** — `~/.dsh/loom/research/ledger/claims.jsonl`。每条 claim 的文本形如
   `<论文标题> — §3.1 Overview: <断言>`，并带 `quotes`（在快照里逐字核过的片段）。
2. **条目（entry）** — `src/research/insights.js` 把 claim 聚成条目。statement 是**某一条成员 claim 的一句话**，
   逐字复制；`members[]` 保留每条的 quote 与 `[c-…]`；`paperCount` 按论文去重；`kind` 从措辞读。
3. **页面** — `src/panel/shelf-page.js`，宿主直渲染（`/dsh-loom/research`）。同一路径靠 `Accept` 分流：
   浏览器拿到 HTML，脚本拿到它原本依赖的 JSON。

## 三个被数据逼出来的设计

**拆标题。** 第一版不拆，聚类按「Introduction」聚合，四十条里全是同行评审套话。1987 条里 1,930 条带
`— §…` 定位符，拆出 `sentence` 之后，聚类才是按断言而不是按章节名发生的。

**按语料自己的 DF 过滤。** 停用词表不可能知道「language / agents / large」是这套语料的家具——
每篇引言都以它们开头。出现在超过 30% claim 里的词被当作家具剔除。**这条只在语料 ≥ 8 条时启用**：
三条 claim 里被三条都用的词是主题，不是家具（这个 bug 让第一次跑规格时三行 fixture 聚不出任何条目，
是规格抓到的，不是我看出来的）。

**statement 是一句，不是一段。** claim 的 `sentence` 常常是一整段两百词的正文（带十几个引用）。
把它印在标题上，页面立刻变成墙。`sentencesOf` 在成员自己的段落里切句（`(?<=[.!?])\s+(?=[A-Z("'])`，
40–400 字符），`leadSentence` 选与其他成员共享罕见词最多的那一句——**选，不写**，所以它仍然是账本字节的子串。

## 当前数字（2026-12-06）

```
claims 1987 · entries 40 · directions 10 · papers in entries 157
kinds: method 34 · anomaly 3 · taste 3
```

40 条是上限（`--max-entries 40`），不是自然收敛：阈值 0.08 下真实条数是 546 条、覆盖 303 篇。
上限是为了先能读，不是为了让数字好看。条目页与 `docs/research/insights-2026-12-06.md` 是同一批。

由 cc（`auto/deepseek-v4.1-flash`，`--effort high`）真跑出 5 个方向的 15 条洞察（r1/r2/r3/r6/r8），
全部通过 `checkInsights`：每条 ≥3 个 `{claimId, quote}`，quote 在账本里逐字命中，`counter_evidence`
即使是空的也必须写成 `[{searched:false, why}]`。

## 已知会错的地方

- **`kind` 是措辞启发式**：否定词→taste、however/conflict→anomaly、其余→method。它会错，而且错在页面上。
- **聚类是词面而不是语义**：同一份账本永远给出同一条目（这是特性），但换个问法的同一件事可能分到两条。
- **medoid 可能选到套话**——所以现在选的是「与其他成员共享罕见词最多的一句」，不是最居中的一段。
- **`tensions` 只检出 1 对**：规则是「共享 ≥4 个罕见词、Jaccard ≥0.45、两侧否定符号相反」。宁缺勿滥，
  但也不能声称「没有分歧」。
- **只覆盖有 claim 的论文**：352 条证据里 332 条能解析出 arXiv id，307 篇有 ≥1 条 claim；
  153 篇工作记录与它们的重叠是 104 篇。

## 还没做的

- 其余方向（r4/r5/r7/r10 与 `other`）还没有条目级的洞察事实表——生成脚本在，跑一轮约 2 分钟。
- 没有「一步步形成界面」的向导（InsightPro 的 Stage 0→4 流水线）；我们是把每一步做成可重跑的命令
  （`research-insights.mjs`、`research-insight-pack.mjs`），没有做成交互式向导。
- 前端只是四页，没有线索图；线索图是我们比他们强的部分（`citegraph` 的共被引矩阵），值得单独做。
