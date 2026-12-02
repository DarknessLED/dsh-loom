# 跨 harness 编排：现状、硬约束与可落地的配置

> 目标（用户原话）：「spec-superflow + T3 Code + magpie 架构，自动判断问题难度，可以使用 ds 判断难度，难题交给 claude 模型如 opus5.5 来规划，使用 gpt 6.2 sol 写代码，ds 完成简单任务。并且使用对应的 harness 来做，调用 gpt 模型时使用 codex 作为 harness，claude 模型使用 cc，或者不使用对应家的 harness 而是使用对应适合任务的 harness。ds 模型使用最适合的。」

这份文档只回答一件事：**这个架构里哪些现在就能搭、哪些被套餐卡住**。
每条约束都标了实测证据，不写「应该可以」。

---

## 1. 先把四层拆开，它们是正交的

| 层 | 干什么 | 现在用什么 | 关键事实 |
|---|---|---|---|
| **网关层** | 把 `provider/model` 映射到真实 API、记账、按难度路由 | magpie（`127.0.0.1:3425`） | 3 个 provider、2 个 group；`smart-split` 的 classifier 是 `opendesign/deepseek-v4.1-flash`，hard-task 规则指向 `commandcode/gpt-6.2-sol` |
| **harness 层** | agent loop：提示词、工具集、循环、验证策略 | DSH / Claude Code / Codex / Gemini CLI / Antigravity CLI | 同一模型下正确率 5 家打平（16/16×4、15/16），差异全在成本 —— 见 `report.md` |
| **编排层** | 谁决定派给谁、子任务怎么合并 | `dsh-maestro-codex`（DSH 内）+ T3 Code（桌面） | maestro 按 `task_difficulty` 路由；T3 Code 有 `delegate_task`（跨 provider）+ `orchestrator_capabilities` |
| **规格层** | 把「要做什么」变成可验收的契约 | spec-superflow（OpenSpec 的 proposal/tasks + Superpowers 的验证纪律） | 本机**尚未安装**；`~/.claude/plugins/store` 只有 `cc-plugin-agents-md` |

四层可以自由组合。用户真正要的是「**难度→模型→harness** 这条映射」，它横跨网关层和编排层，
而**模型能不能用是套餐问题，跟 harness 无关**——这是下面第二节的核心。

---

## 2. 硬约束：想要的模型，现在一个都不在套餐里

实测（2026-11-28，直连各 provider，不是读文档）：

| 想要的 | 实际状态 | 证据 |
|---|---|---|
| **Claude Opus 5.5** 规划 | ❌ 不可用 | `POST /v1/messages` → `MODEL_NOT_IN_PLAN: Claude Opus 5.5 available in Provider and above plans` |
| **Claude Sonnet 5.5** | ❌ 不可用 | opendesign → `403 permission_error: Your current plan is not entitled to use this model. (tier_request_kind_not_entitled)` |
| **Claude Haiku 5.5** | ✅ 可用 | opendesign `/v1/messages` → 200 |
| **GPT-6.2 Sol** 写码 | ❌ 不可用 | commandcode → `MODEL_NOT_IN_PLAN: GPT-6.2 Sol available in Pro and above plans` |
| **GPT-6 Luna** | ✅ 可用 | commandcode `/chat/completions` → 200；已加进 provider models 表 |
| **DeepSeek V4.1 Flash** | ✅ 可用 | 三个 provider 都有，正是本基准用的模型 |

套餐现状（magpie `quotas.json`）：Command Code = **GOAT $10**；OpenDesign = **Design Plan Go $10**；
OpenCode Go 有 plan 记录但窗口全零。

→ **所以「Opus 5.5 规划 + GPT-6.2 Sol 写码」这条主干现在跑不起来，不是配置问题，是没买。**
两条路：升 Command Code 到 **Pro $20/月**（同时解锁 GPT-6.2 Sol 规划 和 Sonnet/Opus 写码），
或按下面的「当前可跑版」降级。

### 当前可跑版（不花钱）

| 角色 | 模型 | harness | 依据 |
|---|---|---|---|
| 判难度 | `opendesign/deepseek-v4.1-flash` | **DSH** 本体（或 magpie `smart-split` 的 classifier） | 分类任务是短输入短输出，DSH 每步 5.3 万 token 的门票在这里不划算，用 group 的 classifier 更省 |
| 难题规划 | `opendesign/claude-haiku-5.5` | **Claude Code**（`claude -p`） | 唯一在套餐内的 Claude；CC 的规划/拆解在基准里表现最稳（步数最碎、验证不留空） |
| 写码 | `command-code/gpt-6-luna` | **Codex**（`codex exec`） | 唯一在套餐内的 GPT；Codex 修好编辑通道后输出最省（8,950 token / 12 次改文件） |
| 简单任务 | `opendesign/deepseek-v4.1-flash` | **DSH** 子代理 | 动作最少（56 次工具调用） |
| 赶时间的短任务 | `auto/deepseek-v4.1-flash` | **Antigravity CLI** | 8 任务 170s，比 Codex 快 22% |

注意 Haiku 当规划者的实际风险：II 36.5，比 DS V4.1 Flash 的 32.4 只高 4 点。
**用它做「难题规划」的收益很薄**——这也是为什么升 Pro 是这条架构真正的开关。

---

## 3. 三个能落地的接线口

### 3.1 DSH 内：maestro（已配好，实测可用）

`~/.dsh/profiles/desktop/cordis.patch.yml` 末尾：

```yaml
- id: dsh-maestro-codex
  name: dsh-maestro-codex
  config:
    claudeEnabled: true
    claudeCliPath: "C:\\Users\\Darkness\\.local\\bin\\claude.exe"
    claudeDshModel: "open-design::claude-haiku-5.5"
    codexSandbox: "danger-full-access"
    codexConfigOverrides:
      - 'model_catalog_json="C:/Software/apshim/maestro-models.json"'
```

派发矩阵（全部是真实调用，返回原文）：

| 调用 | 结果 |
|---|---|
| `cli=claude`（默认） | `CC-HARNESS-OK`，7s |
| `cli=claude, model="open-design::claude-haiku-5.5"` | `CC-MODEL-PARAM-OK`，7s → **逐次指定模型有效** |
| `cli=codex, model="command-code::gpt-6-luna"` | `CODEX-GPT-OK`，10s |
| `cli=codex, model="open-design::deepseek-v4.1-flash"` | `CODEX-HARNESS-OK`，7s |

两个坑：
- **`claudeCliPath` 必须显式给**。`claude.exe` 在 `C:\Users\Darkness\.local\bin`，该目录不在 PATH，
  不配就报 `claude cli 未安装或不可用（未在 PATH 中找到 claude）`。
- **claude 必须映射到 `anthropic-messages` 端点**。profile 里 `magpie` 只声明 `openai-completions`，
  要在 `~/.dsh/dsh-model-think-level/key-index.json` 补 anthropic 端点（direct provider 表会被宿主规范化重写）。

### 3.2 T3 Code：内建跨 harness 调度

T3 Code 0.1.13（`C:\Users\Darkness\AppData\Local\Programs\t3code`）本身就是 ACP 客户端 + 调度器，
`packages/provider-core/src/server/orchestrationInstructions.ts` 原文：

> Subagents: use your native tool when the child uses your provider… **Use `delegate_task` for another provider's model**,
> user-asked settings, a separate checkout (`isolation:"worktree"`), or `delegate_task` by name.
> Call `orchestrator_capabilities` once per thread, before the first `delegate_task`.

`PROVIDER_GROUPS = [[/codex/,"codex"],[/claude/,"claude"],[/cursor/,"cursor"],[/opencode/,"opencode"],[/grok/,"grok"],[/antigravity|gemini/,"antigravity"]]`
—— 原生识别 codex / claude / cursor / opencode / grok / **antigravity**。

所以「不同 harness 之间调度」这件事 T3 Code 已经做完了，不需要自己写：
antigravity 与 gemini 两家都能直接挂（`agy acp` 就是 ACP server），codex 和 claude 走原生 ACP。
**magpie 与 T3 Code 正交**：magpie 管模型和额度，T3 管会话和委派；把 magpie 当某个 provider 的 baseURL 即可。

### 3.3 spec-superflow：装在哪一层

它是**规格纪律**，不是 harness：v2 只有 direct / planned 两个入口，
`proposal.md + tasks.md` 是唯一执行依据，默认当前会话执行 + 最终审查一次。
适合接在「规划」和「写码」之间：规划产物落成 tasks.md，再按 task 逐个派给 Codex/CC。

本机未安装（`~/.claude/plugins/store` 里只有 `cc-plugin-agents-md`）。要装的话走 CC 的插件市场，
或从 npm 拉 `spec-superflow@2.1.0`（具体安装子命令我没在本机实测过，装之前先 `claude plugin --help` 确认）。
**它不是必须先装的**——现在用 `iso_prompts/<task>.md` 这种「规格写进 docstring、测试只覆盖子集」的做法，
已经能拿到同样的验收效果（见 `report.md` 第 1 节）。

---

## 4. 推荐的落地顺序

1. **先不动架构，把 Codex 的编辑通道保持住**（`maestro-models.json` + `unified_exec`）。
   没有这一步，Codex 比 CC 慢 2 倍、话多 4 倍，「用 Codex 写码」这一环是负收益。
2. **难度路由交给 magpie 的 group，而不是 DSH**。`smart-split` 的 classifier 是 DS，
   hard 规则指向哪个模型改 `providers.json` 一行即可；比在 DSH 里每轮喂 5.3 万 token 的 schema 便宜得多。
3. **要 Opus 5.5 / GPT-6.2 Sol，只能升 Command Code Pro（$20/月）**。升完把
   `smart-split` 的 hard 规则改成 `commandcode/gpt-6.2-sol`，`delegate_task` 里规划那一路改
   `claude-code` + `claude-opus-5-5`，整条链路才成立。
4. **spec-superflow 最后装**。它是流程约束，装早了只会挡住还在调通的路由。

---

## 5. 一句话结论

架构本身没有技术障碍——**DSH（maestro）+ T3 Code + magpie 三层已经能跑通跨 harness 派发**，
Antigravity CLI 也能作为第六个 harness 接进来。
唯一卡住的是**套餐**：Opus 5.5 和 GPT-6.2 Sol 都不在你现在的 GOAT / Design Plan Go 里，
所以原方案的主干模型得换成 Haiku 5.5 + GPT-6 Luna，或者花 $20/月 升 Pro。
