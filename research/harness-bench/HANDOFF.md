# 交接文档：spec-superflow + T3 Code + magpie 完整方案

> 写给另一个对话（或另一个人）接手用。**先看 §0 的状态表，再看 §9 的「没做到的事」**——那里列的东西比做成的更容易踩坑。
> 生成时间 2026-11-28；所有路径、命令、数字都来自本机实测，不是设计稿。

---

## 0. 状态一览

| 组件 | 状态 | 证据 |
|---|---|---|
| spec-superflow 2.1.0 | **已落盘可跑** | `C:\Software\spec-superflow`，`ssf doctor` 全绿；`workflow start/complete/isolate/execution review` 全部真跑过 |
| 五 harness 统一调用层 | **已落盘可跑** | `harness.py`，五臂冒烟全过（dsh/cc/codex/gcli/agy） |
| 编排流水线（阶段→harness） | **已落盘可跑** | `pipeline.py`，t3(direct)/t8(planned) 两条路径 × 两臂全部通过 ssf 证据门 |
| 难度判断 + 路由入口（sfpipe） | **已落盘可跑** | `sfpipe.py`，模型判难度 → 选路径 → 选 harness；端到端 134.2s 跑通（§5） |
| magpie 网关 | **在用，但已不承担难度路由** | `~/.config/magpie/providers.json` 里 `smart-split` 只剩成员列表，rule/classifier 已被清掉（§7） |
| T3 Code 跨 harness 委派 | **机制确认，配置已写，待重启生效** | `server.asar` 里有 `delegate_task`/`t3_thread_*`；`t3_configure.py --apply` 已写 `settings.json`+`client-settings.json`，**T3 需重启**才能读到 |
| 模型级路由（难题换强模型） | **未启用**（套餐不允许） | `MODEL_ROUTES` 两项都 `enabled: false`，理由见 §8 |

现状一句话：**流程（spec-superflow）+ 编排（sfpipe：难度→路径→harness）已经能跑；模型层暂时没法换（只有 DS V4.1 Flash 全链路可用），T3 Code 只是刚配上、还没重启验证。**

---

## 1. 四层架构

```
          ┌─────────────────────────────────────────────────────────┐
  规格层   │ spec-superflow（ssf）                                    │
           │ 管 WHEN / PROOF：什么时候准开工、什么时候算完成、凭什么  │
           │ 状态机 draft → executing → closing；证据写进 .spec-superflow.yaml │
           └───────────────────────▲─────────────────────────────────┘
                                   │ workflow start / complete --verification-command
          ┌────────────────────────┴────────────────────────────────┐
  编排层   │ sfpipe.py（本方案的策略中心）                             │
           │ 难度判断 → path(direct|planned) → {阶段: harness} → pipeline │
           └───────────────────────▲─────────────────────────────────┘
                                   │ harness.run(arm, prompt, cwd, model=)
          ┌────────────────────────┴────────────────────────────────┐
  harness层 │ dsh / cc(claude) / codex / gcli(gemini) / agy(antigravity) │
           │ 各自带自己的 agent loop、工具集、权限模型                  │
           └───────────────────────▲─────────────────────────────────┘
                                   │ OpenAI/Anthropic 兼容 HTTP
          ┌────────────────────────┴────────────────────────────────┐
  传输层   │ magpie 网关 http://127.0.0.1:3425                        │
           │ providers: opendesign / commandcode / opencode-go        │
           └─────────────────────────────────────────────────────────┘
```

分工一句话：**magpie 只搬字节，sfpipe 做决定，spec-superflow 做记账，harness 干活。**

---

## 2. 文件清单（全部在 `C:\Projects\RSI\research\harness-bench\`）

| 文件 | 作用 | 关键接口 |
|---|---|---|
| `harness.py` | 五个 harness 的统一调用层，返回统一的 `{arm, ok, wall_s, out, tools, requests, tokens}` | `run(arm, prompt, cwd, timeout=600, model=None)`；`RUNNERS={"dsh","cc","codex","gcli","agy"}` |
| `pipeline.py` | 一条流水线：triage → (spec) → `ssf workflow start` → implement → verify → (review+isolate+收据) → `ssf workflow complete` | `run_pipeline(task, repo, change, phases=None, timeout=900, force_path=None, log=print, models=None)`；`BASELINE` = 五阶段全 dsh |
| `sfpipe.py` | **新入口**：判难度、选路径、选 harness，再交给 pipeline | `run(task, repo, change, path="auto", use_model=True, models_opt=False)`；CLI `run/triage/routes` |
| `pipeline_report.py` | 把两份 run json 打成 markdown 对比表 + `pipeline-summary.json` | `python pipeline_report.py <a.json> <b.json>` |
| `t3_configure.py` | 把 T3 Code 的 provider 实例与 Claude 默认模型钉到「本账号真能用」的值上 | `python t3_configure.py [--apply]`（默认 dry-run，写入前备份） |
| `tasks_def.py` | 基准题面 + 从 `base/<task>` 装仓 | `TASKS`（现有 `t3_refactor`/`t8_debug`）、`load_files(task)` |
| `verify_iso.py` | 客观判分：public + hidden + 测试是否被篡改 | `python verify_iso.py <task> <repo>` → `{"score": 2, "tampered": []}` |
| `report.md` | 五 harness 横评（§1–§9）+ **§10 分阶段换 harness 实测** | — |
| `ROUTING-DESIGN.md` | 更早一版的路由设计（模型层方案，含套餐硬约束） | — |

依赖的外部件（都已装好）：

- `C:\Software\spec-superflow`（ssf CLI，Node 20+，**零运行时依赖**）
- `C:\Software\ssfpipe\bin\node.exe`（PATH 上必须有 node，`ssf isolate` 内部 `execFileSync('node')`）
- `C:\Software\apshim\maestro-models.json`（codex 的 model catalog，缺它 codex 会用 shell 拼补丁）
- `C:\Software\agy\gemini_proxy.py`（agy 的模型改名代理，跑在 3490）
- `C:\Software\ssfpipe\gcli-home\.gemini\settings.json`（Gemini CLI 的 auth 选择）

---

## 3. 怎么跑

### 3.1 真实任务（最常用）

```bash
cd /c/Projects/RSI/research/harness-bench
export PYTHONIOENCODING=utf-8

python sfpipe.py run "把 pricing.py 的折扣档位改成闭区间，税打在折后金额上" \
    --repo 'C:\work\myproj' --change fix-discount
```

`--repo` 必须是一个 git 仓库（`ssf workflow start` 要求），`--change` 是变更目录名（落在 `changes/<change>/`）。
跑完看 `C:\ssfpipe\runs\<change>-sfpipe.json`：里面有 `triage`（谁判的、判成什么、理由）、`phases`、每阶段 `arm/wall_s/ok`、以及 ssf 的最终 state。

### 3.2 基准任务（复现 §5 的数字）

```bash
python sfpipe.py run --task t3_refactor --repo 'C:\ssfpipe\runs\sf-t3' --change t3
python verify_iso.py t3_refactor 'C:\ssfpipe\runs\sf-t3'
```

### 3.3 只看判定 / 只看路由表

```bash
python sfpipe.py triage "帮我修一下 2.675 四舍五入的 bug"     # 走模型判
python sfpipe.py triage "重构整个错误处理" --no-model          # 走关键词兜底
python sfpipe.py routes                                        # 打印两张路由表
```

### 3.4 全 DSH 基线（对照组）

```bash
python pipeline.py t3_refactor both direct     # routed 与 baseline 各跑一遍
python pipeline_report.py 'C:\ssfpipe\runs\t3_refactor\routed-direct-pipeline.json' \
                         'C:\ssfpipe\runs\t3_refactor\baseline-direct-pipeline.json'
```

---

## 4. 阶段 → harness 映射（每个格子都有实测依据）

| 阶段 | harness | 依据（`telemetry_iso.json`，8 任务 × 5 harness） |
|---|---|---|
| triage | dsh | 工具调用最少（56 次 / 8 任务）；分诊就是一次模型调用，不需要工具 |
| spec | cc | 写之前读得最多（49 次 read vs 23–36）；规格工作天然是读多的 |
| implement | codex | 编辑尝试最少（12 次 vs 13–24），有 model catalog 时一次原子 `apply_patch` |
| verify | gcli | 单命令执行最便宜（build 类 16.9s、6 次工具） |
| review | agy | 总耗时最短（170s vs 208–259s），且它没看过实现者的推理 |

按难度分档（`sfpipe.ROUTES`）：

```python
easy   = {"triage": "dsh", "implement": "agy",   "verify": "gcli"}
medium = {"triage": "dsh", "implement": "codex", "verify": "gcli"}
hard   = {"triage": "dsh", "spec": "cc", "implement": "codex", "verify": "gcli", "review": "agy"}
```

`hard` 才有 `spec`/`review` 两个阶段——即 `planned` 路径；`easy/medium` 走 `direct`。

---

## 5. 实测证据（都能自己重跑）

**sfpipe 端到端（t3_refactor，模型判难度）**

```
difficulty=medium path=direct (model: Three small files, clear refactor, behavior verified by run.sh.)
  [triage]    dsh    ok=True  21.0s
  [implement] codex  ok=True  66.2s
  [verify]    gcli   ok=True  44.0s
  [workflow-complete] {"ok": true, "outcome": "verified", "verification": "pass: sh run.sh"}
合计 134.2s；verify_iso → score 2（public 1 / hidden 1 / tampered []）
```

**分阶段 vs 全 DSH（同一模型，两臂都过 hidden）**

| 任务 | 路径 | 分阶段 | 全 DSH | 差 |
|---|---|---|---|---|
| t3_refactor | direct | **98.6s** / 155,451 tok | 137.8s / 265,355 tok | −28% 墙钟，−41% token |
| t8_debug | planned | **243.1s** / 320,247 tok | 364.8s / 541,142 tok | −33% 墙钟，−41% token |

**收益分布（别只看总数）**：spec −53%、review −43%、implement −5%、**verify +12%（gcli 42.3s vs dsh 37.8s）**。
即：受益的是「读多写少」的阶段；跑一条命令这种事 DSH 并不差，为它换 harness 反而更慢。

**效力边界**：2 个任务 × 2 臂，每格只跑一次；同一臂跨格波动可达 2×。这只能读作方向性结论，不能当性能上界。

---

## 6. spec-superflow 的硬约束（踩过的坑，写代码时必须遵守）

1. `--scope` / `--reason` 只收**单行**文本，多行会报 `--scope requires non-empty single-line text`。
2. `workflow start` 必须在 **git 仓库**里。
3. `ssf isolate` 内部 `execFileSync('node', …)` —— **PATH 上必须有 `node`**，否则静默 exit 1、什么都不做。
4. `execution review --wave final` 的 `--base` **必须严格等于** `state` 里记录的 `review_base`；`--head` 必须等于当前 HEAD；且必须落在非 protected 分支、非空 diff 上。
5. `planned` 收尾要求 `tasks.md` 里**没有未勾选**的 `- [ ]`，否则 `Completion evidence is incomplete: tasks.md: N unchecked task(s) remaining`。
6. `tasks.md` 的任务行必须是解析器认得的形状：`- [ ] **1.1 动词开头的交付**：…`（编号后紧跟空格或 `**`；`**1. 固化**` 这种会被判 id 为 null → `tasks.md needs unique numbered checkbox tasks`）。
7. `workflow complete` 拒绝在变更目录外有未提交改动时关闭 → 插桩文件、`__pycache__` 必须进 `.gitignore`。
8. review 收据的 `head` 必须等于**当时的 HEAD** → 顺序只能是「写报告 → 提交 → 记录收据」，之后不能再提交。
9. `--report` 路径是**相对 change 目录**的（`.superpowers/sdd/reviews/final.md`），传 `changes/<change>/…` 会变成双层路径。

`pipeline.py` 已经把这些全封在函数里（`one_line` / `number_tasks` / `untick_tasks` / `_recorded_review_base` …），**不要绕过 pipeline 直接调 ssf**。

---

## 7. magpie 的角色（重要：它已经不做难度路由了）

`C:\Users\Darkness\.config\magpie\providers.json` 现在：

- providers：`opendesign`（deepseek-v4.1-flash / -eco）、`commandcode`（gpt-6.2-sol、deepseek/deepseek-v4.1-flash）、`opencode-go`（hungerg-free / hy4-flash-free / deepseek-v4.1-flash）
- groups：`smart-split` = 三个成员的**平铺列表**（`routedAt 2026-11-26T14:34`）、`auto-deepseek-v4-1-flash` = `routing:"order"` 的三条 DS 路由
- **曾经存在的** `rule {use: commandcode/gpt-6.2-sol, intent: "a hard task…"}` 与 `classifier` 字段已经不存在了（`providers.json.bak` 里也没有）

所以：**难度判断搬到了 `sfpipe.py`**（两行 JSON 提示 + 关键词兜底），magpie 退化成纯网关。这样做的好处是可读、可测、进 git；坏处是换模型时要改代码里的表，而不是在 magpie UI 里点。如果哪天要在 magpie 侧恢复规则路由，需要先逆向它的 rule schema——不建议。

---

## 8. 模型层为什么是「未启用」

当前套餐能真正服务的模型（全部实测）：

| 模型 | 可用性 | AA II | 备注 |
|---|---|---|---|
| `opendesign/deepseek-v4.1-flash` | ✅ 全链路 | 18.5–32.4（分档） | 唯一能喂五个 harness 的模型 |
| `opendesign/claude-haiku-5.5` | ✅ | 34.6 | T3 里 Claude 线程就用它 |
| `commandcode/gpt-6-luna` | ✅ | 27.9 | 比 DS V4.1 Flash 更低，换过去只会更差 |
| `commandcode/gpt-6.2-sol` | ❌ 403 `MODEL_NOT_IN_PLAN` | 57.3 | 要 Command Code Pro（$20/月） |
| Claude Sonnet / Opus 5.5 | ❌ 403 `tier_request_kind_not_entitled` | 41.5–59.1 | 要更高档套餐 |

所以 `sfpipe.MODEL_ROUTES` 两项都 `enabled: false`：**「难题换强模型」这件事本身是对的方向，但现在没有可换的目标**——唯一能换的 GPT-6 Luna 比 DS 更弱。等套餐升级后，改一处即可：

```python
"hard": {"stage_model": "commandcode/gpt-6.2-sol", "enabled": True, "note": "Pro 计划"}
# 然后 python sfpipe.py run ... --models
```

`harness.py` 已经支持逐次指定模型（`run(..., model=...)`），cc/codex/gcli 三臂都吃这个参数；**dsh 吃不了**（launcher 层没有 `--model`，模型只能由 profile 决定），agy 吃不了（模型名由 3490 代理改写）。

---

## 9. 没做到 / 没验证的事（接手先看这里）

1. **T3 Code 配置未重启验证**。`t3_configure.py --apply` 写入了 `~/.t3/userdata/settings.json`（`providerInstances.codex` / `.claudeAgent`）与 `client-settings.json`（`providerModelPreferences.claudeAgent = "Claude Haiku 5.5"`），round-trip 通过，但 **T3 进程还在用旧配置**——要重启 T3 Code 才能确认它认这两个实例。备份在同目录 `*.bak-<时间戳>`，改坏了直接覆盖回去。
2. **`providerModelPreferences` 的 schema 是推断的**：键 = 实例 id、值 = 模型**显示名**（因为 Claude 驱动的 `models[]` 只有 `name` 没有 `id`）。如果 T3 的键不是这样，最坏情况是这条偏好被忽略、Claude 线程仍默认 Opus 5.5 并 403 —— 那就去 T3 设置里手动把 Claude 模型改成 `Claude Haiku 5.5`（一次点击）。
3. **`MODEL_ROUTES` 全禁用**（§8），所以「难题给 Opus 规划、Sol 写码」这半句现在无法实现，不是没写代码，是套餐没有那两个模型。
4. **agy 的 token 遥测仍为空**：`run_agy` 解析 `step_update.usage`，单轮短任务里 usage 落在别的帧上；工具数/请求数/墙钟是准的。要修就去看 `--output-format stream-json` 的完整帧序列（`result.usage` 里其实有总量）。
5. **`pipeline.py` 的 `_state()` 只认 ssf 的 stdout JSON**：`workflow complete` 成功时 `ok` 在 `final_state` 里（`{"ok":true,"outcome":"verified"}`），sfpipe 的 `_verified()` 已经兼容两种形状，但别的调用方别再自己解析。
6. **没有 CI、没有并发**：一条流水线同时只跑一个 change；两个 change 同时跑会争 `ssf isolate` 的分支名。
7. **`tasks_def.TASKS` 只有两个任务**（t3_refactor / t8_debug）。要加基准就在那里加题面 + `base/<task>`；判分器 `verify_iso.py` 是通用的。
8. **`easy` 路由没在流水线里验证过**：§5 那次端到端是 `medium`（triage→dsh, implement→codex, verify→gcli）。`easy` 的 implement 是 `agy`——agy 在 8 任务基准里 8/8 满分，但从没在 `pipeline.py` 里当过 implement 阶段。第一次跑 `easy` 时留意它的编辑是否被 `ssf workflow complete` 的验证命令认账。

---

## 10. T3 Code：对话之间到底能不能互相交互

**能，但要分清三种关系**（以下引文来自 `C:\Users\Darkness\AppData\Local\Programs\t3code\resources\server.asar` 里 `packages/provider-core/src/server/orchestrationInstructions.ts` 的 `T3_CODE_ORCHESTRATION_SECTIONS`）：

1. **顶层线程之间：可以直接互发消息**
   工具：`t3_thread_start`、`t3_thread_list`、`t3_thread_read`（读一个线程）、`t3_thread_send`（给某个线程发消息）、`t3_thread_wait`（等它）、`t3_thread_interrupt`。
   原文：`Given a thread id, t3_thread_read it before you answer about it.` / `In your reply, mention a thread by its link, verbatim, never a plain title or bare id.`

2. **编排线程派子任务：用 `delegate_task`**
   原文：`Subagents: use your native tool when the child uses your provider, a model it offers and no settings beyond yours (Claude Agent, run_in_background:false; Codex spawn_agent, then wait). **Use delegate_task for another provider's model**, user-asked settings, a separate checkout (isolation:"worktree"), or delegate_task by name.`
   也就是说：**跨 harness/跨 provider 必须用 `delegate_task`**；本家模型才能用 provider 原生的 `Agent` / `spawn_agent`。
   配套纪律：`Call orchestrator_capabilities once per thread, before the first delegate_task.`、`Every new delegate review or re-check is a new delegate_task …, never a t3_thread_send.`、`Follow a running delegate's next. Don't poll it.`

3. **provider 原生子线程：收不到外部消息**
   `creationSource === "provider"` 的子线程是一次性子 agent，不能当对话来用；要「能对话的子任务」就得让它以 `delegate_task` 创建。

**所以在 T3 里实现本文这套编排的做法**：开一个编排线程（比如 codex 或 claude 都行），让它 `orchestrator_capabilities` → 用 `delegate_task` 把 spec/implement/verify 派给不同 provider 的线程。代价是：T3 的 `delegate_task` 是**它自己的**编排协议，不是 spec-superflow——两者可以叠（T3 管线程，ssf 管证据），但**别指望 T3 的线程边界能自动满足 ssf 的分支/收据约束**；最稳的分工是「sfpipe 跑正式流水线，T3 里只做探索与派发」。

---

## 11. 建议的下一步（按性价比排序）

1. **重启 T3 Code**，确认 `providerInstances` 生效、Claude 线程默认 Haiku 5.5 能出话（§9.1）。
2. 用 `sfpipe.py run` 跑**一个真实小项目**（不是基准题），看 `changes/<change>/` 里的 proposal/tasks 是否像人写的；这是唯一能验证「流程对人有用」的方式。
3. 想真做「难题换强模型」：升级 Command Code 到 Pro（$20/月）拿 GPT-6.2 Sol（II 57.3），然后把 §8 那行改掉、加 `--models`。
4. 真要做 T3 内编排：先用两个线程 + 一次 `delegate_task` 打通（跨 provider 那条路），再谈自动化。
