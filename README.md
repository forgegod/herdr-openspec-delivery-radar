# Delivery Radar for Herdr App

English · [中文](README.zh-CN.md)

Open **Overview** in the Herdr App sidebar to see which agents need a reply. **Needs you** comes first, followed by **Trains** and your agent groups. Search for an agent and press Enter to open it. Settle finished work to put it away until new work arrives.

![Delivery Radar showing Overview and Delivery side by side with Brief-First project cards and inline diagnostics](preview.png)

This fork of [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox) uses [Apache-2.0](LICENSE). [T3 Code](https://github.com/pingdotgg/t3code) inspired the Settle workflow. See [NOTICE](NOTICE) for changes.

## Monitor delivery

Install `delivery-wiki` on the target machine. Open **Settings**, add a folder under **Search path** and adjust **Search filter** and **Search depth**. Use **CLI tool** if the executable is outside the command search path. Choose **Save and refresh**.

Expand a wiki in **Delivery** to see bordered, monogrammed project cards led by **Briefs** (**Now**, **Next**, **Later** and **Parked** tiles, a proportional pipeline bar and smart **Intake** chips), followed by a compact **Wave** line when active and a single quiet **Spend** line when budget data exists. Host errors, actionable diagnostics and disabled **Focus Supervisor** reasons appear inline without hover, while **Overview** shows `⚠` issue counts on **Delivery** and **Trains** plus compact brief progress on each train card. The sidebar uses the read-only `delivery-wiki fleet-status --json` command. It never writes to the wikis or controls a train.

## Folded sidebar and command palette

Below 160 logical pixels, the sidebar shows icons and counts. Choose **Needs you** or **Working** to reveal the first matching agent. With search folders configured, **Trains** and **Intake** open **Delivery**. Zero and unknown (—) counts are disabled. A positive count with + is a lower bound. **Undo** appears while available. An enabled cell restores the previous wide size or 300px on first use. Keyboard focus starts on the first cell and moves to Search on expansion. `agent.next` and Settle still work while folded.

Search the palette for **Delivery Radar: Overview**, **Delivery Radar: Delivery**, **Delivery Radar: Settings** or **Delivery Radar: Refresh**. The first two save your view and leave a folded sidebar folded until you expand it. None has a default shortcut. To bind one, add an unused combination such as `"ctrl-alt-o": "delivery-radar.overview"` to `global` in `keys.json`. The other commands are `delivery-radar.delivery`, `delivery-radar.settings` and `delivery-radar.refresh`.

## Install

1. Copy the repository's `mods/delivery-radar/` into `mods/` under the Herdr configuration directory. Windows uses `%USERPROFILE%\.config\herdr-app` even in Windows + WSL mode. Linux, macOS and Herdr running directly inside WSL2 use `~/.config/herdr-app`.
2. Merge the `global` entries from this repository's `keys.json` into your configuration's `keys.json`. Use `ctrl-shift-s` on Windows/Linux or `cmd-shift-s` on macOS to run `delivery-radar.settle` and settle or restore the agent in view.
3. From the configuration directory run `herdr-app check mods/delivery-radar` (`herdr-app.exe` on Windows), then restart Herdr.

To update, back up local edits and replace `mods/delivery-radar/`. When migrating from `t3-inbox`, back up `keys.json` and move the old standalone copy aside and replace its `t3-inbox.settle` binding. To keep stock Inbox alongside Delivery Radar, assign distinct shortcuts. Terminal labels survive migration. Reconfigure local preferences such as filters. To roll back, remove the new copy and restore the old directory and bindings, then restart Herdr.

## What it runs

- `hc label <agent> settled=<ms>:<turn>` when you settle or unsettle an agent, or when new work unsettles it.
- `hc label <agent> snoozed=<ms>` when you snooze an agent or it wakes.
- Native Windows and local POSIX (Linux, macOS or Herdr inside WSL2) read in-home icons with `fs/promises` and pages with `readTextFile`. Optional `git rev-parse --show-toplevel` locates the repository, falling back to the current folder.
- Windows + WSL mode, SSH and named WSL2 machines use `sh` and `base64` on the target. Local POSIX also tries this when denied access outside home. Native Windows falls back to initials or a folder on denial, as do targets missing the tools. Icons are cached under `cache/t3-icons/` in the app directory.
- Layouts can read the displayed order from `delivery-radar.rows`. Stock Inbox keeps its own rows and icon state. See the [recipe](RECIPE.md).
