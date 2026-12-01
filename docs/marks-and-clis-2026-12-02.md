# 编排页的图标、悬停与 CLI 台账（2026-12-02）

用户的判断很短：「可用的模型中图标错误，现在都是 x。可用的 cli 中 agy 和 grok 的图标也错了……两个图标榜单不合格，需要做成网站中的效果，需要有鼠标悬浮显示具体信息功能。可用的 Cli 不够……需要像 magpie 一样自动识别 cli 版本并能检测更新。」

三件事分开处理，因为它们的失败原因完全不同。

## 1. 图标：从「首字母方块」到真形状

「可用的模型」那一列全是 `x`，不是绘制失败，而是**标识符取错了**：宿主写出的 provider 名常是 `magpie - anthropic` 这种复合串（网关 + 上游），旧代码只取第一段的首字母画一个方块，于是 `magpie - anthropic`、`magpie - openai`、`magpie-responses - deepseek` 全部落到同一个字母或都落空。`agy` 与 `grok` 同病：`ARM_MARKS` 里没有它们的形状，落到首字母。

现在 `src/dispatch/marks.js` 存真 path：

- harness：DeepSeek 的鲸鱼、Claude 的星芒、Codex 的结、Antigravity 的轨道、Grok 的双斜线 —— 前四个从 `dsh-ccgui` 的客户端 bundle 里抄出（它在这台宿主上渲染正确，是现成的地面真值）。
- 供应商：OpenAI、Anthropic、Google Gemini、Qwen、Mistral、OpenCode、Pi、Kimi、OMP、CodeBuddy 用 simple-icons 的 path 补齐。
- 解析顺序是 **arm → provider 子串 → slug 前缀**。子串匹配是必要的：`providerMark('magpie - anthropic')` 要给出星芒，而不是因为全等失败画方块。

**抄形状而不是链接文件**：客户端 bundle 只能 `require('react')`，去读另一个插件的 `lib/client.js` 会在安装形态变化时静默失败；把 path 常量放进我们自己的模块，图标不会因为别人升级而消失。

## 2. 榜单：悬停要回答「这个点是谁」

网站上的散点能悬停看明细，我们第一版只有原生 `<title>`（悬一秒才出现、只有一行、不能上色）。现在每个点是 `<g class="dsh-loom-dot">`：

- `circle.dsh-loom-hit` 在 hover 时 `r` 从 4.6 长到 7（`transition: r 120ms`）；
- 一个 176×62 的浮层，四行：名称、该榜的指标值、当前横轴的值、「本机：`<slug>`」或「本机没有」；
- 浮层位置按点的位置翻转（靠近顶边时向下、靠近右边时向左收），不会画到 `viewBox` 外；
- 原生 `<title>` 保留，键盘用户仍拿得到内容。

`tests/self58/the-page-draws-both-boards.test.mjs` 仍绿，因为浮层里保留了 `本机：` 这段文本。

## 3. CLI 台账：发现、版本、更新

「可用的 CLI 不够」是对的：旧列表只有我们路由用的四个 arm，而 ccgui 装的那七个（kimi、gemini、opencode、codebuddy、pi、omp，加上 claude/codex/antigravity/grok）大部分在这台机器上没装 —— 但「没装」必须是**查出来**的，不能靠列表里没有就假装不存在。

`src/dispatch/clis.js` 做四件事：

1. **发现**：`PATH` 之外还查 npm 与 bun 的 shim 目录（Windows 上 `npm -g` 装的东西经常不在 `PATH` 里）；扩展名按 Windows 真正会执行的顺序（`.exe`→`.cmd`→`.bat`→`.com`→无扩展）；`antigravity` 用 `LOOM_AGY_CLI` 覆盖（它不在任何常规目录）。
2. **版本**：跑 `--version`，8 秒超时 kill；`parseVersion` 取第一个点分数字。
3. **更新**：读 `registry.npmjs.org/<pkg>/latest`，按数字段比较（`1.19.6 < 1.19.10`）。**只有确认 npm 包名就是该 CLI 时才填 `pkg`** —— `grok`、`omp` 在 npm 上是别的东西，填了会把别人的最新版当成你的可更新项。
4. **落盘**：`~/.dsh/clis.json`，面板只读缓存，六小时后标 `stale`。

扫描是独立动作（`action:'clis'`），请求里**不 await**：十一次 `--version` 塞进一次面板请求会把「编排」页挂住，这正是图表已经在用的规则。

### 这轮踩到的两个真缺陷

- **`parseVersion` 的 `\b` 错位**：`/\b(\d+\.\d+(?:\.\d+)?)\b/` 对 `v1.19.0` 匹配出 `19.0`，因为 `v` 与 `1` 之间没有词边界。改成不带前导 `\b`，并把 `claude 2.1.332 (Claude Code)` 写进规格。
- **没有 loom home 的调用方会崩**：`clisCachePath(undefined)` 把 `null` 交给 `path.join`，`panelState` 在测试里手工构造 view 时抛 `The "path" argument must be of type string`，连带五个「面板能读到 X」的规格一起红。现在没有 home 就答「过期、空、`no loom home`」，与「没有缓存」同形。

## 本机实际结果

`claude` 2.1.332（npm 最新 2.1.333 → 可更新）、`codex` 0.172.0（最新）、`dsh` 内置；`antigravity`/`grok`/`kimi`/`gemini`/`opencode`/`codebuddy`/`pi`/`omp` 未找到，其中能确定 npm 包名的照常给出最新版，其余留空。

## 没有做到

- 图标 path 是复制来的，不是运行时共享；上游改图形时我们要手动跟。
- 「可更新」只对 npm 上的包成立；antigravity 之类的桌面应用没有可查的版本源。
- 悬停效果只在微型渲染器里验过（浮层文字、翻转逻辑、无 `undefined`），没有真浏览器截图。
- 未安装的 CLI 只显示「未安装」，不会替用户安装 —— 安装是另一个决定。
