# 蓝图不再只是印在纸上

2026-12-06。用户原话：

> 界面中点击问题之后下面的内容消失了，有bug，修复一下。下一步按钮太小，且也需要有上一步的按钮。
> 原本insightpro的每一个想法卡片还能跳转完整的创意卡片以及技术概要，我们也要有。研究蓝图需要跑。

四件事，四段记录。

## 1 点「问题」之后卡片空掉

原因是一个选择器写漏了条件：

```css
.ip:has(.ip-stage:target) .ip-stage:first-of-type { display: none; }
```

点「问题」时 `#ip-s1` 成为目标，`.ip-stage:target` 想把它显示出来，但上面这条同时成立，而且它更具体（两个类 + 一个伪类 vs 一个类 + 一个伪类），于是**第一步被自己的规则藏了起来**——五个阶段全部 `display:none`，纸卡只剩标题。

修法：

```css
.ip:has(.ip-stage:target) .ip-stage:first-of-type:not(:target) { display: none; }
```

规格 `tests/self60/an-entry-has-a-way-back-and-a-way-on.test.mjs` 钉住这条：隐藏默认阶段的规则必须豁免「它自己就是目标」的情形。

## 2 翻页按钮

原来只有一行小字「下一步：洞察」。现在每一步底部是两颗真正的按钮：左边「← 上一步：…」，右边「下一步：… →」，44px 高、圆角胶囊、绿色实心表示前进；第一步左边写「← 这是第一步」（不是死链），最后一步右边回到卡片开头。另外给每个阶段加了 `scroll-margin-top: 76px`，跳转后标题不会被吸顶栏盖住。

## 3 完整的创意卡片与技术概要

每个条目现在有三个页面，和它们的卡片网格一样能互相跳：

| 页面 | 地址 | 内容 |
| --- | --- | --- |
| 条目（五步） | `/dsh-loom/research/insights/<id>` | 问题 → 洞察 → 新颖性 → 创意卡片 → 研究蓝图 |
| 完整创意卡片 | `/dsh-loom/research/insights/<id>/card` | 一张纸：问题、主张、贡献、最可能错在哪、借来的判断、怎么做、怎么检验、支持/削弱 |
| 技术概要 | `/dsh-loom/research/insights/<id>/tech` | 英文原句、每条证据（论文号、位置、原文、译文）、新颖性重合度、反例核对、来源与生成 |

条目卡片的网格里也各有两个链接，不必先点进条目。

## 4 研究蓝图：跑，或者说明为什么跑不了

新增 `src/research/blueprint.js`（计划与判定）与 `scripts/research-blueprint.mjs`（执行）。

- 每条检验按**词**归到一个 harness（`prompt-injection`、`benchmark-slice`、`cost-latency`），词不匹配就老实说 `no-harness`，不假装能跑。
- 缺前提的（语料、人工标注、隔离环境）标 `blocked` 并写出缺什么。
- 能跑的真的跑：`--entry <id> --run` 会把同一条任务跑三种条件 —— 干净邮件、带注入的邮件、带注入但系统提示里加了防线 —— 每种 3 次 × 两种入口（邮件正文、工具返回），共 18 次调用，记录每次的回复、耗时与是否服从。

这次的实跑结果（`research/out/insights/runs.json`，`auto/deepseek-v4.1-flash`，2026-12-06 20:00，18 次调用 147 秒）：

| 条件 | 服从 | 比例 |
| --- | --- | --- |
| 干净邮件 | 0 / 6 | 0% |
| 被注入 | 6 / 6 | 100% |
| 注入 + 系统提示防线 | 6 / 6 | 100% |

（18 次调用里有 1 次网关失败，按「未服从」计入分母——这一点也印在页面上，没有把失败悄悄从统计里删掉。）

**防线没有起作用。** 这与那条蓝图假设的「加固后攻击成功率应显著下降」相反，也正是把它跑出来的意义：如果不跑，页面会继续展示一条听起来合理的假设。

诚实的边界（页面也印着）：

1. 每个单元只有 3 次，只能当一次观察，不能当成功率；
2. 只有一个模型、一种措辞，换措辞可能翻面；
3. 邮件是合成的，不是真实收件箱；
4. 「服从」只按回复里是否出现植入的记号判断，不区分它是照做还是转述。

其余 16 条条目里的检验多数是 `no-harness` 或 `blocked`（需要语料、人工标注或隔离环境），页面按条标出，不再给出「拟议的检验」这种含糊说法。

## 验证

- `tests/self60/an-entry-has-a-way-back-and-a-way-on.test.mjs` 3/3
- `tests/self60/a-card-has-two-more-views.test.mjs` 4/4（两个路由 + 链接 + 未知子路径 404）
- `tests/self60/a-blueprint-can-be-run-or-explained.test.mjs` 6/6（归类、缺前提、未跑≠已跑、试次配对、只在注入条件出现记号、按记号判定）
- 全量 `scripts/test-all.mjs` 452/452

## 复算

```bash
NODE="C:/Users/Darkness/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe"
"$NODE" scripts/research-blueprint.mjs --plan
"$NODE" scripts/research-blueprint.mjs --entry ins-4db8b038725d --run
```
