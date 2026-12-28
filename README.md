# Delivery Radar for Herdr App

English · [中文](README.zh-CN.md)

A Herdr App sidebar mod with [T3 Code](https://github.com/pingdotgg/t3code)-style Settle: agents that need you stay up top as cards; finished ones are settled by hand into a quiet list at the bottom and come back on new work.

![Delivery Radar](preview.png)

Delivery Radar is derived from [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox) under [Apache-2.0](LICENSE).

Type in Search to find an agent. Click a result or use ↑, ↓ and Enter to open it.

## Install

1. Copy the repository's `mods/delivery-radar/` into `mods/` under the Herdr configuration directory. Windows uses `%USERPROFILE%\.config\herdr-app` even in Windows + WSL mode. Linux, macOS and Herdr running directly inside WSL2 use `~/.config/herdr-app`.
2. Merge the `global` entries from this repository's `keys.json` into your configuration's `keys.json`. Use `ctrl-shift-s` on Windows/Linux or `cmd-shift-s` on macOS to run `delivery-radar.settle` and settle or restore the agent in view.
3. From the configuration directory run `herdr-app check mods/delivery-radar` (`herdr-app.exe` on Windows), then restart Herdr.

To update, back up local edits and replace `mods/delivery-radar/`. When migrating from `t3-inbox`, back up and move aside the old standalone copy and replace its `t3-inbox.settle` binding. To keep stock Inbox alongside Delivery Radar, assign distinct shortcuts. Terminal labels survive migration. Reconfigure local preferences such as filters. To roll back, remove the new copy and restore the old directory and bindings.

## What it runs

- `hc label <agent> settled=<ms>:<turn>` when you settle or unsettle an agent, or when new work unsettles it.
- `hc label <agent> snoozed=<ms>` when you snooze an agent or it wakes.
- Native Windows and local POSIX (Linux, macOS or Herdr inside WSL2) read in-home icons with `fs/promises` and pages with `readTextFile`. Optional `git rev-parse --show-toplevel` locates the repository, falling back to the current folder.
- Windows + WSL mode (distro paths such as `/home/…`), SSH and named WSL2 machines use `sh` and `base64` on the target. Local POSIX also tries this when denied access outside home. Native Windows falls back to initials or a folder on denial, as do targets missing the tools. Icons are cached under `cache/t3-icons/` in the app directory.
- Layouts can read the displayed order from `delivery-radar.rows`. Stock Inbox keeps its own rows and icon state. See the [recipe](RECIPE.md).
