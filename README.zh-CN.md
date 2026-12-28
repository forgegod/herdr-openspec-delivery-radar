# Delivery Radar for Herdr App

[English](README.md) · 中文

Herdr App 的侧栏 mod，带 [T3 Code](https://github.com/pingdotgg/t3code) 式 Settle：需要你处理的 agent 以卡片形式留在上方；处理完的手动 Settle，收进底部安静的列表；有新工作时自动回来。

![Delivery Radar](preview.png)

Delivery Radar 基于 [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox)，沿用 [Apache-2.0](LICENSE) 许可证。

在 Search 输入名字即可查找 agent。点击结果，或用 ↑、↓ 选择后按 Enter 打开。

## 安装

1. 将仓库的 `mods/delivery-radar/` 复制到 Herdr 配置目录下的 `mods/`。Windows 原生版和 Windows 开启 WSL 模式时都使用 `%USERPROFILE%\.config\herdr-app`。在 Linux、macOS 或 WSL2 发行版内直接运行 Herdr 时使用 `~/.config/herdr-app`。
2. 将仓库 `keys.json` 的 `global` 条目合并到配置目录的 `keys.json`。`delivery-radar.settle` 在 Windows 和 Linux 上用 `ctrl-shift-s`，在 macOS 上用 `cmd-shift-s`，可收起或取回当前 agent。
3. 在配置目录运行 `herdr-app check mods/delivery-radar`（Windows 可用 `herdr-app.exe`），然后重启 Herdr。

更新时先备份本地修改，再覆盖 `mods/delivery-radar/`。从 `t3-inbox` 迁移时，备份并移走旧的独立版，替换 `t3-inbox.settle` 绑定。若保留原版并行使用，请分配不同的快捷键。终端标签会保留，筛选等本地偏好需重新设置。回滚时移走新版并恢复原目录和按键。

## 它会运行什么

- Settle、取消 Settle，或新工作让 agent 自动回来时，运行 `hc label <agent> settled=<ms>:<turn>`。
- Snooze 或唤醒 agent 时，运行 `hc label <agent> snoozed=<ms>`。
- Windows 原生版以及 Linux、macOS、直接运行 Herdr 的 WSL2 在主目录内用 `fs/promises` 读取图标，用 `readTextFile` 读取页面。可选的 `git rev-parse --show-toplevel` 用于定位仓库，失败时使用当前目录。
- Windows 的 WSL 模式（如发行版中的 `/home/…`）、SSH 及命名的 WSL2 机器在目标环境运行 `sh` 和 `base64`。本地 POSIX 读取主目录外的文件被拒时也尝试此方式。Windows 原生版被拒或工具不可用时显示首字母或文件夹。图标缓存在应用目录的 `cache/t3-icons/`。
- 布局可通过 `delivery-radar.rows` 读取行顺序，原版 Inbox 的行和图标状态独立。详见 [使用说明](RECIPE.zh-CN.md)。
