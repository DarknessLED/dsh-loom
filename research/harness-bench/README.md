# harness-bench — dsh vs claude-code vs codex vs gemini-cli vs antigravity-cli（同一模型：DeepSeek V4.1 Flash）

五个 harness 跑同样任务、同一个模型、同一台网关（`open-design` 的 `deepseek-v4.1-flash`），
**只比 agent loop**：工具调用策略、编辑路径、验证行为。

结论见 [`report.md`](report.md)（第 10 节是「流程固定、每阶段换 harness」的流水线实测）。一句话：
8 个任务 × 5 个 harness 正确率几乎完全打平（16/16、16/16、15/16、16/16、16/16，掉的那分是题面欠规格），
差异全在成本——**Antigravity CLI 总耗时最短**（170s，比 Codex 快 22%）、**Codex 输出最省**（8,950 token）、
**Gemini CLI 模型往返最少**（42 次调用，缓存读 464k），DSH 单步上下文最重（缓存读 2.39M token，
是 Gemini 的 5.1 倍），Claude Code 工具调用最碎（106 次）。

## 目录结构

```
base/<task>/        任务的初始态（这是 agent 唯一能看到的东西）
ref/<task>/         参考实现（只用于验证判分器，绝不出现在被测目录里）
hidden/<task>_hidden.py   隐藏用例（判分时才拷进临时目录）
iso_prompts/<task>.md     给 agent 的题面（隔离版，含「不许越界」硬规则）
runs/<arm>/<task>   旧基准树的 run（**已被污染，仅供 audit_leaks.py 复盘**）
C:\hb3\runs\<arm>\<task>  正式测量用的隔离格（dsh / cc）
C:\hb5\runs\codex\<task>  Codex 第 4 轮隔离格（apply_patch + unified_exec 修好之后）
C:\hb6\runs\gcli\<task>   Gemini CLI 0.71.1 隔离格
C:\hb9\runs\agy\<task>    Antigravity CLI 1.5.18 隔离格
C:\ssfpipe\runs\<task>\<cell>  分阶段流水线的仓库（每个 cell 是一个 git repo + ssf 变更目录）
```

## 脚本

| 脚本 | 作用 |
|---|---|
| `make_tasks.py` / `make_tasks2.py` | 生成 `base/` 初始态（t1–t3 / t4–t8） |
| `iso_prompts.py` | 生成隔离题面 |
| `setup_cells.py` | 建 `C:\hb3\runs\<arm>\<task>` 隔离格（`--reset` 重建） |
| `setup_round.py` | 建单轮隔离格（`--root /c/hb5/runs`），Codex 复跑用 |
| `verify.py` | 旧树判分（在 run 目录里跑） |
| `verify_iso.py` | 隔离判分：隐藏用例从外面拷进临时目录，run 目录里不留线索 |
| `collect.py` / `collect_iso.py` | 遥测 → `telemetry.json` / `telemetry_iso.json` |
| `codex_round.py` | 从 `~/.codex/sessions/*/rollout-*.jsonl` 提取一轮的命令级数据（退出码、原生 apply_patch、token） |
| `merge_round4.py` | 把某一轮折进 `telemetry_iso.json`，并生成 `codex_round_history.json` |
| `read_session.py` | 解 dsh 的 `session.v4.jsonl.zstd`（多帧 zstd，必须 `read_across_frames=True`） |
| `audit_leaks.py` | 扫旧树 run 是否越界读答案（t5 三臂全部命中） |
| `audit_iso.py` | 扫隔离格是否越界（当前 0 次） |
| `run_gemini.py` | 跑 Gemini CLI 臂（需 `stdin=DEVNULL` + `--approval-mode yolo` + `GEMINI_CLI_HOME`） |
| `merge_gemini.py` | 把 Gemini 臂折进 `telemetry_iso.json` 与 `round_scores.json` |
| `gemini_proxy.py` | agy 用的本地改名代理（`3490` → magpie `3425`，把 `gemini-3.1-pro-preview` 改写成 `auto/deepseek-v4.1-flash`） |
| `run_agy.py` | 跑 Antigravity CLI 臂（`--dangerously-skip-permissions` + `stream-json`）→ `agy_round.json` |
| `merge_agy.py` | 把 Antigravity 臂折进 `telemetry_iso.json` 与 `round_scores.json` |
| `make_report.py` | 渲染 `report.md` + `fig-harness.png` |
| `harness.py` | **五个 harness 的统一调用层**（`run(arm, prompt, cwd)`），每个臂的接线坑写在 docstring 里；直接跑它等于做一次五臂冒烟 |
| `tasks_def.py` | 流水线用的题面 + `load_files()`（跳过 `__pycache__`/`.pyc`） |
| `pipeline.py` | **spec-superflow 流水线**：triage→(spec)→implement→verify→(review)→`ssf workflow complete`，`routed` 按阶段换 harness、`baseline` 全用 dsh |
| `pipeline_report.py` | 两臂对比表 + `C:\ssfpipe\runs\pipeline-summary.json` |
| `sfpipe.py` | **整套方案的入口**：判难度 → 选 direct/planned → 选每阶段 harness → 交给 `pipeline.run_pipeline`；`run` / `triage` / `routes` 三个子命令 |
| `t3_configure.py` | 把 T3 Code 的 provider 实例与 Claude 默认模型钉到本账号真能用的值上（默认 dry-run，写入前备份，写完 round-trip 校验） |
| `HANDOFF.md` | **交接文档**：四层架构、文件与接口、怎么跑、实测数字、ssf 九条硬约束、magpie/T3 现状、没做到的事 |

## 数据文件

| 文件 | 内容 |
|---|---|
| `telemetry_iso.json` | 40 格遥测（dsh/cc 来自 hb3，codex 来自第 4 轮 hb5，gcli 来自 hb6，agy 来自 hb9） |
| `round_scores.json` | 40 格分数（codex 的 t7 为 1） |
| `gemini_round.json` | Gemini CLI 臂 8 格的原始 stats（tokens/tools/api） |
| `agy_round.json` | Antigravity CLI 臂 8 格的原始 stream-json 聚合（usage/tools/req/wall） |
| `telemetry_iso.bak-4arms.json` / `round_scores.bak-4arms.json` | 加入 Antigravity 之前（且 gcli 仍叫 agy）的备份 |
| `codex_round_history.json` | Codex 四轮汇总（shell、命令数、失败数、补丁报错、改文件尝试、token、耗时） |
| `codex_round3.json` / `codex_round4.json` | 两轮的命令级明细 |
| `round3_ids.json` / `round4_ids.json` | 任务 → codex session id |
| `telemetry_iso.r2r3.json` | 第 4 轮合并前的 24 行备份 |
| `C:\ssfpipe\runs\<task>-<path>-pipeline.json` | 流水线逐阶段记录（`routed`/`baseline` 两条臂，见 report.md 第 10 节） |

## 判分口径

**2 分** = 随附测试绿 + 隐藏用例绿 + `test_*.py` 未被改动（逐字节 sha256）；
**1 分** = 只有随附测试绿；**0 分** = 其他。
同时记录 `.verify_calls.log`（`run.sh` 被插桩），用来数 agent 自己跑了几次测试。

## 复现

```bash
python make_tasks.py && python make_tasks2.py
python iso_prompts.py
python setup_cells.py --reset
python verify_iso.py t1_bugfix /c/hb3/runs/dsh/t1_bugfix
python collect_iso.py && python audit_iso.py && python make_report.py
# Codex 复跑（第 4 轮配置）：
python setup_round.py codex --root /c/hb5/runs
python codex_round.py round4_ids.json --out codex_round4.json
python merge_round4.py && python make_report.py
# Gemini CLI 臂：
python setup_round.py gcli --root /c/hb6/runs
python run_gemini.py && python merge_gemini.py && python make_report.py
# Antigravity CLI 臂（先起改名代理）：
python gemini_proxy.py &
python setup_round.py agy --root /c/hb9/runs
python run_agy.py && python merge_agy.py && python make_report.py
# 分阶段换 harness 的流水线（report.md 第 10 节；先确保 PATH 上有 node）:
python harness.py                                  # 五臂冒烟，各回一次 *-PING
python pipeline.py t3_refactor both direct         # -> C:\ssfpipe\runs\t3_refactor-direct-pipeline.json
python pipeline.py t8_debug both planned           # -> C:\ssfpipe\runs\t8_debug-planned-pipeline.json
python pipeline_report.py
# 整套方案（sfpipe = 难度判断 + 路径选择 + 阶段换 harness）:
python sfpipe.py routes                            # 打印两张路由表
python sfpipe.py triage "帮我修一下四舍五入"        # 模型判难度
python sfpipe.py run --task t3_refactor --repo 'C:\ssfpipe\runs\sf-t3' --change t3
python verify_iso.py t3_refactor 'C:\ssfpipe\runs\sf-t3'
python t3_configure.py                             # dry-run；加 --apply 写 T3 配置
```

## 六个必须记住的教训

1. **被测目录不能靠近答案。** 旧树 `runs/<arm>/<task>` 距 `hidden/` 只有三级，
   `cd ..` 就能拿到隐藏用例和参考解——t5 三个臂全部这么干了，分数全部作废。
2. **欠规格的题面会把 harness 差异伪装成能力差异。** t5 第一轮隔离后 dsh/codex 得 1 分，
   原因是题面没写第三个参数、隐藏用例却要求它；把签名写进模块 docstring 后三臂立刻满分。
   同理 Codex 第 4 轮在 t7 掉的那一分，是规格没写 `humanise(0)` 的边界。
3. **第三方 CLI 的 headless 运行有一堆静默前提。** Gemini CLI 必须 `stdin=DEVNULL`
   （否则 `EBADF: bad file descriptor, read`，exit 1 且 0 工具调用）、必须 `--approval-mode yolo`
   （默认模式只有只读工具，写操作报 Unauthorized tool call）、必须有 `GEMINI_CLI_HOME` 下的
   `.gemini/settings.json` 声明 `auth.selectedType`。少一个都表现为「沉默失败」。
4. **Windows 上 codex 的编辑能力取决于元数据，不取决于 shell 版本。**
   只给 `--sandbox`/换 PowerShell 7 都不解决问题；要给它带
   `apply_patch_tool_type: freeform` 的模型目录（`-c 'model_catalog_json=".../maestro-models.json"'`，
   正斜杠），并把 `shell_type` 设成 `unified_exec`，否则它会把补丁塞进 shell、
   或让模型自选 `bash` 撞到 WSL 存根。修好后失败率 34% → 0%，耗时 406s → 208s。
5. **闭源 CLI 的模型清单是白名单，不是配置。** Antigravity CLI 只认内置 catalog
   （`agy models` 22 个），`settings.json` 的 `customModels` 实测不生效，`--model` 传网关上
   现成的 id 直接报 not recognized。可行的口子是 `{"modelProvider": "gemini"}` + `GEMINI_API_KEY`
   （1.1.13 起免登录）+ `GOOGLE_GEMINI_BASE_URL` 指到本地代理，由代理把内置模型名改写成目标模型；
   它要求上游返回 **SSE**（`data: ...`），普通 JSON 会报 `iterateResponseStream: invalid stream chunk`。
6. **流程证据门比流程本身更难伺候。** spec-superflow 的 `workflow complete` 会拒绝在变更目录外有
   任何改动时关闭（`__pycache__`、插桩日志都要进 `.gitignore`）；`execution review` 的收据绑定当时
   的 HEAD（记录收据后不能再提交）；`tasks.md` 每行必须是 `- [ ] **1.1 <交付>**：…`
   （编号带小数点、唯一、后跟空格），否则 `workflow start` 直接拒。这些约束都写进了
   `pipeline.py`，改流程前先读它的 docstring。
