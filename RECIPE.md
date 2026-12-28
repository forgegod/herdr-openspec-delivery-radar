# Delivery Radar

A sidebar for Herdr App that keeps only the agents still asking for your attention in sight, as cards, newest news first. Agents you are done with are settled by hand and sink into a quiet, folded list at the bottom; any new work brings them back. Modeled on the Settle sidebar of [T3 Code](https://github.com/pingdotgg/t3code).

![Delivery Radar](preview.png)

Delivery Radar is derived from [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox) under [Apache-2.0](LICENSE).

## Installation and migration

1. Copy the repository's `mods/delivery-radar/` into `mods/` under the Herdr configuration directory. Windows uses `%USERPROFILE%\.config\herdr-app` even in Windows + WSL mode. Linux, macOS and Herdr running directly inside WSL2 use `~/.config/herdr-app`.
2. Merge the `global` entries from this repository's `keys.json` into your configuration's `keys.json`. Use `ctrl-shift-s` on Windows/Linux or `cmd-shift-s` on macOS to run `delivery-radar.settle` and settle or restore the agent in view.
3. From the configuration directory run `herdr-app check mods/delivery-radar` (`herdr-app.exe` on Windows), then restart Herdr.

To update, back up local edits and replace `mods/delivery-radar/`. When migrating from `t3-inbox`, back up and move aside the old standalone copy and replace its `t3-inbox.settle` binding. To keep stock Inbox alongside Delivery Radar, assign distinct shortcuts. Terminal labels survive migration. Reconfigure local preferences such as filters. To roll back, remove the new copy and restore the old directory and bindings.

## On its own

- The default dock is on the left, 300 pixels wide.
- Props it takes when a layout gives them, else: `newMenu` (New tab in… opens that mod; else the shipped `new-menu`), `menu` (a card's right-click menu; else none, as the shipped `menu` has no agent's) and `home` (settling the agent in view goes back to Home; else, as T3, to the next card).
- Settled and snoozed state are terminal labels on the agent itself (`hc label <address> settled=<ms>:<turn>`, `snoozed=<wake ms>`): they end with the terminal, and every mod and window can read them. Shelf folding, the filter and the last seen states are in the mod's `localStorage`; the rows as drawn are shared as `delivery-radar.rows` for a layout's keys to walk them.
- What Herdr T3's tab bar adds, its own key's returns (`t3-tabs.unsettled`) and the settled agent's hidden done dot, isn't there alone.
- Native Windows and local POSIX (Linux, macOS or Herdr inside WSL2) read in-home icons with `fs/promises` and pages with `readTextFile`. Optional `git rev-parse --show-toplevel` locates the repository, falling back to the current folder.
- Windows + WSL mode (distro paths such as `/home/…`), SSH and named WSL2 machines use `sh` and `base64` on the target. Local POSIX also tries this when denied access outside home. Native Windows falls back to initials or a folder on denial, as do targets missing the tools. Icons are cached under `cache/t3-icons/` in the app directory.
- Inbox uses `git rev-parse` and `git worktree list --porcelain -z` on the pane's machine to identify linked checkouts.

## Watch out

- A label written with `hc label` takes about 0.65s to come back in `terminals()`. Keep the new value as pending so the row moves at once; drop it on failure and show an error `notify`. On a slow remote, writes to one label can land in any order: while more than one is out, keep the last intent and, once all have answered, write it again if the label says otherwise.
- `terminals()[].status_ms` is only as of the app's start; it is a fallback until the mod sees a change itself.
- Treat `done` and `idle` as one when tracking change times: looking at a done agent turns it idle, and looking is not news.
- Sub-agents without a pane aren't in `agents()`; walk `terminals()` by `parent` for them.
- A card moves away without a pointer-leave event: clear the hover state on Settle / Un-settle.
- A hover style reaches text but not an `svg`; keep hover as state so icon and label brighten together.
- Herdr eases only later changes to an element: a row that moves gets a new id, is drawn once where it was, then let go.
- Herdr can't scroll a plain list from code, so unlike T3 the row in view isn't scrolled into view.
- `.tooltip()` takes only a string in the shell's own style, hence a `HoverCard`; it doesn't flip, so what sits at the window's bottom must open upward itself. The details card is solid: T3's glass blurs what's behind it, and a mod can't.
- No auto-settle. Settling never touches the process.

## Done when

- `herdr-app check mods/delivery-radar` passes.
- A finished agent shows `✓ Settle` on hover; clicking moves it to Settled within a second and `hc get <address> --json` shows `settled=<ms>:<turn>`.
- That Settle shows `Settled 1 agent, Undo` for 5s; Undo puts it back as it was.
- Snoozing a working agent for 1 hour moves it to Snoozed; a permission prompt shows it as Needs you, and answering it hides it again. Due, it wakes marked `Woke`.
- Hovering a card fades its details in beside it; moving to the next card shows that one's at once.
- Sending that agent a new prompt brings it back to the cards and removes the label.
- Hovering a settled row and clicking the arrow puts it on top of the cards.
- With 11+ settled agents, the open shelf shows 10 and `Show N more`.
- `agent.next` walks the cards in their shown order.
