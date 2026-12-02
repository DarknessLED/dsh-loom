# Auto 审计：2026-12-02

用户这一天说「我现在开了 auto，检查一下流程、策略以及各部分代码」，随后贴了一条
503。这一份是那次审计的记录：Auto 实际是什么状态、那条 503 是不是我们的、以及
四处「页面说的事和回合做的事不是一件事」的地方。

## 1. Auto 在那一刻是关的

三份状态文件放在一起才看得出来：

| 文件 | 值 |
| --- | --- |
| `~/.dsh/loom/settings.json` | `{"plan":false,"dispatch":false,"why":"human:panel","reason":"model menu"}` |
| `~/.dsh/loom/switch.json` | `{"enabled":false}`（RSI 关） |
| `~/.dsh/loom/auto.json` | 16 个允许模型、四 arm、`at` 19:01:45 |

`settings.jsonl` 的最后一条是 `12-02 19:13:17 model menu {"dispatch": false}` ——
**那次点击送出的是 `false`**。上一次真正为 `true` 是 11-30 22:25:30，四秒后 RSI 被
关掉。也就是说：页面从 11-30 起一直显示「开」，而服务端从 11-30 起就是「关」，
用户 12-02 点了一下，实际是把一个已经关着的东西又关了一次。

为什么页面会陈旧十六个小时：`MenuSwitches` 与 `AutoView` 只在挂载时读一次，之后
`setInterval(read, 10000)`；标签页隐藏时浏览器会节流定时器，于是回到页面时它拿的
还是离开那一刻的答案。

## 2. 那条 503 不是 RSI 的

原文 `503 "acp-proxy failure: connect-refused 127.0.0.1:3425 (circuit open, next probe +44s)"`
里的两个模板都在 `~/.dsh/profiles/desktop/node_modules/billion-context/dist/index.js`
里（`acp-proxy failure: ${cause}`、`circuit open, next probe +${…}`），是上下文插件
自己的 ACP 代理在熔断，不是循环、也不是 magpie。

反证三条：

1. `127.0.0.1:3425` 有监听（`magpie.exe` pid 12080）；
2. `GET /v1/models` → 200，列表里就有 `group/smart-split`；
3. `POST /v1/chat/completions`（`auto/deepseek-v4.1-flash`）→ `GW-OK`。

`~/.dsh/loom/campaigns` 的 195 个战役里，`grep "connect-refused 127.0.0.1:3425"`
命中 0 次 —— 循环从来没有记录过这条错。

## 3. 四处「页面说的不是回合做的」

1. **执行权限在页面上不可达。** `armExecution` 只有两个来源：install 默认（`off`）
   与 campaign policy；`client/index.js` 里只有一句文案提到它，没有开关。于是一个
   只看页面的操作者永远无法让 `codex` 真的接过一个阶段。
2. **面板报告的执行态读的是原始 config。** `dispatch.armExecution` 取
   `config.session.dispatch.armExecution`，绕过了 Auto 的偏好折叠 —— 操作者刚在
   页面上打开执行，面板还会说「关」。
3. **计划会点名没装的 harness。** `harnessFor` 只查「页面允不允许」，不查「这台机器
   能不能起」。`agy` 的二进制在盘上（`C:\Software\agy\antigravity.exe`），但
   `cliRoute('agy')` 没有候选路径，报 `no agy CLI on this machine: set LOOM_AGY_CLI`。
   计划若点名它，尝试记录会写 `harness: 'agy'`，而真正干活的是 dsh 自己的子 agent。
4. **页面可以陈旧十六小时**（见第 1 节）。

## 4. 改了什么

- `src/dispatch/auto-settings.js`：`execution` 成为第四个偏好（`off` / `execute`），
  `null` 表示「这次没说」，所以不会把 install 级的 `execute` 悄悄改回 `off`。
- `src/panel/api.js`：`action: 'execution'`；`saved.execution`；`dispatch.armExecution`
  改读 `auto.config`。
- `src/dispatch/stage-plan.js` + `src/runtime/round.js`：回合把「这台机器能起的
  harness」写进 `config.session.dispatch.routable`，`harnessFor` 对「允许但没装」的
  harness 回退到 `dsh` 并在 `harnessNote` 里说明原因。
- `client/index.js`：头部加「执行」开关（与 Auto、RSI 并列），状态行写「执行 开/关」；
  两个组件在 `visibilitychange` / `focus` 时重读一次。
- 规格：`tests/self58/an-execution-switch-that-reaches-the-round.test.mjs`（9 条）。

## 5. 这一轮没有改、但审计里点了名的

- **`planSource` 两边读的地方不同**：面板读 `config.session.dispatch.planSource`，回合读
  `policy.planSource`（默认 `'static'`）。页面可以显示「规划 spec-superflow」而某一轮
  实际用的是静态表，或反过来。
- **允许模型列表里有已经死掉的 slug**：`opencode-go/hungerg-free` 探针回
  `410 … Model hungerg-free has been deprecated. Use step-5 instead.`，
  `auto/claude-haiku-5-5` 回 `403 OpenCode Go: Model access is disabled`。`modelChoiceFor`
  只按列表过滤，没有「这个 slug 现在还能不能用」的概念。
- **`difficultyOf` 只是标签**：注释里写着「nothing in the loop branches on it yet」，
  它不是调度输入。用户要的「按难度分配」目前只到「角色数当代理」这一层。

## 6. 怎么复核

```bash
node tests/self58/an-execution-switch-that-reaches-the-round.test.mjs
node -e "import('./src/dispatch/auto-settings.js').then(m => console.log(m.readAutoSettings('C:/Users/Darkness/.dsh')))"
node -e "import('./src/dispatch/arms.js').then(m => console.log(m.cliRoute('agy', { home: 'C:/Users/Darkness' })))"
```

第一条应当 9/9；第二条应当打出 `execution` 键；第三条应当打出
`{ routable: false, reason: 'no agy CLI on this machine: set LOOM_AGY_CLI' }`。

## 7. 补记：两个开关各自是什么（用户 m27767）

用户问「为啥必须要都开开，那这样的话设置俩单独的按钮还有啥意义」。答案是不必都开，
代码里它们本来就是独立的，错的是**报告**：

| 开关 | 它管什么 | 关掉之后 |
| --- | --- | --- |
| RSI | 调度器：要不要自己派发回合 | 后台不再起轮；`rsi_run` 仍可花掉一轮 |
| Auto | 计划：一轮里每个阶段交给哪个 harness / 模型 | 回合仍跑，但全部由本循环自己的子 agent 做 |

所以四种组合都合法：

- 只开 RSI：循环继续迭代，但只用 DSH 自己的子 agent（这是 11-25 之前的行为）。
- 只开 Auto：没有后台派发，但一次 `rsi_run` 或聊天里发起的一轮，会按页面上的 harness/模型表执行。
- 两个都开：后台自动迭代，每一轮都按表分阶段换 harness 与模型。
- 两个都关：什么都不发生，账本保持原样。

之前读起来像「必须都开」的原因有两处，都已修：

1. `rsi_control` 的返回值只有 `runtime.enabled()` 一个布尔；现在返回
   `switches: { rsi, auto, autoDefault }`，两个都在。
2. 每轮请求都会带的 prompt 简报只写 `RSI loop is OFF — nothing is dispatched`；
   现在同时在后面写 Auto 的状态（`Auto is ON: …` / `Auto is OFF: …`），并点名
   `rsi_run` 是「调度器关着也能花掉一轮」的那条路。

规格：`tests/self58/the-two-switches-are-independent.test.mjs`（5 条，四种组合各说一遍）。

## 8. 第三维：思考强度（用户 m27848）

用户要求检查「auto 的任务规划、角色分配、harness 模型思考强度的动态组合策略以及代码」。
读完 `src/dispatch/stage-plan.js` 与 `src/dispatch/arms.js` 之后，结论是：**规划、角色
分配、harness 与模型这四件都在，第五件「思考强度」当时根本不存在** —— `dispatchPlan`
只返回 `{stage, harness, model, modelGroup, modelFallbacks, execute, …}`，
`armInvocation` 的签名里也没有 effort 参数。页面上的「路由表」因此只说了两维。

现在补上了第三维，位置与形状如下：

| 层 | 变化 |
| --- | --- |
| `src/dispatch/stage-plan.js` | `THINKING_LEVELS = ['low','medium','high','max']`；`THINKING_BY_STAGE`（triage low、spec medium、implement high、verify medium、review high）；`normalizeEffort()`；`thinkingFor(stage, config)` 返回 `{thinking, why}`，安装的 `session.dispatch.efforts.<stage>` 优先、非法值忽略并回落到阶段默认；`dispatchPlan` 与 `routingTable` 都带 `thinking` / `thinkingWhy` |
| `src/core/config.js` | `session.dispatch.efforts` 默认表（与上表同值） |
| `src/dispatch/arms.js` | `armInvocation({…, effort})`：cc 追加 `--effort <level>`（cc 接受 low/medium/high/xhigh/max），codex 追加 `-c model_reasoning_effort=<level>`（codex 接受 minimal/low/medium/high/xhigh，`max` 译成 `xhigh`）；agy/grok/gcli 不收，argv 逐字节不变 |
| `src/dispatch/session.js` | `delegate` 与 `run` 透传 `thinking`，`armNote` 与 `armRan` 记录它 |
| `src/runtime/round.js` | 把 `stagePlan.thinking` 传给 dispatcher，并在 attempt 记录 `thinking`、`thinkingWhy`、`modelGroup` |
| `src/panel/api.js` | `dispatch.roleModels[stage].thinking`、`auto.roles[].thinking` |
| `client/index.js` | 状态栏弹层的「阶段 → harness · 模型组 · 思考强度」表；`编排` 页角色行多一个「思考 high」胶囊 |

两条实测的 flag 证据（不是猜的）：

- `claude --effort bogus` 回 `Valid values: low, medium, high, xhigh, max`。
- codex 二进制里存在 `model_reasoning_effort` 配置键，且接受 `minimal` 与 `xhigh`。

规格：`tests/self58/the-plan-asks-for-a-thinking-level.test.mjs`（7 条：五阶段都有默认、
安装可单角色覆盖、非法值不被透传、计划与路由表都带、cc 的 `--effort max`、codex 的
`model_reasoning_effort=xhigh`、agy/grok 的 argv 不变）。

**实机一轮（`auto-live2`，RSI 与 Auto 都开着的状态下由 ticker 派发）**：`implement`
阶段（`stageFrom: taskKind`）→ harness `codex` → 模型 `auto/deepseek-v4.1-flash`，
`armRan: {transport:'cli', status:'completed', wallMs:28337, billing:'unmetered'}`，
补丁 308 字节落到 worktree，verifier `red-to-green` 后晋升。这一轮跑的是**加思考强度
之前**已加载的代码，所以记录里没有 `thinking`；补完并重载之后需要再跑一轮，专门证明
第三个字段真的落到 attempt 上、并且出现在 argv 里 —— 见下一节。

## 9. 第三维的实机证据（`auto-live3`）

重载之后（`apply.log` 最新 `apply:done`），用同样的方法又起了一轮 `auto-live3`
（工作区 `C:/Projects/RSI-live/auto-live3`，1 任务、1 轮、1 候选，RSI 与 Auto 都开着，
`armExecution: 'execute'`）。这一轮的 attempt 记录：

```json
{
  "stage": "implement", "stageFrom": "taskKind",
  "harness": "codex", "armTarget": "codex",
  "modelTarget": "auto/deepseek-v4.1-flash", "modelGroup": "premium",
  "thinking": "high", "thinkingWhy": "implement defaults to high effort",
  "armRan": { "arm": "codex", "transport": "cli", "status": "completed",
              "model": "auto/deepseek-v4.1-flash", "thinking": "high",
              "wallMs": 47584, "billing": "unmetered" }
}
```

round 1 `promoted`、`score 1`、`red-to-green`、补丁 308 字节、花费 $0.000356。也就是说
「规划 → 角色 → harness → 模型 → 思考强度」五件事在同一条记录里都能读到，而不是散在
三处。

两条 argv 的直连探针（不走回合，只证明旗标被真的接受）：

| 探针 | 结果 |
| --- | --- |
| codex + `-c model_reasoning_effort=high` | `EFFORT-OK`，6423 ms，exit 0 |
| cc + `--effort medium`（`auto/deepseek-v4.1-flash`） | `CC-EFFORT-OK`，6604 ms，exit 0 |
| cc + `--effort medium`（`group/smart-split`） | `CC-EFFORT-OK`，6279 ms，exit 0 |

cc 用 `auto/gpt-6-luna` 时回的是上游 400（`Open Design` 侧拒绝），与 effort 无关；同一
argv 换一个模型就通，所以这不是旗标的问题。

## 10. 这一轮仍然没做到、也不打算假装做到的

1. **思考强度是此前的默认表，不是测量**。harness 那一列有 8 任务 × 5 harness 的数；
   思考强度这一列没有对应实验，「implement 用 high」的理由是判断，不是数据。
2. **`max` 在 codex 上是 `xhigh`**，这是映射而不是 codex 真的有一个叫 max 的档；如果
   以后 codex 改了枚举，这里要么报错要么被忽略，规格钉的是当下的映射。
3. **agy / grok / gcli 不接收级别**。它们的 argv 与加这维之前逐字节相同，所以对一个
   只有这三个 harness 的安装，第三维只记录不生效。
4. **规划腿仍然会超时**：`auto-live2` 与 `auto-live3` 的 `planMs` 分别是 180726 与
   180599（上限 180000），`planUsable: false`。回合照常跑完并晋升，但「spec 阶段先规划」
   在这一台机器上实际上没有产出可用计划，这是下一个该查的东西，不是这一节的结论。
