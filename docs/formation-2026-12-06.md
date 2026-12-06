# 从「这一步是怎么得出的」改成「这个想法是怎么形成的」

2026-12-06 晚。上一版条目页有一段「这一步是怎么得出的」，七步，每步带阈值、Jaccard、最弱一对。
它证明的是**这组句子是怎么被聚起来的**，不是**这个判断是怎么来的**。前者是聚类审计，后者才是读者要的。

## 一、InsightPro 写的是什么

拉下 `https://insightpro-demo.einsia.ai/catalog.json`（792,898 字节，36 张 Idea Card）看到的形态是六段：
`initial`（起点假设）→ `finding`（查过之后已有的工作）→ `revision`（因此修改）→ `connection`（靠什么接起来）
→ `critique`（弱点）→ `blueprint`（可执行的验证步骤）。

第 1 张卡的原文：

- initial：「Evaluate tool agents on asynchronous workflows with write verification, recovery-failure labels, and oracle state hints to measure capability.」
- finding：「Gaia2 already has asynchronous events and write verification. ContractBench already checks staleness, backoff and compensation failures. LUMINA already measures capability with oracle state injection.」
- revision：「Compute the best success rate any policy can reach with the agent's own observations and budget, separate the information gap from the decision gap, and find the cheapest protocol patch that raises that ceiling.」

它有一个人称、一条时间线、一个被推翻的假设。我们的七步没有这些——它只有参数。

## 二、现在的条目页

顺序是：标题 → **这个想法是怎么形成的** → 它凭哪句话成立 → 支持它的引文 → 反例 → 语料边界 → （折叠）聚类审计。

形成过程的六段由 `scripts/research-form.mjs` 调用 CLI（cc，`auto/deepseek-v4.1-flash`，effort high）写成，
但**证据是脚本给的，不是模型找的**：

- 事实包按发表年份排序（年份取 work 记录的 `year`，没有就用 arXiv id 里的年月，再没有写「年份未知」并排在最后）；
- 「查过之后」每一行必须以 `[c-…]` 结尾，编号必须来自这条目自己的证据，否则这一批被拒绝并重写一次；
- 弱点必须是一个能被实验推翻的判断，蓝图 3–5 步，超过 5 步拒绝。

17 条全部通过检查，0 次重写。示例（`ins-4db8b038725d`，间接提示注入）：

> 起点：假定检索到的网页、邮件和工具返回都是可信上下文，直接拼进提示词交给模型执行。
> 查过之后：2023 年间接注入的演示表明检索把数据与指令的边界抹平 … [c-ecb9426def2d]；2024 年防御工作把场景钉死为受害者是无辜旁观者 … [c-29eb00813295]；……
> 因此改成：一旦模型把外部数据当上下文读入，数据本身就构成指令通道，风险来自数据与指令在模型侧无法区分。
> 它最可能错在：把「不可区分」当成模型的结构性限制 —— 若来源标记能把注入率压到与干净数据无差别，前提就不成立。

原来的七步没有删，收进 `<details>`，标题改成「这些数字是怎么算的（聚类审计，不是形成过程）」。

## 三、顺手修掉的三个洞

1. **句子被截断。** 账本里 claim 的 `sentence` 存到 300 字左右就停（「Prompt injection has been dub」）。快照还在
   （内容寻址的 blob，永不改写），于是新增 `src/research/excerpt.js`：用引文在快照里定位、取前后各一到两句、
   上限 420 字，找不到就保留原句。**引文与哈希一个字节没动**，页面上只是把读者能看到的窗口放宽了。
   实测那一页从「has been dub」变成完整三句，含 OWASP 那句。
2. **反例只在同一个方向里找。** 原来的对照池是本方向的 claim，于是「别的领域说了相反的话」永远找不到。
   改成在整个账本（1987 条）里找：用到这组至少一个主题词、且极性相反或带反驳语气。结果 17/17 条目都有反例，
   页面上写明「在 1987 条 claim 里，N 条谈同一主题，其中 M 条反向」。
3. **1072 条 claim 不属于任何方向这件事，之前只在一个计数里。** 现在语料边界那一段明写：**203 篇论文的 claim
   不在任何方向里**，它们是调查读过但没进候选集的论文，不进条目，只留在账本里——这是当前最大的一块空白。

## 四、仍然不能证明什么

1. 形成过程是**写出来的**，不是算出来的。它受证据约束（编号必须在证据里、年份来自账本），但「因此改成」这一步
   是模型的解释，读者可以不同意。
2. 反例是词面匹配：同一组词 + 相反语气。用完全不同的词说同一件相反的事，它找不到。
3. 203 篇不在方向里的论文没有被处理，它们可能正好包含反例。
4. 蓝图是「怎么验证」，不是「已经验证」；这一段没有跑过任何实验。
5. 句子补全依赖快照还能读到；快照损坏或缺失时，页面保留截断的原句，不编造。
