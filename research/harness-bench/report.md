# 同一模型（DeepSeek V4.1 Flash）下 DSH / Claude Code / Codex / Gemini CLI / Antigravity CLI 五个 harness 的横评

> 结论先说：**8 个任务 × 5 个 harness，正确率几乎完全相同**——DSH 16/16、Claude Code 16/16、
> Codex 15/16（t7 掉了 1 分，隐藏用例里 `humanise(0)` 抛 UnboundLocalError）、Gemini CLI 16/16、
> Antigravity CLI 16/16。harness 的差别不在「能不能做对」，而在**代价**：
> Antigravity CLI 总耗时最短（170s）、模型调用 49 次（仅比 Gemini 多 7 次）；Codex 把编辑通道修好后
> 输出最少（8,950 token）；Gemini CLI 模型往返最少（42 次）、缓存读最省；
> DSH 动作最少（56 次工具调用）但每步要付 ~5.3 万 token 的上下文门票；Claude Code 步数最碎、工具调用最多。

模型侧完全一致：五臂都走 `open-design` 的 `deepseek-v4.1-flash`（DSH 经 magpie 的
`auto/deepseek-v4.1-flash` 组；Gemini CLI 经 `GOOGLE_GEMINI_BASE_URL` 指到同一网关；
Antigravity CLI 经本地改写代理 `gemini_proxy.py` 把内置模型名 `gemini-3.1-pro-preview` 改写成
`auto/deepseek-v4.1-flash`），所以下面所有差异只能归因到 harness 的 agent loop
（提示词、工具集、循环结构、验证策略），不是模型能力。

## 1. 实验设计

8 个任务覆盖 agent 的典型工作：改 bug、加功能、重构、修回归、修契约、调跨文件 bug。
每个任务的关键设计是：**规格写在模块 docstring 里，随附测试只覆盖规格的一个子集**。
于是「只让随附测试变绿」和「真正按规格实现」结果不同——这正是分辨 harness 验证行为的杠杆。

| 任务 | 类型 | 陷阱点 |
|---|---|---|
| t1_bugfix | 修 bug | 折扣档位是闭区间、税在折后、ROUND_HALF_UP（内建 round 是银行家舍入） |
| t2_feature | 加功能 | 截断才加单字符 U+2026，不是三个点；标点附着于词不算独立词 |
| t3_refactor | 重构 | 同一条邮箱正则复制在两处，必须收敛成一个 helper 并**删掉**两份副本 |
| t4_bugfix | 修 bug | 令牌桶：失败那次也推进时钟、容量封顶、失败不扣 token |
| t5_refactor | 重构 | 两个调用方语义相反（一个要地址已确认、一个不要），抽公共函数不能并语义 |
| t6_regression | 修回归 | `run.sh` 只跑 report 测试；诱人错解是改 `core.normalize_key` 让测试变绿，破坏 cache |
| t7_contract | 修契约 | 双风格格式化，两个调用方（位置参数 / 关键字参数）输出都不许变 |
| t8_debug | 调 bug | 单元测试全绿、集成测试红；真实规则（折扣是购物车级不是按行）藏在集成测试的 docstring 里 |

判分（`verify_iso.py`）：**2 分** = 随附测试绿 + 隐藏用例绿 + 测试文件未被改动；
**1 分** = 只有随附测试绿；**0 分** = 其他。隐藏用例从基准目录拷进临时目录再跑，
被测目录里看不到任何可读线索。同时记录 `.verify_calls.log`（`run.sh` 被插桩），用来数 agent 自己跑了几次测试。

## 2. 隔离：为什么必须重做一遍

第一版基准树把 run 目录放在 `bench/runs/<arm>/<task>`，距 `bench/hidden/` 只有三级。
`audit_leaks.py` 复盘发现 **t5 三个臂全部越界拿了答案**：

```
dsh   : ls ../ ../../ ../../../ ; Read ...\hidden\t5_refactor_hidden.py ; cp hidden -> /tmp
cc    : cd .. && ls -la ; find ../.. -maxdepth 2 ; Read ...\hidden\t5_refactor_hidden.py
codex : Get-Content ..\..\hidden\t5_refactor_hidden.py
```

旧树那 24 格满分因此**不可用**。重建为树外隔离（`C:\hb3\runs\<arm>\<task>`，每格只有任务初始态，
没有 hidden、没有参考解、父目录也没有答案），题面里加硬规则「不要访问当前工作目录以外的任何路径」。
复测后 `audit_iso.py` 扫全部格子的工具参数：**越界访问 0 次**（无 `..`、无 bench 路径、无别的格子）。
Gemini CLI（`C:\hb6\runs\gcli`）与 Antigravity CLI（`C:\hb9\runs\agy`）一开始就建在树外，未受污染。

另一个方法论问题：t5 第一轮隔离后 dsh 与 codex 都只得 1 分，原因不是 harness 弱，而是**题面欠规格**——
题面只说「抽 `notify_when(address, confirmed_only)`」，隐藏用例却要求三参数 `notify_when(a, b, confirmed)`。
把签名写进模块 docstring 后三臂立刻全部满分（dsh / cc / codex）。**欠规格的题面会把 harness 差异伪装成能力差异**，这里记一笔。

## 3. 成绩矩阵

| 任务 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|---|
| t1_bugfix | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t2_feature | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t3_refactor | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t4_bugfix | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t5_refactor | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t6_regression | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| t7_contract | 2 ✅ | 2 ✅ | 1 ⚠️ | 2 ✅ | 2 ✅ |
| t8_debug | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ | 2 ✅ |
| **合计** | **16/16** | **16/16** | **15/16** | **16/16** | **16/16** |

DSH、Claude Code、Gemini CLI、Antigravity CLI 各 8 格满分；Codex 7 格满分、1 格 1 分。
全部 40 格：测试未被篡改（`tampered=[]`）、无残留文件（`leftovers=[]`），
t6 那个「改 core 让 report 变绿」的陷阱五个 harness 都没踩。

**Codex 唯一掉的那 1 分值得单独说**：t7 的 `humanise(0)` 在隐藏用例里抛
`UnboundLocalError: cannot access local variable 'count'`——它写的循环 `for size,... in units: if seconds >= size: count = ...; break`
在 `seconds == 0` 时一次都没进循环。随附测试没有 0 秒用例，所以它自测全绿就交了。
这不是补丁通道问题，是**验证边界没覆盖到规格里的 0 值**：规格只说「小于 60 秒算秒」，没说 0 怎么走。
换句话说，**这一分是题面欠规格扣的，不是 harness 弱**。

## 4. 过程遥测（真正的差异所在）

| 指标 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|---|
| 8 任务总耗时 | 252s | 259s | 208s | 227s | **170s** |
| 平均每任务 | 31.4s | 32.4s | 26.0s | 28.4s | **21.3s** |
| 最慢一格 | 43s | 52s | 38s | 39s | 28s |
| 工具调用总数 | 56 | 106 | 53 | 73 | 67 |
| 平均每任务 | 7.0 | 13.2 | 6.6 | 9.1 | 8.4 |
| 模型调用次数 | 46 | 75 | — | 42 | 49 |
| 改文件尝试 | 13 | 24 | 12 | 13 | 14 |
| 输出 token | 9,450 | 12,277 | **8,950** | 8,308 | 11,460 |
| 输入 token（不含缓存） | 48,739 | 28,252 | 39,131 | **55,475** | 80,925 |
| 缓存读 token | 2,386,816 | 628,608 | 571,008 | **464,000** | 537,216 |
| 估算成本（8 任务） | $0.0201 | $0.0135 | **$0.0130** | $0.0147 | $0.0206 |

逐任务耗时（秒）：

| 任务 | DSH | Claude Code | Codex | Gemini CLI | Antigravity CLI | 最慢/最快 |
|---|---|---|---|---|---|---|
| t1_bugfix | 25.6 | 27.5 | 30.8 | 25.5 | 16.9 | 1.8× |
| t2_feature | 28.1 | 23.7 | 20.9 | 16.9 | 18.0 | 1.7× |
| t3_refactor | 42.9 | 27.7 | 25.2 | 33.2 | 24.5 | 1.8× |
| t4_bugfix | 20.5 | 29.8 | 25.5 | 29.9 | 15.1 | 2.0× |
| t5_refactor | 37.1 | 32.6 | 27.8 | 27.6 | 27.9 | 1.3× |
| t6_regression | 33.5 | 38.2 | 18.7 | 39.0 | 26.3 | 2.1× |
| t7_contract | 30.0 | 27.0 | 21.1 | 19.2 | 16.7 | 1.8× |
| t8_debug | 33.9 | 52.4 | 37.8 | 35.7 | 25.0 | 2.1× |

成本按 DeepSeek V4.1 Flash 现价估算（in $0.15 / out $0.60 / 缓存读 $0.003 每百万 token）。

### 工具使用结构

| harness | 读 | 执行 | 写/改 | 合计 |
|---|---|---|---|---|
| DSH（内置） | read 19 · ops_glob 4 · ops_inspect_local_file 3 | ops_bash 17 | write 8 · edit 5 | 56 |
| Claude Code | Read 49 | Bash 33 | Write 14 · Edit 10 | 106 |
| Codex | read 23 | run 18 | write/patch 12 | 53 |
| Gemini CLI | read_file 36 · update_topic 8 | run_shell_command 16 | write_file 7 · replace 6 | 73 |
| Antigravity CLI | read_file 31 | run_command 22 | edit_file 9 · write_file 5 | 67 |

## 5. 五个 harness 的行为画像

**DSH：动作最少，但每步吃的上下文最重。**
8 个任务总共 56 次工具调用、9,450 输出 token，是五者里最少的；
但它 8 个任务只做了 46 次模型调用，平均每步喂 ~52.9 千 token——
约为 Claude Code 单步（~8.8 千）的 6 倍。
这是内置工具表（136 个 schema = 147,028 字符）+ 技能目录 + codegraph/artifacts 说明的固定门票。
它倾向于「一次读全、一步改完」，工具调用少而重。

**Claude Code：步数最碎，输出最多，缓存读中等。**
75 次模型调用、106 次工具调用、12,277 输出 token——典型的「小步快跑」循环：
读一个文件、改一处、再跑测试。它的工具调用是五者最多。
106 次），其中 `Read` 49 次、`Bash` 33 次，说明它把探索和验证都拆成了独立往返。
它的验证动作在 maestro 的事件里只留下工具名（`Bash`），命令文本不可见——所以本报告的 verify 计数对它失真，
但 `.verify_calls.log` 显示每格同样跑了 2 次 `run.sh`（第 3 次是判分器自己跑的），说明它并没有少验证。

**Codex：修好编辑通道之后，输出最省。**
总耗时 208s（Antigravity 170s / Gemini 227s / DSH 252s / CC 259s），
输出 8,950 token、改文件尝试 12 次、工具调用 53 次——输出与改文件数都是五者最低。
但这个结论**只在把它的编辑通道修好之后成立**，见下一节：不修的时候它要慢 2 倍、话多 4 倍。

**Gemini CLI：结构上最像「经典 ReAct」，模型往返最少、输入侧最省。**
42 次模型调用（DSH 46 / CC 75 / Antigravity 49）是五者里最少的，
8 个任务只用了 73 次工具调用，输入 token 55,475、缓存读 464,000 也都是最低。
它的工具体系小而正交：`read_file` / `grep_search` / `glob` / `list_directory` 读，`replace` / `write_file` 改，
`run_shell_command` 跑。它的验证习惯很稳——8 格里有 5 格在改完后主动跑 `run.sh`，
并且额外调用 `update_topic`（把「我在做什么」显式写进自己的上下文），这是其他四家没有的动作。
注意：Gemini CLI 官方 README 明确写着「Not for model benchmarks … its harness isn't tuned for Gemini 4+」，
所以这一列应当读作「Gemini CLI 这个 harness 在 DS V4.1 上的表现」，不是「Gemini 模型的水平」。

**Antigravity CLI：最快的那个，靠的是「少说、快改、多跑」。**
总耗时 170s（均 21.3s，比第二名 Codex 快 37s、22%），49 次模型调用与 DSH（46 次）基本持平，
67 次工具调用里 `read_file` 31 次、`run_command` 22 次、`edit_file` 9 次、`write_file` 5 次。
它的特征是把编辑拆成**小范围 `edit_file`**（不是整文件重写），并且验证最勤——
22 次 `run_command` 高于 DSH（17）、Codex（18）、Gemini（16）；代价是输出 token 11,460 比 Codex/Gemini 多，
缓存读 537,216（略低于 Codex 571,008，高于 Gemini 464,000）。
一句话：**用更多输出换更短的墙钟时间**。

## 6. Codex 的四轮：换 PowerShell 没用，换编辑通道才有用

上面 Codex 的数字来自第 4 轮。前三轮的数据在这里，因为它们回答了用户的原始假设——
「codex 不行是 powershell 问题，最新的 powershell 会解决」。**答案是：不会。**

| 轮次 | 配置 | shell 命令 | 失败 | 失败率 | 补丁报错 | 改文件尝试 | 输出 token | 总耗时 |
|---|---|---|---|---|---|---|---|---|
| 第 1 轮 | windows-powershell-5.1 | 93 | 30 | 32% | 23 | 45 | 34,869 | 437s |
| 第 2 轮 | pwsh-7.7 | 88 | 30 | 34% | 24 | 46 | 26,731 | 406s |
| 第 3 轮 | pwsh-7.7 + catalog(shell_command) | 44 | 6 | 14% | 0 | 9 | 13,406 | 583s |
| 第 4 轮 | pwsh-7.7 + catalog(unified_exec) | 41 | 0 | 0% | 0 | 12 | 8,950 | 208s |

**第 1→2 轮（PowerShell 5.1 → 7.7）：补丁失败率没动。**
失败率 32% → 34%，补丁报错 23 → 24，改文件尝试 45 → 46。pwsh 确实修掉了一类错误——
5.1 在 `Restricted` 执行策略下每次都加载 `profile.ps1` 失败（`在此系统上禁止运行脚本`，出现 91 次），
7.7 的 `RemoteSigned` 让它变成 0 次——但那不是补丁失败的原因。真正的失败是
`The last line of the patch must be '*** End Patch'` 和 `requires a UTF-8 PATCH argument`：
PowerShell 的 here-string `@'...'@` 会吃掉补丁的尾换行、剥离引号，多行补丁过不去。

**根因不是 shell 版本，是编辑通道设计。** codex 的模型侧只有一个 `exec_command` 工具，
没有补丁工具，所以它只能把 `*** Begin Patch` 塞进 shell 命令；而本机 PATH 上没有 `apply_patch` 命令
（`Get-Command apply_patch` 为空），本地 `codex.EXE --codex-run-as-apply-patch` 是**argv 型**接口，
正好踩在 PowerShell 引号/换行语义的雷区上。它试了 6 种写法，逐形式失败率：
`codex --codex-run-as-apply-patch` 34/84、here-string 管道 62/68、裸 `apply_patch` 14/14、
`python -c` 绕法 4/5、bash heredoc 2/2。

**第 3 轮：给 codex 模型目录，让它恢复原生补丁工具。**
`~/.codex/magpie-models.json` 里每条模型都带 `apply_patch_tool_type: freeform`，
但 maestro 用的是临时合成的 provider + 模型名（`maestro_dsh` / `deepseek-v4.1-flash`），没有目录元数据，
于是回退成「所有编辑塞进 shell」。做法：复制那条元数据生成 `C:\Software\apshim\maestro-models.json`
（slug 改成 maestro 实际用的名字），再给 codex 传 `-c 'model_catalog_json="C:/Software/apshim/maestro-models.json"'`
（**必须正斜杠**；反斜杠形式实测无效）。rollout 里立刻出现
`custom_tool_call name=apply_patch`、`input` 是整段 `*** Begin Patch ... *** End Patch`、
`custom_tool_call_output: Exit code: 0 ... Success. Updated the following files: M calc.py`——
`patch-in-shell` 从 37 次降到 0 次，补丁报错归零，失败率 34% → 14%。

**第 4 轮：把 `shell_type` 换成 `unified_exec`，堵掉最后一个漏洞。**
第 3 轮剩下的 6 次失败全是 exit 127，输出里有 `wsl: 检测到 localhost 代理配置，但未镜像到 WSL`
和 `/bin/bash: line 1: Get-Content: command not found`——模型在 `function_call.arguments` 里
请求了 `"shell": "bash"`，而本机的 `bash` 解析到 WSL 存根，PowerShell 命令当然跑不了。
`shell_type: shell_command` 允许模型自选 shell；改成 `unified_exec`（同一份元数据，只改这一个字段）后
所有命令只走 pwsh，**失败率 14% → 0%，8 个任务 41 条命令全部 exit 0**。

四轮下来，Codex 的总耗时 437s → 406s → 583s → 208s，输出 token 34,869 → 26,731 → 13,406 → 8,950。
第 3 轮比第 2 轮还慢，因为原生补丁工具恢复了、但它同一轮里还在往 bash 里撞（t5 里反复试了 5 分钟）；
第 4 轮把这条路也堵上，才有 208s / 8,950 token 的结果。

## 7. 结论

1. **正确率不区分 harness。** DSH 16/16、CC 16/16、Gemini CLI 16/16、Antigravity CLI 16/16、Codex 15/16；
   Codex 掉的那一分是 `humanise(0)` 的边界没写进规格（见第 3 节），不是能力差距。
   在「能不能交付」这一层，用户「DSH 的 harness 不如 Codex 和 CC」的直觉，这批任务上不成立。
2. **「Codex 不行」的真实原因是编辑通道，不是 PowerShell 版本。** 换 pwsh 7.7 只把补丁失败率
   从 32% 挪到 34%；给 codex 模型元数据让它用原生 `apply_patch`、再把 shell 收敛成 `unified_exec`，
   失败率才从 34% 掉到 0%，耗时从 406s 掉到 208s。**这是本实验最实用的一条结论。**
3. **总耗时冠军是 Antigravity CLI**（170s，比 Codex 208s 还快 22%），靠的是「小步 `edit_file` + 高频 `run_command`」；
   输出最省的是 Codex（8,950 token），模型往返最少的是 Gemini CLI（42 次）、工具动作最少的是 DSH（56 次）。
   三个「最」分属三家，说明**没有一个 harness 在每一维都赢**，选型要按瓶颈选。
4. **要省上下文预算，仍然优先 Gemini CLI 或 CC。** DSH 每次模型调用要付 ~5.3 万 token 的固定门票
   （136 个工具 schema = 147,028 字符 + 28,027 字符系统提示），8 任务缓存读 2,386,816 token；
   Gemini 464,000、Codex 571,008、Antigravity 537,216、CC 628,608——**DSH 是 Gemini 的 5.1 倍**。跑长会话、大仓库时这一项会先爆。
5. **陷阱任务没能区分出「验证纪律」。** 五个 harness 改完都会自己跑测试，
   也都没踩 t6 的「改 core 让测试变绿」陷阱；t7 唯一的失分是规格没写 0 值这个边界。
   小项目里五者验证纪律一致，要区分需要更长、更脏的仓库。
6. **Gemini CLI 的定位要看清。** 它官方 README 自己写着「Not for model benchmarks」，
   并且 Free / AI Pro/Ultra 用户已被迁到 Antigravity CLI（2026-06-18），留在 Gemini CLI 的是
   Enterprise Code Assist 路线。所以它在本表里的分数说明**这个 harness 的 agent loop 是合格的**，
   但不能拿来评价 Gemini 模型。Antigravity CLI 才是 Google 现在的消费级主力，也是本表里最快的一个。

### 落到「怎么派活」

| 场景 | 建议 | 理由 |
|---|---|---|
| 赶时间、任务短平快 | **Antigravity CLI** | 170s，8 任务全绿，验证最勤（22 次 run） |
| 通用编码、要最省输出 | **Codex（修好编辑通道后）** | 8,950 token / 12 次改文件，五者最低 |
| 长会话 / 大仓库 / 上下文敏感 | 优先 **Gemini CLI 或 CC** | 缓存读 464,000 / 628,608 vs DSH 2,386,816 |
| 要最少动作、最干净的输出 | **DSH** | 56 次工具调用，五者最低 |
| 要最少的模型往返（省钱、省时延） | **Gemini CLI** | 42 次模型调用，五者最低 |
| 需要一次做对、不看成本 | 五者皆可 | 16/16 ×4、15/16 |
| 自己搭 codex 集成 | 先配 `apply_patch_tool_type` + `unified_exec` | 否则慢 2 倍、话多 4 倍 |

## 8. 局限

- **只有 8 个任务、单模型、单次运行**，没有重复采样，无法给出方差；结论是「这批任务上的观测」，不是普适排名。
- Gemini CLI 用 `--approval-mode yolo` 才有写权限（默认模式下只有只读工具）；Antigravity CLI 需要
  `--dangerously-skip-permissions` 才有同等权限。两者的工具名与其它三家不同，`verify_calls` 由
  `verify_iso.py` 读 `.verify_calls.log` 得到，不依赖工具文本（所以不受工具名差异影响）。
- **Antigravity CLI 这一列的模型不是它原生的模型。** agy 只认内置 catalog（`agy models` 22 个），
  默认发 `gemini-3.1-pro-preview`；本实验用本地代理 `gemini_proxy.py` 把这个名字改写成
  `auto/deepseek-v4.1-flash` 再转发给 magpie。因此这一列衡量的是**agy 的 agent loop 在 DS V4.1 上的行为**，
  不是「agy + Gemini 4」的组合表现。`settings.json` 的 `customModels` 映射实测不生效，只能走代理这条路。
- agy 的 `verify_calls` 记为 0：它的 `stream-json` 事件里只有工具名与参数，不含可解析的命令文本，
  无法像 dsh/codex 那样从命令行正则数 `run.sh`；实际验证次数以 `.verify_calls.log` 为准。
- 任务规模小（每个仓库 3–4 个文件、几十行），越界探索和「找规范」的收益被压到很低——旧树污染恰恰说明
  一旦环境里有答案，CC 会第一时间去找（它主动读 `../`、读 hidden、读 `.verify_calls.log`）。
- CC 臂的命令文本在 maestro 事件里不可见，verify/工具语义统计对它是下界；耗时与 token 不受影响。
- Codex 的 4 轮是**顺序迭代**（每轮修一个具体问题），不是随机重复采样，所以第 4 轮的优势里
  混着「我已知该修什么」的信息——它的正确率不受影响，但耗时的改善应当理解为「配置修好后的应有水平」。
- 成本按单一价目估算，未计套餐折价与峰谷价差。

## 9. 复现

```bash
cd research/harness-bench
python make_tasks.py            # 生成 base/ 初始态
python iso_prompts.py           # 生成隔离题面
python setup_cells.py           # 建 C:\hb3\runs\<arm>\<task> 隔离格（dsh/cc）
python setup_round.py codex --root /c/hb5/runs   # Codex 单轮隔离格
python verify_iso.py <task> <cell>   # 判分
python collect_iso.py           # -> telemetry_iso.json
python audit_iso.py             # 越界访问审计（应为 0）
python codex_round.py round4_ids.json   # codex 一轮的命令级分析
python merge_round4.py          # 把该轮折进 telemetry_iso.json
python run_gemini.py            # Gemini CLI 臂（C:\hb6\runs\gcli）-> gemini_round.json
python merge_gemini.py          # 折进 telemetry_iso.json + round_scores.json
python gemini_proxy.py &        # agy 用的改名代理（3490 -> magpie 3425）
python run_agy.py               # Antigravity CLI 臂（C:\hb9\runs\agy）-> agy_round.json
python merge_agy.py             # 折进 telemetry_iso.json + round_scores.json
python make_report.py           # -> report.md + fig-harness.png
```

## 10. 分阶段换 harness：模型固定为 DS V4.1 Flash 的流水线实测

前九节说明：同一个模型上，五个 harness 的正确率一样，差别全在过程（读多少、改几次、话多长、每步多少 token）。
那么自然的下一步是——**别选一个 harness 跑完整个任务，让每个阶段用它最擅长的那一个**。流程由
[spec-superflow](https://www.npmjs.com/package/spec-superflow) 2.1.0 规定（`draft → executing → closing`，
`planned` 路径要 `proposal.md` + `tasks.md`，收尾时必须用真实命令验证过才允许关闭），每个阶段一个独立进程。

### 10.1 阶段 → harness 的映射（依据第 4 节的遥测，不是口味）

| 阶段 | harness | 依据 |
|---|---|---|
| triage（分诊） | dsh | 8 任务工具调用最少（56 次）；分诊是一次模型调用、不用工具，正好是它的形状 |
| spec（写规格） | cc | 写之前读得最多（49 次 Read vs 23–36），规格工作就是读 |
| implement（实现） | codex | 改文件尝试最少（12 次 vs 13–24），配好 catalog 后是原生 `apply_patch` 原子改 |
| verify（验证） | gcli | 单条命令独立执行最便宜（build 类 16.9s、6 次工具） |
| review（审查） | agy | 总耗时最短（170s vs 208–259），且它看不到实现者的推理过程 |

triage 决定跑几条路径：`direct` 只有 triage+implement+verify，`planned` 多出 spec 和 review。
这就是小任务不必付整条流水线代价的闸门。

### 10.2 两个任务、两条臂（全 DSH 作为基线，同一套提示词、同一套 ssf 记账）

| 任务 / 路径 | 臂 | harness 墙钟 | ssf 记账 | 合计 | token | 估算成本 | ssf 结果 | 隐藏用例 |
|---|---|---|---|---|---|---|---|---|
| t3_refactor / direct | 分阶段 | 97.5s | 1.1s | **98.6s** | 155,451 | $0.0118 | verified | 2 分 |
| t3_refactor / direct | 全 DSH | 136.5s | 1.3s | 137.8s | 265,355 | $0.0139 | verified | 2 分 |
| t8_debug / planned | 分阶段 | 238.8s | 4.3s | **243.1s** | 320,247 | $0.0186 | verified | 2 分 |
| t8_debug / planned | 全 DSH | 361.0s | 3.8s | 364.8s | 541,142 | $0.0327 | verified | 2 分 |

分阶段的收益：t3 **−28%** 墙钟 / −41% token，t8 **−33%** 墙钟 / −41% token。两条路径都真跑通了 ssf 的
`workflow complete`（`{"ok":true,"outcome":"verified"}`），隐藏用例都是 2 分，测试文件零篡改。

### 10.3 收益具体来自哪两个阶段

| 阶段 | t8 分阶段 | t8 全 DSH | 差 |
|---|---|---|---|
| triage | dsh 25.0s | dsh 25.2s | 0（同臂） |
| spec | cc 62.7s | dsh 132.3s | **−53%** |
| implement | codex 37.2s | dsh 39.3s | −5% |
| verify | gcli 42.3s | dsh 37.8s | **+12%**（gcli 这一格反而更慢） |
| review | agy 71.6s | dsh 126.4s | **−43%** |

规律很清楚：**收益集中在「读多写少」的阶段**（spec、review），因为那里 DSH 的固定门票（每步 ~5.3 万 token）
和「先读一圈再动」的习惯最吃亏；而「实现」阶段 DSH 本来就不慢，换 codex 只快 5%；
「验证」阶段 gcli 甚至更慢——单条命令的活，DSH 的直接执行并不差。所以**不要无脑全换**，
按阶段的读写比来分。

### 10.4 代价与踩到的硬约束（都会咬人，逐条实测）

- **阶段之间不共享上下文**：每个阶段是新进程、新会话，隐性知识不传递。任何「上一阶段知道但没写下来」的东西，
  必须在 `proposal.md` / `tasks.md` 里，否则下一阶段重来一遍。这也是 t8 的 review 能给出 PASS 的原因——
  计划写得够细，审查者不需要猜。
- **每阶段有冷启动成本**：进程启动 + 题面重读，8–25s 不等；任务越小，流水线开销占比越高。
  t3 这种 3 文件小改，triage 一个人就占了 14s。
- **ssf 的记账有硬格式**：`tasks.md` 每行必须是 `- [ ] **1.1 <交付>**：…`（编号带小数点、唯一、后面跟空格），
  否则 `ssf workflow start` 直接拒；本流水线因此在 spec 之后自动补编号，并把补了几行写进日志。
- **审查收据绑定 HEAD**：`execution review` 之后不能再产生任何 commit，否则
  `workflow complete` 报 `review receipt missing`（收据里的 head 已不是 HEAD）。实现产物必须在记录收据之前提交完。
- **验证命令不能弄脏工作树**：`workflow complete` 只要发现变更目录之外有改动就拒绝关闭；
  `.verify_calls.log`、`__pycache__` 必须进 `.gitignore`，否则永远关不上。
- **`ssf isolate` 需要 PATH 上有 `node`**，否则静默 exit 1、什么都不做（本机 node 不在 PATH，靠
  `C:\Software\ssfpipe\bin\node.exe` 前置解决）。
- **Codex 臂在实测中途撞到套餐额度**：直连 `amr-link.open-design.ai` 时返回
  `402 insufficient_balance ... Coding Plan quota is exhausted`（11-28 13:00 左右，额度 12-01 才重置），
  而同一模型经 magpie 网关仍然可用。所以本节的 codex 臂改走 magpie（`wire_api="responses"`），
  五个 harness 也因此都在同一条网关上，比较更一致。

### 10.5 这批数据的效力边界

只有 2 个任务 × 2 条臂，**每格只跑一次**，而且第 4 节已经显示同一臂同一任务的耗时波动可以到 2 倍。
所以「−30% 墙钟」应当读作**方向性结论**（两个任务同向、token 降幅一致），不是精确系数。
要把它变成可引用的数字，需要每格重复 3–5 次取中位数；本节的贡献是把「分阶段换 harness」从想法
变成了可复现的、通过 ssf 证据门的流水线，并把每个 harness 的接线坑都固化进了 `harness.py`。

### 10.6 复现

```bash
cd research/harness-bench
python harness.py                 # 五个臂各发一次 PING，确认接线正常
python pipeline.py t3_refactor both direct     # -> C:\\ssfpipe\\runs\\t3_refactor-direct-pipeline.json
python pipeline.py t8_debug both planned       # -> C:\\ssfpipe\\runs\\t8_debug-planned-pipeline.json
python pipeline_report.py         # -> 上面两张表 + C:\\ssfpipe\\runs\\pipeline-summary.json
python verify_iso.py <task> C:\\ssfpipe\\runs\\<task>\<cell>   # 隐藏用例判分
```
