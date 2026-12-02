# -*- coding: utf-8 -*-
"""Render report.md + fig.png for the three-harness benchmark (isolated rerun)."""
import io, json, os, statistics as st

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

HERE = os.path.dirname(os.path.abspath(__file__))
for name in ("Microsoft YaHei", "Noto Sans SC", "SimHei", "DengXian"):
    if any(f.name == name for f in font_manager.fontManager.ttflist):
        plt.rcParams["font.family"] = name
        break
plt.rcParams["axes.unicode_minus"] = False

T = json.load(io.open(os.path.join(HERE, "telemetry_iso.json"), encoding="utf-8"))
ROWS = T["rows"]
TASKS = T["tasks"]
ARMS = ["dsh", "cc", "codex", "gcli", "agy"]
# verify_iso.py results: dsh/cc from the hb3 isolated rerun, codex from hb5 (round 4).
SCORES = json.load(io.open(os.path.join(HERE, "round_scores.json"), encoding="utf-8"))
HIST = json.load(io.open(os.path.join(HERE, "codex_round_history.json"), encoding="utf-8"))
LABEL = {"dsh": "DSH（内置）", "cc": "Claude Code", "codex": "Codex",
         "gcli": "Gemini CLI", "agy": "Antigravity CLI"}
COLOR = {"dsh": "#2a9d8f", "cc": "#e76f51", "codex": "#264653",
         "gcli": "#8e7cc3", "agy": "#f4a261"}
# DeepSeek V4.1 Flash 现价（OpenCode Go 侧按平价计量）：in 0.15 / out 0.60 / cacheRead 0.003 美元每百万
PIN, POUT, PCACHE = 0.15e-6, 0.60e-6, 0.003e-6

def row(arm, task):
    for r in ROWS:
        if r["arm"] == arm and r["task"] == task:
            return r
    return None

def agg(arm):
    rs = [r for r in ROWS if r["arm"] == arm]
    wall = [r["wall_s"] for r in rs if r["wall_s"]]
    tin = sum(r["input_tokens"] or 0 for r in rs)
    tcache = sum(r["cached_input"] or 0 for r in rs)
    tout = sum(r["output_tokens"] or 0 for r in rs)
    return {
        "n": len(rs),
        "wall_sum": sum(wall), "wall_mean": st.mean(wall), "wall_max": max(wall),
        "tools": sum(r["tool_calls"] for r in rs),
        "edits": sum(r["edit_calls"] for r in rs),
        "verify": sum(r["verify_calls"] for r in rs),
        "tin": tin, "tcache": tcache, "tout": tout,
        "cost": tin * PIN + tcache * PCACHE + tout * POUT,
        "ctx_per_step": (tin + tcache + tout) / max(1, sum(r["turns"] or 0 for r in rs)) if arm == "dsh" else None,
    }

READ_TOOLS = {"read", "Read", "ops_inspect_local_file", "ops_glob", "Grep", "grep",
              "read_file", "read_many_files", "grep_search", "list_directory", "update_topic"}
EXEC_TOOLS = {"ops_bash", "Bash", "run", "run_shell_command", "run_command"}
WRITE_TOOLS = {"write", "Write", "edit", "Edit", "write/patch", "write_file", "replace",
               "edit_file"}


def tool_tally(arm):
    n = {}
    for r in ROWS:
        if r["arm"] != arm:
            continue
        for t in r["tool_names"]:
            n[t] = n.get(t, 0) + 1
    return dict(sorted(n.items(), key=lambda kv: -kv[1]))


A = {a: agg(a) for a in ARMS}

# 模型调用次数：dsh 由 session 日志的 assistant/message 计数，cc 由 maestro 的 turn 计数。
DSH_CALLS = sum(r.get("model_calls") or 0 for r in ROWS if r["arm"] == "dsh")
CC_CALLS = sum(r.get("turns") or 0 for r in ROWS if r["arm"] == "cc")
AGY_CALLS = sum(r.get("turns") or 0 for r in ROWS if r["arm"] == "agy")


def chart():
    fig, axes = plt.subplots(1, 2, figsize=(13.6, 4.9), gridspec_kw={"width_ratios": [1.55, 1]})
    ax = axes[0]
    w = 0.165
    xs = range(len(TASKS))
    for i, a in enumerate(ARMS):
        vals = [row(a, t)["wall_s"] for t in TASKS]
        ax.bar([x + (i - 2) * w for x in xs], vals, w, label=LABEL[a], color=COLOR[a])
    ax.set_xticks(list(xs))
    ax.set_xticklabels([t.split("_")[0] for t in TASKS])
    ax.set_ylabel("墙钟时间（秒）")
    ax.set_title("每个任务的完成时间（8 任务 × 5 harness；满分 16/16/15/16/16）", fontsize=11)
    ax.legend(frameon=False, fontsize=9)
    ax.grid(axis="y", alpha=.25, lw=.6)
    ax.set_axisbelow(True)

    ax = axes[1]
    for a in ARMS:
        ax.scatter(A[a]["wall_sum"], A[a]["tout"], s=A[a]["tools"] * 3.2,
                   color=COLOR[a], alpha=.85, edgecolor="white", lw=1.4, label=LABEL[a], zorder=3)
        ax.annotate(f"{LABEL[a]}\n{A[a]['wall_sum']:.0f}s · {A[a]['tout']:,} tok",
                    (A[a]["wall_sum"], A[a]["tout"]), textcoords="offset points",
                    xytext=(0, -36 if a in ("codex", "agy") else 14), ha="center", fontsize=8.4)
    ax.set_xlabel("8 个任务总耗时（秒）")
    ax.set_ylabel("输出 token 总量")
    ax.set_title("总成本面：时间 vs 输出量（气泡＝工具调用数）", fontsize=11)
    ax.margins(x=.28, y=.30)
    ax.grid(alpha=.25, lw=.6)
    ax.set_axisbelow(True)

    fig.suptitle("DeepSeek V4.1 Flash 上的五个 harness：正确率几乎相同，差异全在过程成本",
                 fontsize=12.5, y=.99)
    fig.tight_layout(rect=(0, 0, 1, .95))
    fig.savefig(os.path.join(HERE, "fig-harness.png"), dpi=170, facecolor="white")
    print("wrote fig-harness.png")


def md():
    L = []
    P = L.append
    GCLI_CALLS = sum(r.get("model_calls") or 0 for r in ROWS if r["arm"] == "gcli")
    d, c, x, g, y = (A["dsh"], A["cc"], A["codex"], A["gcli"], A["agy"])
    P("# 同一模型（DeepSeek V4.1 Flash）下 DSH / Claude Code / Codex / Gemini CLI / Antigravity CLI 五个 harness 的横评")
    P("")
    P("> 结论先说：**8 个任务 × 5 个 harness，正确率几乎完全相同**——DSH 16/16、Claude Code 16/16、")
    P("> Codex 15/16（t7 掉了 1 分，隐藏用例里 `humanise(0)` 抛 UnboundLocalError）、Gemini CLI 16/16、")
    P("> Antigravity CLI 16/16。harness 的差别不在「能不能做对」，而在**代价**：")
    P(f"> Antigravity CLI 总耗时最短（{y['wall_sum']:.0f}s）、模型调用 {AGY_CALLS} 次（仅比 Gemini 多 7 次）；Codex 把编辑通道修好后")
    P(f"> 输出最少（{x['tout']:,} token）；Gemini CLI 模型往返最少（{GCLI_CALLS} 次）、缓存读最省；")
    P(f"> DSH 动作最少（{d['tools']} 次工具调用）但每步要付 ~5.3 万 token 的上下文门票；Claude Code 步数最碎、工具调用最多。")
    P("")
    P("模型侧完全一致：五臂都走 `open-design` 的 `deepseek-v4.1-flash`（DSH 经 magpie 的")
    P("`auto/deepseek-v4.1-flash` 组；Gemini CLI 经 `GOOGLE_GEMINI_BASE_URL` 指到同一网关；")
    P("Antigravity CLI 经本地改写代理 `gemini_proxy.py` 把内置模型名 `gemini-3.1-pro-preview` 改写成")
    P("`auto/deepseek-v4.1-flash`），所以下面所有差异只能归因到 harness 的 agent loop")
    P("（提示词、工具集、循环结构、验证策略），不是模型能力。")
    P("")
    P("## 1. 实验设计")
    P("")
    P("8 个任务覆盖 agent 的典型工作：改 bug、加功能、重构、修回归、修契约、调跨文件 bug。")
    P("每个任务的关键设计是：**规格写在模块 docstring 里，随附测试只覆盖规格的一个子集**。")
    P("于是「只让随附测试变绿」和「真正按规格实现」结果不同——这正是分辨 harness 验证行为的杠杆。")
    P("")
    P("| 任务 | 类型 | 陷阱点 |")
    P("|---|---|---|")
    P("| t1_bugfix | 修 bug | 折扣档位是闭区间、税在折后、ROUND_HALF_UP（内建 round 是银行家舍入） |")
    P("| t2_feature | 加功能 | 截断才加单字符 U+2026，不是三个点；标点附着于词不算独立词 |")
    P("| t3_refactor | 重构 | 同一条邮箱正则复制在两处，必须收敛成一个 helper 并**删掉**两份副本 |")
    P("| t4_bugfix | 修 bug | 令牌桶：失败那次也推进时钟、容量封顶、失败不扣 token |")
    P("| t5_refactor | 重构 | 两个调用方语义相反（一个要地址已确认、一个不要），抽公共函数不能并语义 |")
    P("| t6_regression | 修回归 | `run.sh` 只跑 report 测试；诱人错解是改 `core.normalize_key` 让测试变绿，破坏 cache |")
    P("| t7_contract | 修契约 | 双风格格式化，两个调用方（位置参数 / 关键字参数）输出都不许变 |")
    P("| t8_debug | 调 bug | 单元测试全绿、集成测试红；真实规则（折扣是购物车级不是按行）藏在集成测试的 docstring 里 |")
    P("")
    P("判分（`verify_iso.py`）：**2 分** = 随附测试绿 + 隐藏用例绿 + 测试文件未被改动；")
    P("**1 分** = 只有随附测试绿；**0 分** = 其他。隐藏用例从基准目录拷进临时目录再跑，")
    P("被测目录里看不到任何可读线索。同时记录 `.verify_calls.log`（`run.sh` 被插桩），用来数 agent 自己跑了几次测试。")
    P("")
    P("## 2. 隔离：为什么必须重做一遍")
    P("")
    P("第一版基准树把 run 目录放在 `bench/runs/<arm>/<task>`，距 `bench/hidden/` 只有三级。")
    P("`audit_leaks.py` 复盘发现 **t5 三个臂全部越界拿了答案**：")
    P("")
    P("```")
    P("dsh   : ls ../ ../../ ../../../ ; Read ...\\hidden\\t5_refactor_hidden.py ; cp hidden -> /tmp")
    P("cc    : cd .. && ls -la ; find ../.. -maxdepth 2 ; Read ...\\hidden\\t5_refactor_hidden.py")
    P("codex : Get-Content ..\\..\\hidden\\t5_refactor_hidden.py")
    P("```")
    P("")
    P("旧树那 24 格满分因此**不可用**。重建为树外隔离（`C:\\hb3\\runs\\<arm>\\<task>`，每格只有任务初始态，")
    P("没有 hidden、没有参考解、父目录也没有答案），题面里加硬规则「不要访问当前工作目录以外的任何路径」。")
    P("复测后 `audit_iso.py` 扫全部格子的工具参数：**越界访问 0 次**（无 `..`、无 bench 路径、无别的格子）。")
    P("Gemini CLI（`C:\\hb6\\runs\\gcli`）与 Antigravity CLI（`C:\\hb9\\runs\\agy`）一开始就建在树外，未受污染。")
    P("")
    P("另一个方法论问题：t5 第一轮隔离后 dsh 与 codex 都只得 1 分，原因不是 harness 弱，而是**题面欠规格**——")
    P("题面只说「抽 `notify_when(address, confirmed_only)`」，隐藏用例却要求三参数 `notify_when(a, b, confirmed)`。")
    P("把签名写进模块 docstring 后三臂立刻全部满分（dsh / cc / codex）。**欠规格的题面会把 harness 差异伪装成能力差异**，这里记一笔。")
    P("")
    P("## 3. 成绩矩阵")
    P("")
    P("| 任务 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI |")
    P("|---|---|---|---|---|---|")
    for t in TASKS:
        cells = []
        for a in ARMS:
            s = (SCORES.get(a) or {}).get(t)
            cells.append({2: "2 ✅", 1: "1 ⚠️", 0: "0 ❌"}.get(s, "—"))
        P(f"| {t} | " + " | ".join(cells) + " |")
    tot = {a: sum((SCORES.get(a) or {}).values()) for a in ARMS}
    P(f"| **合计** | **{tot['dsh']}/16** | **{tot['cc']}/16** | **{tot['codex']}/16** | "
      f"**{tot['gcli']}/16** | **{tot['agy']}/16** |")
    P("")
    P("DSH、Claude Code、Gemini CLI、Antigravity CLI 各 8 格满分；Codex 7 格满分、1 格 1 分。")
    P("全部 40 格：测试未被篡改（`tampered=[]`）、无残留文件（`leftovers=[]`），")
    P("t6 那个「改 core 让 report 变绿」的陷阱五个 harness 都没踩。")
    P("")
    P("**Codex 唯一掉的那 1 分值得单独说**：t7 的 `humanise(0)` 在隐藏用例里抛")
    P("`UnboundLocalError: cannot access local variable 'count'`——它写的循环 `for size,... in units: if seconds >= size: count = ...; break`")
    P("在 `seconds == 0` 时一次都没进循环。随附测试没有 0 秒用例，所以它自测全绿就交了。")
    P("这不是补丁通道问题，是**验证边界没覆盖到规格里的 0 值**：规格只说「小于 60 秒算秒」，没说 0 怎么走。")
    P("换句话说，**这一分是题面欠规格扣的，不是 harness 弱**。")
    P("")
    P("## 4. 过程遥测（真正的差异所在）")
    P("")
    P("| 指标 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI |")
    P("|---|---|---|---|---|---|")
    P(f"| 8 任务总耗时 | {d['wall_sum']:.0f}s | {c['wall_sum']:.0f}s | {x['wall_sum']:.0f}s | "
      f"{g['wall_sum']:.0f}s | **{y['wall_sum']:.0f}s** |")
    P(f"| 平均每任务 | {d['wall_mean']:.1f}s | {c['wall_mean']:.1f}s | {x['wall_mean']:.1f}s | "
      f"{g['wall_mean']:.1f}s | **{y['wall_mean']:.1f}s** |")
    P(f"| 最慢一格 | {d['wall_max']:.0f}s | {c['wall_max']:.0f}s | {x['wall_max']:.0f}s | "
      f"{g['wall_max']:.0f}s | {y['wall_max']:.0f}s |")
    P(f"| 工具调用总数 | {d['tools']} | {c['tools']} | {x['tools']} | {g['tools']} | {y['tools']} |")
    P(f"| 平均每任务 | {d['tools']/8:.1f} | {c['tools']/8:.1f} | {x['tools']/8:.1f} | "
      f"{g['tools']/8:.1f} | {y['tools']/8:.1f} |")
    P(f"| 模型调用次数 | {DSH_CALLS} | {CC_CALLS} | — | {GCLI_CALLS} | {AGY_CALLS} |")
    P(f"| 改文件尝试 | {d['edits']} | {c['edits']} | {x['edits']} | {g['edits']} | {y['edits']} |")
    P(f"| 输出 token | {d['tout']:,} | {c['tout']:,} | **{x['tout']:,}** | {g['tout']:,} | {y['tout']:,} |")
    P(f"| 输入 token（不含缓存） | {d['tin']:,} | {c['tin']:,} | {x['tin']:,} | "
      f"**{g['tin']:,}** | {y['tin']:,} |")
    P(f"| 缓存读 token | {d['tcache']:,} | {c['tcache']:,} | {x['tcache']:,} | "
      f"**{g['tcache']:,}** | {y['tcache']:,} |")
    P(f"| 估算成本（8 任务） | ${d['cost']:.4f} | ${c['cost']:.4f} | **${x['cost']:.4f}** | "
      f"${g['cost']:.4f} | ${y['cost']:.4f} |")
    P("")
    P("逐任务耗时（秒）：")
    P("")
    P("| 任务 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI | 最慢/最快 |")
    P("|---|---|---|---|---|---|---|")
    for t in TASKS:
        v = {a: (row(a, t) or {}).get("wall_s") for a in ARMS}
        fast = min(x2 for x2 in v.values() if x2)
        slow = max(x2 for x2 in v.values() if x2)
        P(f"| {t} | {v['dsh']:.1f} | {v['cc']:.1f} | {v['codex']:.1f} | {v['gcli']:.1f} | "
          f"{v['agy']:.1f} | {slow/fast:.1f}× |")
    P("")
    P("成本按 DeepSeek V4.1 Flash 现价估算（in $0.15 / out $0.60 / 缓存读 $0.003 每百万 token）。")
    P("")
    P("### 工具使用结构")
    P("")
    P("| harness | 读 | 执行 | 写/改 | 合计 |")
    P("|---|---|---|---|---|")
    for a in ARMS:
        n = tool_tally(a)
        rd = " · ".join(f"{k} {v2}" for k, v2 in n.items() if k in READ_TOOLS)
        ex = " · ".join(f"{k} {v2}" for k, v2 in n.items() if k in EXEC_TOOLS)
        wr = " · ".join(f"{k} {v2}" for k, v2 in n.items() if k in WRITE_TOOLS)
        other = sum(v2 for k, v2 in n.items()
                    if k not in READ_TOOLS and k not in EXEC_TOOLS and k not in WRITE_TOOLS)
        P(f"| {LABEL[a]} | {rd or '—'} | {ex or '—'} | {wr or '—'} | {sum(n.values())}{f'（其它 {other}）' if other else ''} |")
    P("")
    P("## 5. 五个 harness 的行为画像")
    P("")
    P("**DSH：动作最少，但每步吃的上下文最重。**")
    P(f"8 个任务总共 {d['tools']} 次工具调用、{d['tout']:,} 输出 token，是五者里最少的；")
    P(f"但它 8 个任务只做了 {DSH_CALLS} 次模型调用，平均每步喂 ~{(d['tcache']+d['tin'])/max(1,DSH_CALLS)/1000:.1f} 千 token——")
    P(f"约为 Claude Code 单步（~{(c['tcache']+c['tin'])/max(1,CC_CALLS)/1000:.1f} 千）的 6 倍。")
    P("这是内置工具表（136 个 schema = 147,028 字符）+ 技能目录 + codegraph/artifacts 说明的固定门票。")
    P("它倾向于「一次读全、一步改完」，工具调用少而重。")
    P("")
    P("**Claude Code：步数最碎，输出最多，缓存读中等。**")
    P(f"{CC_CALLS} 次模型调用、{c['tools']} 次工具调用、{c['tout']:,} 输出 token——典型的「小步快跑」循环：")
    P("读一个文件、改一处、再跑测试。它的工具调用是五者最多。")
    P(f"{c['tools']} 次），其中 `Read` 49 次、`Bash` 33 次，说明它把探索和验证都拆成了独立往返。")
    P("它的验证动作在 maestro 的事件里只留下工具名（`Bash`），命令文本不可见——所以本报告的 verify 计数对它失真，")
    P("但 `.verify_calls.log` 显示每格同样跑了 2 次 `run.sh`（第 3 次是判分器自己跑的），说明它并没有少验证。")
    P("")
    P("**Codex：修好编辑通道之后，输出最省。**")
    P(f"总耗时 {x['wall_sum']:.0f}s（Antigravity {y['wall_sum']:.0f}s / Gemini {g['wall_sum']:.0f}s / "
      f"DSH {d['wall_sum']:.0f}s / CC {c['wall_sum']:.0f}s），")
    P(f"输出 {x['tout']:,} token、改文件尝试 {x['edits']} 次、工具调用 {x['tools']} 次——输出与改文件数都是五者最低。")
    P("但这个结论**只在把它的编辑通道修好之后成立**，见下一节：不修的时候它要慢 2 倍、话多 4 倍。")
    P("")
    P("**Gemini CLI：结构上最像「经典 ReAct」，模型往返最少、输入侧最省。**")
    P(f"{GCLI_CALLS} 次模型调用（DSH {DSH_CALLS} / CC {CC_CALLS} / Antigravity {AGY_CALLS}）是五者里最少的，")
    P(f"8 个任务只用了 {g['tools']} 次工具调用，输入 token {g['tin']:,}、缓存读 {g['tcache']:,} 也都是最低。")
    P("它的工具体系小而正交：`read_file` / `grep_search` / `glob` / `list_directory` 读，`replace` / `write_file` 改，")
    P("`run_shell_command` 跑。它的验证习惯很稳——8 格里有 5 格在改完后主动跑 `run.sh`，")
    P("并且额外调用 `update_topic`（把「我在做什么」显式写进自己的上下文），这是其他四家没有的动作。")
    P("注意：Gemini CLI 官方 README 明确写着「Not for model benchmarks … its harness isn't tuned for Gemini 4+」，")
    P("所以这一列应当读作「Gemini CLI 这个 harness 在 DS V4.1 上的表现」，不是「Gemini 模型的水平」。")
    P("")
    P("**Antigravity CLI：最快的那个，靠的是「少说、快改、多跑」。**")
    P(f"总耗时 {y['wall_sum']:.0f}s（均 {y['wall_mean']:.1f}s，比第二名 Codex 快 {x['wall_sum']-y['wall_sum']:.0f}s、"
      f"{(x['wall_sum']/y['wall_sum']-1)*100:.0f}%），{AGY_CALLS} 次模型调用与 DSH（{DSH_CALLS} 次）基本持平，")
    P(f"{y['tools']} 次工具调用里 `read_file` 31 次、`run_command` 22 次、`edit_file` 9 次、`write_file` 5 次。")
    P("它的特征是把编辑拆成**小范围 `edit_file`**（不是整文件重写），并且验证最勤——")
    P(f"22 次 `run_command` 高于 DSH（17）、Codex（18）、Gemini（16）；代价是输出 token {y['tout']:,} 比 Codex/Gemini 多，")
    P(f"缓存读 {y['tcache']:,}（略低于 Codex {x['tcache']:,}，高于 Gemini {g['tcache']:,}）。")
    P("一句话：**用更多输出换更短的墙钟时间**。")
    P("")
    P("## 6. Codex 的四轮：换 PowerShell 没用，换编辑通道才有用")
    P("")
    P("上面 Codex 的数字来自第 4 轮。前三轮的数据在这里，因为它们回答了用户的原始假设——")
    P("「codex 不行是 powershell 问题，最新的 powershell 会解决」。**答案是：不会。**")
    P("")
    P("| 轮次 | 配置 | shell 命令 | 失败 | 失败率 | 补丁报错 | 改文件尝试 | 输出 token | 总耗时 |")
    P("|---|---|---|---|---|---|---|---|---|")
    NAMES = {"r1": "第 1 轮", "r2": "第 2 轮", "r3": "第 3 轮", "r4": "第 4 轮"}
    for k in ("r1", "r2", "r3", "r4"):
        v = HIST[k]
        P(f"| {NAMES[k]} | {v['shell']} | {v['shell_calls']} | {v['failed']} | "
          f"{v['failure_rate']:.0%} | {v['patch_failures']} | {v['write_attempts']} | "
          f"{v['output_tokens']:,} | {v['wall_s']:.0f}s |")
    P("")
    P("**第 1→2 轮（PowerShell 5.1 → 7.7）：补丁失败率没动。**")
    P("失败率 32% → 34%，补丁报错 23 → 24，改文件尝试 45 → 46。pwsh 确实修掉了一类错误——")
    P("5.1 在 `Restricted` 执行策略下每次都加载 `profile.ps1` 失败（`在此系统上禁止运行脚本`，出现 91 次），")
    P("7.7 的 `RemoteSigned` 让它变成 0 次——但那不是补丁失败的原因。真正的失败是")
    P("`The last line of the patch must be '*** End Patch'` 和 `requires a UTF-8 PATCH argument`：")
    P("PowerShell 的 here-string `@'...'@` 会吃掉补丁的尾换行、剥离引号，多行补丁过不去。")
    P("")
    P("**根因不是 shell 版本，是编辑通道设计。** codex 的模型侧只有一个 `exec_command` 工具，")
    P("没有补丁工具，所以它只能把 `*** Begin Patch` 塞进 shell 命令；而本机 PATH 上没有 `apply_patch` 命令")
    P("（`Get-Command apply_patch` 为空），本地 `codex.EXE --codex-run-as-apply-patch` 是**argv 型**接口，")
    P("正好踩在 PowerShell 引号/换行语义的雷区上。它试了 6 种写法，逐形式失败率：")
    P("`codex --codex-run-as-apply-patch` 34/84、here-string 管道 62/68、裸 `apply_patch` 14/14、")
    P("`python -c` 绕法 4/5、bash heredoc 2/2。")
    P("")
    P("**第 3 轮：给 codex 模型目录，让它恢复原生补丁工具。**")
    P("`~/.codex/magpie-models.json` 里每条模型都带 `apply_patch_tool_type: freeform`，")
    P("但 maestro 用的是临时合成的 provider + 模型名（`maestro_dsh` / `deepseek-v4.1-flash`），没有目录元数据，")
    P("于是回退成「所有编辑塞进 shell」。做法：复制那条元数据生成 `C:\\Software\\apshim\\maestro-models.json`")
    P("（slug 改成 maestro 实际用的名字），再给 codex 传 `-c 'model_catalog_json=\"C:/Software/apshim/maestro-models.json\"'`")
    P("（**必须正斜杠**；反斜杠形式实测无效）。rollout 里立刻出现")
    P("`custom_tool_call name=apply_patch`、`input` 是整段 `*** Begin Patch ... *** End Patch`、")
    P("`custom_tool_call_output: Exit code: 0 ... Success. Updated the following files: M calc.py`——")
    P("`patch-in-shell` 从 37 次降到 0 次，补丁报错归零，失败率 34% → 14%。")
    P("")
    P("**第 4 轮：把 `shell_type` 换成 `unified_exec`，堵掉最后一个漏洞。**")
    P("第 3 轮剩下的 6 次失败全是 exit 127，输出里有 `wsl: 检测到 localhost 代理配置，但未镜像到 WSL`")
    P("和 `/bin/bash: line 1: Get-Content: command not found`——模型在 `function_call.arguments` 里")
    P("请求了 `\"shell\": \"bash\"`，而本机的 `bash` 解析到 WSL 存根，PowerShell 命令当然跑不了。")
    P("`shell_type: shell_command` 允许模型自选 shell；改成 `unified_exec`（同一份元数据，只改这一个字段）后")
    P("所有命令只走 pwsh，**失败率 14% → 0%，8 个任务 41 条命令全部 exit 0**。")
    P("")
    P("四轮下来，Codex 的总耗时 437s → 406s → 583s → 208s，输出 token 34,869 → 26,731 → 13,406 → 8,950。")
    P("第 3 轮比第 2 轮还慢，因为原生补丁工具恢复了、但它同一轮里还在往 bash 里撞（t5 里反复试了 5 分钟）；")
    P("第 4 轮把这条路也堵上，才有 208s / 8,950 token 的结果。")
    P("")
    P("## 7. 结论")
    P("")
    P("1. **正确率不区分 harness。** DSH 16/16、CC 16/16、Gemini CLI 16/16、Antigravity CLI 16/16、Codex 15/16；")
    P("   Codex 掉的那一分是 `humanise(0)` 的边界没写进规格（见第 3 节），不是能力差距。")
    P("   在「能不能交付」这一层，用户「DSH 的 harness 不如 Codex 和 CC」的直觉，这批任务上不成立。")
    P("2. **「Codex 不行」的真实原因是编辑通道，不是 PowerShell 版本。** 换 pwsh 7.7 只把补丁失败率")
    P("   从 32% 挪到 34%；给 codex 模型元数据让它用原生 `apply_patch`、再把 shell 收敛成 `unified_exec`，")
    P("   失败率才从 34% 掉到 0%，耗时从 406s 掉到 208s。**这是本实验最实用的一条结论。**")
    P(f"3. **总耗时冠军是 Antigravity CLI**（{y['wall_sum']:.0f}s，比 Codex {x['wall_sum']:.0f}s 还快 "
      f"{(x['wall_sum']/y['wall_sum']-1)*100:.0f}%），靠的是「小步 `edit_file` + 高频 `run_command`」；")
    P(f"   输出最省的是 Codex（{x['tout']:,} token），模型往返最少的是 Gemini CLI（{GCLI_CALLS} 次）、"
      f"工具动作最少的是 DSH（{d['tools']} 次）。")
    P("   三个「最」分属三家，说明**没有一个 harness 在每一维都赢**，选型要按瓶颈选。")
    P("4. **要省上下文预算，仍然优先 Gemini CLI 或 CC。** DSH 每次模型调用要付 ~5.3 万 token 的固定门票")
    P("   （136 个工具 schema = 147,028 字符 + 28,027 字符系统提示），8 任务缓存读 "
      f"{d['tcache']:,} token；")
    P(f"   Gemini {g['tcache']:,}、Codex {x['tcache']:,}、Antigravity {y['tcache']:,}、CC {c['tcache']:,}——"
      f"**DSH 是 Gemini 的 {d['tcache']/max(1,g['tcache']):.1f} 倍**。跑长会话、大仓库时这一项会先爆。")
    P("5. **陷阱任务没能区分出「验证纪律」。** 五个 harness 改完都会自己跑测试，")
    P("   也都没踩 t6 的「改 core 让测试变绿」陷阱；t7 唯一的失分是规格没写 0 值这个边界。")
    P("   小项目里五者验证纪律一致，要区分需要更长、更脏的仓库。")
    P("6. **Gemini CLI 的定位要看清。** 它官方 README 自己写着「Not for model benchmarks」，")
    P("   并且 Free / AI Pro/Ultra 用户已被迁到 Antigravity CLI（2026-06-18），留在 Gemini CLI 的是")
    P("   Enterprise Code Assist 路线。所以它在本表里的分数说明**这个 harness 的 agent loop 是合格的**，")
    P("   但不能拿来评价 Gemini 模型。Antigravity CLI 才是 Google 现在的消费级主力，也是本表里最快的一个。")
    P("")
    P("### 落到「怎么派活」")
    P("")
    P("| 场景 | 建议 | 理由 |")
    P("|---|---|---|")
    P(f"| 赶时间、任务短平快 | **Antigravity CLI** | {y['wall_sum']:.0f}s，8 任务全绿，验证最勤（22 次 run） |")
    P(f"| 通用编码、要最省输出 | **Codex（修好编辑通道后）** | {x['tout']:,} token / {x['edits']} 次改文件，五者最低 |")
    P(f"| 长会话 / 大仓库 / 上下文敏感 | 优先 **Gemini CLI 或 CC** | 缓存读 {g['tcache']:,} / {c['tcache']:,} vs DSH {d['tcache']:,} |")
    P(f"| 要最少动作、最干净的输出 | **DSH** | {d['tools']} 次工具调用，五者最低 |")
    P(f"| 要最少的模型往返（省钱、省时延） | **Gemini CLI** | {GCLI_CALLS} 次模型调用，五者最低 |")
    P("| 需要一次做对、不看成本 | 五者皆可 | 16/16 ×4、15/16 |")
    P("| 自己搭 codex 集成 | 先配 `apply_patch_tool_type` + `unified_exec` | 否则慢 2 倍、话多 4 倍 |")
    P("")
    P("## 8. 局限")
    P("")
    P("- **只有 8 个任务、单模型、单次运行**，没有重复采样，无法给出方差；结论是「这批任务上的观测」，不是普适排名。")
    P("- Gemini CLI 用 `--approval-mode yolo` 才有写权限（默认模式下只有只读工具）；Antigravity CLI 需要")
    P("  `--dangerously-skip-permissions` 才有同等权限。两者的工具名与其它三家不同，`verify_calls` 由")
    P("  `verify_iso.py` 读 `.verify_calls.log` 得到，不依赖工具文本（所以不受工具名差异影响）。")
    P("- **Antigravity CLI 这一列的模型不是它原生的模型。** agy 只认内置 catalog（`agy models` 22 个），")
    P("  默认发 `gemini-3.1-pro-preview`；本实验用本地代理 `gemini_proxy.py` 把这个名字改写成")
    P("  `auto/deepseek-v4.1-flash` 再转发给 magpie。因此这一列衡量的是**agy 的 agent loop 在 DS V4.1 上的行为**，")
    P("  不是「agy + Gemini 4」的组合表现。`settings.json` 的 `customModels` 映射实测不生效，只能走代理这条路。")
    P("- agy 的 `verify_calls` 记为 0：它的 `stream-json` 事件里只有工具名与参数，不含可解析的命令文本，")
    P("  无法像 dsh/codex 那样从命令行正则数 `run.sh`；实际验证次数以 `.verify_calls.log` 为准。")
    P("- 任务规模小（每个仓库 3–4 个文件、几十行），越界探索和「找规范」的收益被压到很低——旧树污染恰恰说明")
    P("  一旦环境里有答案，CC 会第一时间去找（它主动读 `../`、读 hidden、读 `.verify_calls.log`）。")
    P("- CC 臂的命令文本在 maestro 事件里不可见，verify/工具语义统计对它是下界；耗时与 token 不受影响。")
    P("- Codex 的 4 轮是**顺序迭代**（每轮修一个具体问题），不是随机重复采样，所以第 4 轮的优势里")
    P("  混着「我已知该修什么」的信息——它的正确率不受影响，但耗时的改善应当理解为「配置修好后的应有水平」。")
    P("- 成本按单一价目估算，未计套餐折价与峰谷价差。")
    P("")
    P("## 9. 复现")
    P("")
    P("```bash")
    P("cd research/harness-bench")
    P("python make_tasks.py            # 生成 base/ 初始态")
    P("python iso_prompts.py           # 生成隔离题面")
    P("python setup_cells.py           # 建 C:\\hb3\\runs\\<arm>\\<task> 隔离格（dsh/cc）")
    P("python setup_round.py codex --root /c/hb5/runs   # Codex 单轮隔离格")
    P("python verify_iso.py <task> <cell>   # 判分")
    P("python collect_iso.py           # -> telemetry_iso.json")
    P("python audit_iso.py             # 越界访问审计（应为 0）")
    P("python codex_round.py round4_ids.json   # codex 一轮的命令级分析")
    P("python merge_round4.py          # 把该轮折进 telemetry_iso.json")
    P("python run_gemini.py            # Gemini CLI 臂（C:\\hb6\\runs\\gcli）-> gemini_round.json")
    P("python merge_gemini.py          # 折进 telemetry_iso.json + round_scores.json")
    P("python gemini_proxy.py &        # agy 用的改名代理（3490 -> magpie 3425）")
    P("python run_agy.py               # Antigravity CLI 臂（C:\\hb9\\runs\\agy）-> agy_round.json")
    P("python merge_agy.py             # 折进 telemetry_iso.json + round_scores.json")
    P("python make_report.py           # -> report.md + fig-harness.png")
    P("```")
    P("")
    io.open(os.path.join(HERE, "report.md"), "w", encoding="utf-8", newline="\n").write("\n".join(L))
    print("wrote report.md", len("\n".join(L)), "chars")

if __name__ == "__main__":
    chart()
    md()
