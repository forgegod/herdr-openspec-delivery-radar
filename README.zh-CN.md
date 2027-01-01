# Delivery Radar for Herdr App

[English](README.md) · 中文

在 Herdr App 侧栏中，打开 **Overview**，先处理 **Needs you** 中受阻的 agent，再查看 **Trains** 和 **Working**。用 Search 查找 agent，按 Enter 打开。完成后可用 Settle 将它收起，有新工作时它会自动回到列表。

![Delivery Radar 双栏预览：Overview 与 Delivery 中的项目卡片、Brief 进度和内联诊断](preview.png)

本项目是 [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox) 的分支，采用 [Apache-2.0](LICENSE) 许可证。Settle 的设计灵感来自 [T3 Code](https://github.com/pingdotgg/t3code)。改动见 [NOTICE](NOTICE)。

## 查看交付进度

在目标主机安装 `delivery-wiki`。打开 **Settings**，用 **Search path** 添加搜索目录，用 **Search filter** 和 **Search depth** 限定范围。找不到命令时，在 **CLI tool** 指定可执行文件。点击 **Save and refresh**。

在 **Delivery** 展开知识库，查看带边框和首字母徽标的项目卡片：顶部优先展示 **Briefs**（**Now**、**Next**、**Later**、**Parked** 计数格、按比例绘制的管线条与精简 **Intake** 标签），活动列车紧随单行 **Wave** 进度，有预算数据时底部仅显示一行静默 **Spend** 摘要。主机错误、需处理的诊断及 **Focus Supervisor** 禁用原因均直接内联写出，无需悬停；**Overview** 也会在 **Delivery** 标签、**Trains** 标题和紧凑列车卡片中同步显示 `⚠` 问题计数与 Brief 进度。侧栏只读调用 `delivery-wiki fleet-status --json`，不会写入知识库或控制列车。

## 折叠侧栏与命令面板

宽度低于 160 个逻辑像素时，侧栏显示图标和数量。点击 **Needs you** 或 **Working** 可定位到该组的第一个 agent。配置搜索目录后，点击 **Trains** 或 **Intake** 可进入 **Delivery**。零值和未知值（—）不可点击，带 + 的正数表示已知下限。可撤销时会出现 **Undo**。点击有效按钮会恢复上次展开的宽度，首次默认为 300 像素。键盘从第一个按钮开始，展开后焦点转到 Search。折叠时仍可使用 `agent.next` 和 Settle。

在命令面板搜索 **Delivery Radar: Overview**、**Delivery Radar: Delivery**、**Delivery Radar: Settings** 或 **Delivery Radar: Refresh**。前两项会记住所选视图，侧栏保持折叠，手动展开后即可查看。这四项没有默认快捷键。可在 `keys.json` 的 `global` 中自行添加未占用的组合，例如 `"ctrl-alt-o": "delivery-radar.overview"`。其余命令为 `delivery-radar.delivery`、`delivery-radar.settings` 和 `delivery-radar.refresh`。

## 安装

1. 将仓库的 `mods/delivery-radar/` 复制到 Herdr 配置目录下的 `mods/`。Windows 原生版和 Windows 开启 WSL 模式时都使用 `%USERPROFILE%\.config\herdr-app`。在 Linux、macOS 或 WSL2 发行版内直接运行 Herdr 时使用 `~/.config/herdr-app`。
2. 将仓库 `keys.json` 的 `global` 条目合并到配置目录的 `keys.json`。`delivery-radar.settle` 在 Windows 和 Linux 上用 `ctrl-shift-s`，在 macOS 上用 `cmd-shift-s`，可收起或取回当前 agent。
3. 在配置目录运行 `herdr-app check mods/delivery-radar`（Windows 可用 `herdr-app.exe`），然后重启 Herdr。

更新时先备份本地修改，再覆盖 `mods/delivery-radar/`。从 `t3-inbox` 迁移时，备份 `keys.json` 并移走旧的独立版，替换 `t3-inbox.settle` 绑定。若保留原版并行使用，请分配不同的快捷键。终端标签会保留，筛选等本地偏好需重新设置。回滚时移走新版并恢复原目录和按键，然后重启 Herdr。

## 它会运行什么

- Settle、取消 Settle，或新工作让 agent 自动回来时，运行 `hc label <agent> settled=<ms>:<turn>`。
- Snooze 或唤醒 agent 时，运行 `hc label <agent> snoozed=<ms>`。
- Windows 原生版以及 Linux、macOS、直接运行 Herdr 的 WSL2 在主目录内用 `fs/promises` 读取图标，用 `readTextFile` 读取页面。可选的 `git rev-parse --show-toplevel` 用于定位仓库，失败时使用当前目录。
- Windows 的 WSL 模式、SSH 及命名的 WSL2 机器在目标环境运行 `sh` 和 `base64`。本地 POSIX 读取主目录外的文件被拒时也尝试此方式。Windows 原生版被拒或工具不可用时显示首字母或文件夹。图标缓存在应用目录的 `cache/t3-icons/`。
- 布局可通过 `delivery-radar.rows` 读取行顺序，原版 Inbox 的行和图标状态独立。详见 [使用说明](RECIPE.zh-CN.md)。
