# Delivery Radar

> 中文译本。给 agent 构建用的正本是 [RECIPE.md](RECIPE.md)，两者不一致时以英文为准。

Herdr App 的一个侧栏：只把仍需要你关注的 agent 以卡片放在眼前，最新动态排最前。处理完的 agent 由你手动 Settle，沉入底部安静的折叠列表；有新工作就自动回来。参照 [T3 Code](https://github.com/pingdotgg/t3code) 的 Settle 侧栏。

![Delivery Radar](preview.png)

Delivery Radar 基于 [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox)，沿用 [Apache-2.0](LICENSE) 许可证。

## 安装和迁移

1. 将仓库的 `mods/delivery-radar/` 复制到 Herdr 配置目录下的 `mods/`。Windows 原生版和 Windows 开启 WSL 模式时都使用 `%USERPROFILE%\.config\herdr-app`。在 Linux、macOS 或 WSL2 发行版内直接运行 Herdr 时使用 `~/.config/herdr-app`。
2. 将仓库 `keys.json` 的 `global` 条目合并到配置目录的 `keys.json`。`delivery-radar.settle` 在 Windows 和 Linux 上用 `ctrl-shift-s`，在 macOS 上用 `cmd-shift-s`，可收起或取回当前 agent。
3. 在配置目录运行 `herdr-app check mods/delivery-radar`（Windows 可用 `herdr-app.exe`），然后重启 Herdr。

更新时先备份本地修改，再覆盖 `mods/delivery-radar/`。从 `t3-inbox` 迁移时，备份并移走旧的独立版，替换 `t3-inbox.settle` 绑定。若保留原版并行使用，请分配不同的快捷键。终端标签会保留，筛选等本地偏好需重新设置。回滚时移走新版并恢复原目录和按键。

## 单独使用

- 默认停靠在左侧，宽 300。
- 布局给了就用的 props，没给时：`newMenu`（New tab in… 打开这个 mod；否则用自带的 `new-menu`）、`menu`（卡片的右键菜单；否则没有，因为自带的 `menu` 没有 agent 菜单）和 `home`（Settle 当前查看的 agent 后回 Home；否则照 T3 跳到下一张卡片）。
- Settle 和 Snooze 的状态是 agent 自己终端上的标签（`hc label <address> settled=<ms>:<turn>`、`snoozed=<到期 ms>`）：随终端结束，所有 mod 和窗口都读得到。收纳区折叠、筛选和上次看到的状态在 mod 的 `localStorage`；画出来的行以 `delivery-radar.rows` 共享，供布局的按键遍历。
- Herdr T3 标签栏额外做的（它自己按键的取消 Settle `t3-tabs.unsettled`、已 Settle agent 隐藏的完成点），单独使用时没有。
- Windows 原生版以及 Linux、macOS、直接运行 Herdr 的 WSL2 在主目录内用 `fs/promises` 读取图标，用 `readTextFile` 读取页面。可选的 `git rev-parse --show-toplevel` 用于定位仓库，失败时使用当前目录。
- Windows 的 WSL 模式（如发行版中的 `/home/…`）、SSH 及命名的 WSL2 机器在目标环境运行 `sh` 和 `base64`。本地 POSIX 读取主目录外的文件被拒时也尝试此方式。Windows 原生版被拒或工具不可用时显示首字母或文件夹。图标缓存在应用目录的 `cache/t3-icons/`。
- Inbox 在窗格所在的机器上用 `git rev-parse` 和 `git worktree list --porcelain -z` 识别链接工作树。

## 注意

- `hc label` 写入的标签大约 0.65 秒后才出现在 `terminals()`。先把新值记为待定，让行立即移动；写入失败就撤回，并发一条错误 `notify`。慢速远程下，同一个标签的多次写入可能以任意顺序落地：有不止一次在途时保留最后一次意图，全部返回后若标签不符就再写一次。
- `terminals()[].status_ms` 只是 App 启动时的值，仅在 mod 自己看到变化前兜底。
- 记录变化时间时把 `done` 和 `idle` 视为同一状态：查看一个 done 的 agent 会让它变 idle，而查看不算新动态。
- 没有窗格的子 agent 不在 `agents()` 里，要沿 `terminals()` 的 `parent` 找。
- 卡片移走时不会触发指针离开事件：Settle / Un-settle 时清掉悬停状态。
- 悬停样式能作用到文字，作用不到 `svg`；把悬停做成状态，图标和文字才能一起变亮。
- Herdr 只对元素后续的变化做缓动：移动的行要换新 id，先在原位画一次，再放开。
- Herdr 不能用代码滚动普通列表，所以和 T3 不同，当前查看的行不会自动滚到视野内。
- `.tooltip()` 只接受字符串且用外壳自己的样式，所以用 `HoverCard`；它不会翻转，窗口底部的控件要自己向上打开。详情卡片是实色的：T3 的毛玻璃会模糊背后内容，mod 做不到。
- 不做自动 Settle。Settle 从不影响进程。

## 完成标准

- `herdr-app check mods/delivery-radar` 通过。
- 悬停已结束的 agent 出现 `✓ Settle`；点击后一秒内移入 Settled，`hc get <address> --json` 里有 `settled=<ms>:<turn>`。
- 这次 Settle 显示 `Settled 1 agent, Undo` 5 秒；Undo 恢复原样。
- 把工作中的 agent Snooze 1 小时后，它进入 Snoozed；出现权限请求时显示 Needs you，答复后再次隐藏。到点后标 `Woke` 醒来。
- 悬停卡片时，详情在旁边淡入；移到下一张卡片时，立即显示它的详情。
- 给这个 agent 发新提示，它回到卡片区，标签被删掉。
- 悬停已 Settle 的行，点箭头，它回到卡片最上方。
- 已 Settle 超过 10 个时，展开的收纳区显示 10 个和 `Show N more`。
- `agent.next` 按卡片显示顺序依次切换。
