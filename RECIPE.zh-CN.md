# Delivery Radar

> 中文译本。给 agent 构建用的正本是 [RECIPE.md](RECIPE.md)，两者不一致时以英文为准。

Delivery Radar 是 Herdr App 的侧栏，设计参考了 [T3 Code](https://github.com/pingdotgg/t3code) 的 Settle 侧栏。

## Overview（概览）和 Delivery（交付）

使用搜索框下方的标签页，或运行 `delivery-radar.overview` 和 `delivery-radar.delivery` 切换视图。侧栏会记住所选视图。已配置的主机出现主机错误或需处理的诊断时，**Delivery** 标签会显示 `⚠` 问题数量。在任一视图中都可以搜索 agent，清空搜索即可返回。Undo 显示在视图底部或布局的页脚中。

**Overview** 将 agent 和交付列车放在同一个滚动列表中。状态栏显示需要处理的 agent 数、工作中的 agent 数、运行中的列车数和 Intake 总数。侧栏高度低于 240 个逻辑像素时，状态栏会隐藏。

**Needs you（需要你处理）** 排在最前。等待处理、终端报错或下级 agent 受阻的 agent 都在这里，等待最久的排在最前，等待时间相同时按地址排序。每个 agent 只出现一次。即使正在稍后提醒或仍有旧的 Settle 标签，受阻的置顶 agent 也会显示在这里，并保留置顶标记。

**Trains（列车）** 以带边框和首字母徽标的卡片显示运行中、被搁置或崩溃的列车，以及预算已暂停的项目（**Trains in Overview** 设为 **All projects** 时显示所有项目）。每张紧凑卡片依次显示项目标题、该项目存在需处理诊断时的内联 `⚠` 提示行、包含 **Now**、**Next**、**Later** 和 **Intake**（含暗色 **Intake 0**）的四栏进度行，以及在存在活动波次数据或预算数据时合成单行显示的 **Wave** 与 **Spend** 尾行。点击 **Trains** 标题上的 `⚠` 计数或未关联终端的列车卡片会打开 **Delivery**。接下来是按共享顺序排列的 **Pinned（置顶）**，然后是 **Done（已完成）**，最近的回复、未读的完成消息和刚返回的 agent 排在前面。以上区域始终展开。**Working（工作中）**、**Idle（空闲）**、**Snoozed（稍后提醒）** 和 **Settled（已收纳）** 显示数量，默认折叠，各自记住开合状态。Working 和 Idle 使用淡色单行。即使折叠，当前聚焦的行仍然可见。搜索和 `agent.next` 都包括所选空间中折叠的 agent。

悬停或用键盘选择 **Pin（置顶）** 或 **Unpin（取消置顶）**，不会打开 agent。在 Pinned 内拖动可以排序。置顶会唤醒 agent。Snooze 保留置顶，唤醒后回到 Pinned。Settle 会取消置顶并结束 Snooze。Undo 恢复原有置顶位置，同时保留后来置顶的 agent。

到期时显示 **Woke**。通过按钮、划选或拖动主动唤醒未置顶的 agent，或执行 Un-settle 后，即使 Idle 折叠，该 agent 也会回到 Done。重新加载后仍会保留，直到查看、再次收纳或开始新工作。如果操作时已在查看该 agent，则在焦点离开、开始新工作或再次收纳时清除返回标记。

共享列表 `t3.pins` 决定置顶成员和顺序。运行中的终端使用 `herdr.pinned=1` 保存置顶状态。启动后，每台机器的终端首次出现时，只导入一次遗漏的置顶项。之后共享列表的变更会同步到标签。置顶标签写入被拒绝时静默回滚。

![Delivery Radar](preview.png)

Delivery Radar 基于 [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox)，沿用 [Apache-2.0](LICENSE) 许可证。改动见 [NOTICE](NOTICE)。

## 折叠侧栏与命令面板

宽度低于 160 个逻辑像素时，侧栏显示图标和数量。点击 **Needs you** 或 **Working** 可定位到该组的第一个 agent。配置搜索目录后，点击 **Trains** 或 **Intake** 可进入 **Delivery**。零值和未知值（—）不可点击，带 + 的正数表示已知下限。可撤销时会出现 **Undo**。点击有效按钮会恢复上次展开的宽度，首次默认为 300 像素。键盘从第一个按钮开始，展开后焦点转到 Search。折叠时仍可使用 `agent.next` 和 Settle。

在命令面板搜索 **Delivery Radar: Overview**、**Delivery Radar: Delivery**、**Delivery Radar: Settings** 或 **Delivery Radar: Refresh**。前两项会记住所选视图，侧栏保持折叠，手动展开后即可查看。这四项没有默认快捷键。可在 `keys.json` 的 `global` 中自行添加未占用的组合，例如 `"ctrl-alt-o": "delivery-radar.overview"`。其余命令为 `delivery-radar.delivery`、`delivery-radar.settings` 和 `delivery-radar.refresh`。

## 配置交付知识库

在每台需要监控的主机上安装 `delivery-wiki`。点击齿轮或 **Set up delivery** 配置本机。配置远程主机时，打开 **Delivery**，点击对应主机名旁的 **Settings**。看板和设置表单各自占满可滚动区域。在 **Search path** 添加一个或多个搜索目录，然后选择 **Save and refresh**。**Search filter** 默认为 `*-delivery-wiki`，**Search depth** 默认为 3（范围 0–64）。深度为 0 时只检查根目录本身。移除全部根目录即可停止轮询该主机。

请使用目标主机上的路径。本机支持文件夹选择器时可用 **Browse**，远程路径请直接输入。在 Windows + WSL 模式下，请直接输入发行版内的路径。由于 Windows 文件夹选择器会返回 Windows 路径，此时会隐藏选择器。如果直接运行命令失败或出现 **CLI not found**，请在 **CLI tool**（`cliPath`）中指定该主机上的可执行文件。Windows 上通过 npm 安装时，可填写 `delivery-wiki.cmd` 或其完整路径。自定义安装可填写完整路径，无需添加 shell 参数。

展开双行知识库标题即可查看带边框和首字母徽标的项目卡片；折叠知识库会干净地收起内部卡片，同时在标题第二行保留项目数量、**Intake** 总数和需处理的 `⚠` 问题数。主机错误会映射为安全的标准化提示，与未匹配的知识库诊断、知识库级告警和合并空闲提示（超过 3 个未初始化的空闲项目会合并为一条暗色说明，不计入 `⚠` 问题徽章）一起内联显示。每张项目卡片顶部优先展示 **Briefs**，包含 **Now、Next、Later、Parked** 计数格、存在正数时按比例绘制的管线条以及精简 **Intake** 标签（四项均为 0 时合并为 **Intake 0**）。**Intake** 汇总新到、待处理、暂挂和待处理笔记，知识库总数涵盖所有项目。普通数字（包括 0）表示准确数量，**4+** 表示已知至少有 4 项，**—** 表示数量未知或数据不完整且已知小计为零。需处理的项目诊断直接显示在标题下方，常规说明（如 **Other bus target**，表示总线消息由另一项目接收、本项目的待处理笔记仍计入总数）或未合并的空闲说明显示在底部，无需悬停即可阅读。

当列车带有波次编号、截止时间或活动生命周期状态（`running`、`held`、`crashed`、`ready` 或 `ended`）时，会以紧凑单行和 3px 细进度条显示当前 **Wave**、剩余波次（例如 `7 of 10 left`，已知剩余比例低于 20% 时警示）以及按本地时钟估算的 **Time left**（或 **No wall limit**）；空闲且无波次数据的项目省略该区域。时钟偏差会影响 **Time left**，倒计时归零不会停止列车。

存在预算数据时，卡片底部仅显示一行静默 **Spend** 摘要，列出滚动 **Day** 和 **Week** 的美元用量（设有上限时显示 `/ $cap`；未设金额上限时运行次数仍可能受限），仅在触发预算告警或暂停时高亮显示 **Spend warning** 或 **Budget paused**。无预算数据的项目直接省略该行而不显示占位文案；需处理的 `budget` 诊断仍会内联写出。**Budget paused** 与列车状态分别显示。

侧栏通过只读命令 `delivery-wiki fleet-status --json` 发现知识库并刷新状态，不修改知识库。可在 **Trains in Overview** 选择 **Active only**、**All projects** 或 **Hide**。**Refresh** 提供 **Standard**、**Relaxed** 和 **Manual** 三种模式。

**Focus Supervisor** 先在同一主机上查找项目中活动的 Supervisor，再查找共享知识库根目录下标有 Supervisor 角色的活动终端。项目终端可使用 supervisor 角色或以 `supervisor-` 或 `sup-` 开头的名称。显式指定的 driver 角色优先。首个匹配组中若有多个 Supervisor，按钮将禁用。没有匹配的 Supervisor 时，按钮会选择唯一匹配的工作空间；无法唯一确定时按钮将禁用。禁用时，具体原因会直接内联显示在按钮下方，同时保留在悬停提示中。

在 **Delivery** 中点击项目卡片会聚焦该项目唯一在线的 Supervisor，否则会聚焦同一主机上唯一匹配的工作空间；未关联或目标不唯一时不执行操作。在 **Overview** 中点击未关联的列车卡片会打开 **Delivery**。共享根目录的关联因存在多个匹配而隐藏时，点击卡片仍可选择唯一匹配的工作空间。唯一的共享 Supervisor 卡片显示知识库名称，其他匹配的 Supervisor 和 Driver 卡片显示项目键。

**Refresh** 会在所有已配置目录的在线主机上重新搜索。视图隐藏时，刷新会推迟到再次可见时执行。**Observed** 显示主机的 UTC 观测时间。**Stale** 表示本地已超过三分钟未收到新数据。主机离线或请求失败时仍可能显示上次的结果。只有偏好设置会持久保存，搜索结果和数量仅保留在内存中，面板不会写入知识库。

## 安装和迁移

1. 将仓库的 `mods/delivery-radar/` 复制到 Herdr 配置目录下的 `mods/`。Windows 原生版和 Windows 开启 WSL 模式时都使用 `%USERPROFILE%\.config\herdr-app`。在 Linux、macOS 或 WSL2 发行版内直接运行 Herdr 时使用 `~/.config/herdr-app`。
2. 将仓库 `keys.json` 的 `global` 条目合并到配置目录的 `keys.json`。`delivery-radar.settle` 在 Windows 和 Linux 上用 `ctrl-shift-s`，在 macOS 上用 `cmd-shift-s`，可收起或取回当前 agent。
3. 在配置目录运行 `herdr-app check mods/delivery-radar`（Windows 可用 `herdr-app.exe`），然后重启 Herdr。

更新时先备份本地修改，再覆盖 `mods/delivery-radar/`。从 `t3-inbox` 迁移时，备份 `keys.json` 并移走旧的独立版，替换 `t3-inbox.settle` 绑定。若保留原版并行使用，请分配不同的快捷键。终端标签会保留，筛选等本地偏好需重新设置。回滚时移走新版并恢复原目录和按键，然后重启 Herdr。

## 单独使用

- 默认停靠在左侧，宽 300。
- 布局给了就用的 props，没给时：`newMenu`（New tab in… 打开这个 mod；否则用自带的 `new-menu`）、`menu`（卡片的右键菜单；否则没有，因为自带的 `menu` 没有 agent 菜单）和 `home`（Settle 当前查看的 agent 后回 Home；否则照 T3 跳到下一张卡片）。
- Settle 和 Snooze 的状态是 agent 自己终端上的标签（`hc label <address> settled=<ms>:<turn>`、`snoozed=<到期 ms>`）：随终端结束，所有 mod 和窗口都读得到。收纳区折叠、筛选和上次看到的状态在 mod 的 `localStorage`；画出来的行以 `delivery-radar.rows` 共享，供布局的按键遍历。
- Herdr T3 标签栏额外做的（它自己按键的取消 Settle `t3-tabs.unsettled`、已 Settle agent 隐藏的完成点），单独使用时没有。
- Windows 原生版以及 Linux、macOS、直接运行 Herdr 的 WSL2 在主目录内用 `fs/promises` 读取图标，用 `readTextFile` 读取页面。可选的 `git rev-parse --show-toplevel` 用于定位仓库，失败时使用当前目录。
- Windows 的 WSL 模式、SSH 及命名的 WSL2 机器在目标环境运行 `sh` 和 `base64`。本地 POSIX 读取主目录外的文件被拒时也尝试此方式。Windows 原生版被拒或工具不可用时显示首字母或文件夹。图标缓存在应用目录的 `cache/t3-icons/`。
- Inbox 在窗格所在的机器上用 `git rev-parse` 和 `git worktree list --porcelain -z` 识别链接工作树。

## 注意

- `hc label` 写入的 Settle 或 Snooze 标签大约 0.65 秒后才出现在 `terminals()`。先把新值记为待定，让行立即移动；写入失败就撤回，并发一条错误 `notify`。慢速远程下，同一个标签的多次写入可能以任意顺序落地：有不止一次在途时保留最后一次意图，全部返回后若标签不符就再写一次。
- `terminals()[].status_ms` 只是 App 启动时的值，仅在 mod 自己看到变化前兜底。
- 记录变化时间时把 `done` 和 `idle` 视为同一状态：查看一个 done 的 agent 会让它变 idle，而查看不算新动态。
- 没有窗格的子 agent 不在 `agents()` 里，要沿 `terminals()` 的 `parent` 找。
- 卡片移走时不会触发指针离开事件：Settle / Un-settle 时清掉悬停状态。
- 悬停样式能作用到文字，作用不到 `svg`；把悬停做成状态，图标和文字才能一起变亮。
- Herdr 只对元素后续的变化做缓动：移动的行要换新 id，先在原位画一次，再放开。
- `sidebar-lists` 使用 column 布局时可能没有 `active`，此时按 Inbox 处理。隐藏侧栏或切到 Lists 时取消自动定位。
- 对话框的 `localStorage` 与侧栏隔离。通过 `delivery-radar.save-settings` 将设置传回侧栏，由侧栏保存。
- 计算行位置和拖放目标时，计入按缩放比例换算后的 Trains 实测高度。
- 程序可用 `scroll_to_item` 定位行。索引按列表的所有直接子项计算，包括 Trains 和各组标题。
- `.tooltip()` 只接受字符串且用外壳自己的样式，所以用 `HoverCard`；它不会翻转，窗口底部的控件要自己向上打开。详情卡片是实色的：T3 的毛玻璃会模糊背后内容，mod 做不到。
- 不做自动 Settle。Settle 从不影响进程。

## 完成标准

- `herdr-app check mods/delivery-radar` 通过。
- 悬停已结束的 agent 出现 `✓ Settle`；点击后一秒内移入 Settled，`hc get <address> --json` 里有 `settled=<ms>:<turn>`。
- 这次 Settle 显示 `Settled 1 agent, Undo` 5 秒；Undo 恢复原样。
- 把工作中的 agent Snooze 1 小时后，它进入 Snoozed；出现权限请求时显示 Needs you，答复后再次隐藏。到点后标 `Woke` 醒来。
- 悬停卡片时，详情在旁边淡入；移到下一张卡片时，立即显示它的详情。
- 给这个 agent 发新提示，它进入 Working，收纳标签被清除。
- 悬停已 Settle 的行，点箭头，它回到 Done。
- 已 Settle 超过 10 个时，展开的收纳区显示 10 个和 `Show N more`。
- `agent.next` 按区域顺序遍历所选空间中的所有 agent，包括折叠的行。
