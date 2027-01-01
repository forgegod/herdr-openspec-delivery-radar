# Delivery Radar

Delivery Radar is a Herdr App sidebar modeled on the Settle sidebar of [T3 Code](https://github.com/pingdotgg/t3code).

## Overview and Delivery

Use the tabs below Search or run `delivery-radar.overview` or `delivery-radar.delivery`. The sidebar remembers your view. When configured hosts report host errors or actionable diagnostics, the **Delivery** tab shows a `⚠` issue count. Search either view for agents, then clear the query to return. Undo appears at the bottom of either view or in the layout footer.

**Overview** shows agents and trains in one scrolling list. The status strip counts agents needing attention, working agents, running trains and intake. It hides when the sidebar is shorter than 240 logical pixels.

**Needs you** comes first. Blocked agents, terminal failures and agents with blocked descendants appear here, longest wait first, with ties sorted by address. Each agent appears once. A blocked pin keeps its pin badge here, even with an active snooze or a stale settlement label.

**Trains** shows running, held and crashed trains and projects with paused budgets as bordered, monogrammed cards (or every project when **Trains in Overview** is **All projects**). Each compact card shows its title, an inline `⚠` alert line when an actionable issue affects that project, a four-field **Now**, **Next**, **Later** and **Intake** row (retaining muted **Intake 0**), and an optional single **Wave** and **Spend** line when active wave telemetry or budget data exists. Clicking the `⚠` count on the **Trains** heading or an unlinked train card opens **Delivery**. **Pinned** follows in shared pin order, then **Done** with recent replies, unseen completions and returns first. The leading sections stay expanded. **Working**, **Idle**, **Snoozed** and **Settled** show counts and start folded. Each remembers its toggle. Working and Idle use muted single lines. The focused row stays visible even in a folded shelf. Search and `agent.next` include folded agents within the selected spaces.

Hover or use the keyboard to **Pin** or **Unpin** without opening the agent. Drag within Pinned to reorder. Pinning wakes a snoozed agent. Snoozing keeps its pin, and waking it returns it to Pinned. Settle removes the pin and ends the snooze. Undo restores the previous pin position alongside newer pins.

An expired snooze shows **Woke**. Explicit Wake (button, sweep or drag) on an unpinned agent and Un-settle bring the agent to Done even with Idle folded. The return survives reload until viewed, settled again or given new work. If the agent was already in view, the return lasts until focus leaves or new work or settlement clears it.

The shared list `t3.pins` controls pin membership and order. Live terminals persist `herdr.pinned=1`. On startup, each machine contributes missing pins once, when its terminals first appear. Later shared changes update the labels. Refused pin writes roll back quietly.

![Delivery Radar](preview.png)

Delivery Radar is derived from [JinJieBeWater/herdr-t3-inbox](https://github.com/JinJieBeWater/herdr-t3-inbox) under [Apache-2.0](LICENSE). See [NOTICE](NOTICE).

## Folded sidebar and command palette

Below 160 logical pixels, the sidebar shows icons and counts. Choose **Needs you** or **Working** to reveal the first matching agent. With search folders configured, **Trains** and **Intake** open **Delivery**. Zero and unknown (—) counts are disabled. A positive count with + is a lower bound. **Undo** appears while available. An enabled cell restores the previous wide size or 300px on first use. Keyboard focus starts on the first cell and moves to Search on expansion. `agent.next` and Settle still work while folded.

Search the palette for **Delivery Radar: Overview**, **Delivery Radar: Delivery**, **Delivery Radar: Settings** or **Delivery Radar: Refresh**. The first two save your view and leave a folded sidebar folded until you expand it. None has a default shortcut. To bind one, add an unused combination such as `"ctrl-alt-o": "delivery-radar.overview"` to `global` in `keys.json`. The other commands are `delivery-radar.delivery`, `delivery-radar.settings` and `delivery-radar.refresh`.

## Delivery setup

Install `delivery-wiki` on each host you want to monitor. Use the gear or **Set up delivery** for this computer. For a remote machine, open **Delivery** and choose **Settings** beside its name. The board and settings form each use the full scrolling area. Add folders under **Search path** and select **Save and refresh**. **Search filter** defaults to `*-delivery-wiki` and **Search depth** defaults to 3 (0–64). Depth 0 checks the root itself. Remove all roots to stop polling that host.

Use paths as the host sees them. **Browse** uses the local picker when available. Enter remote paths directly. On Windows with WSL, enter a Linux path inside the distribution. The Windows folder picker is hidden because it returns Windows paths. If the bare command fails or **CLI not found** appears, set **CLI tool** (`cliPath`) to the executable on that host. For a Windows npm shim, specify `delivery-wiki.cmd` or its full path. Custom installations can use a full executable path, without shell arguments.

Expand a two-line wiki header to see its bordered, monogrammed project cards. Folding a wiki hides its body cards cleanly while keeping the header's project count, **Intake** total and actionable `⚠` issue count visible. Host errors are mapped to safe curated messages and rendered inline alongside unmatched vault diagnostics, wiki alerts and grouped idle summaries (more than three uninitialized idle projects collapse into one muted wiki note instead of inflating `⚠` issue badges). Inside each card, **Briefs** comes first with **Now**, **Next**, **Later** and **Parked** count tiles, a proportional pipeline bar when positive counts exist, and smart **Intake** chips (collapsing four known zeroes to **Intake 0**). **Intake** adds incoming, pending, held and pending notes, and the wiki total covers all its projects. A plain number is exact, including zero. **4+** means at least four known items. **—** means a count is unavailable or the known subtotal is zero with missing data. Actionable project diagnostics appear inline directly below the title, and routine notes (such as **Other bus target**, where another project receives bus items while this project's notes still count) or ungrouped idle notes appear at the bottom without requiring hover.

When a train has wave numbers, a deadline or an active lifecycle state (`running`, `held`, `crashed`, `ready` or `ended`), a compact **Wave** line and slim 3px bar show the current **Wave**, remaining allocation (for example `7 of 10 left`, warning below 20% when the total is known) and estimated **Time left** using the local clock (or **No wall limit**). Empty idle wave rows are omitted. Clock skew affects **Time left**, and reaching zero does not stop a train.

When budget telemetry exists, a single quiet **Spend** footer line shows rolling **Day** and **Week** USD usage (with `/ $cap` when capped; run limits may still apply when uncapped) and elevates to **Spend warning** or **Budget paused** only when signals or a pause are active. Projects without budget telemetry omit the footer line instead of showing filler text; actionable `budget` diagnostics still appear inline. **Budget paused** is independent of train status.

Discovery and updates use the read-only command `delivery-wiki fleet-status --json`. In **Trains in Overview**, choose **Active only**, **All projects** or **Hide**. For **Refresh**, choose **Standard**, **Relaxed** or **Manual**.

**Focus Supervisor** looks on the same host for a live project Supervisor first, then a Supervisor labelled at the shared wiki root. Project terminals can use the supervisor role or a name starting with `supervisor-` or `sup-`. An explicit driver role takes precedence. If the first matching group has several Supervisors, the button stays disabled. With no Supervisor, it selects a unique matching space or stays disabled. When disabled, the reason appears inline below the button as well as in its tooltip.

Clicking a project card on **Delivery** focuses its unique live Supervisor or, failing that, a unique matching space on the same host, and does nothing if unlinked or ambiguous; on **Overview**, clicking an unlinked train card opens **Delivery**. The card can still focus a unique matching space when ambiguous shared-root links are hidden. A single shared Supervisor’s card shows the wiki name. Other matched Supervisor and Driver cards show the project key.

**Refresh** repeats discovery on all online machines with configured folders. Hidden views defer refresh until visible. **Observed** shows the host timestamp in UTC. **Stale** means three minutes have passed since local receipt. An offline host or failed request can leave its last reading visible. Only preferences persist. Discovery and counts stay in memory, and the panel never writes to the wikis.

## Installation and migration

1. Copy the repository's `mods/delivery-radar/` into `mods/` under the Herdr configuration directory. Windows uses `%USERPROFILE%\.config\herdr-app` even in Windows + WSL mode. Linux, macOS and Herdr running directly inside WSL2 use `~/.config/herdr-app`.
2. Merge the `global` entries from this repository's `keys.json` into your configuration's `keys.json`. Use `ctrl-shift-s` on Windows/Linux or `cmd-shift-s` on macOS to run `delivery-radar.settle` and settle or restore the agent in view.
3. From the configuration directory run `herdr-app check mods/delivery-radar` (`herdr-app.exe` on Windows), then restart Herdr.

To update, back up local edits and replace `mods/delivery-radar/`. When migrating from `t3-inbox`, back up `keys.json` and move the old standalone copy aside and replace its `t3-inbox.settle` binding. To keep stock Inbox alongside Delivery Radar, assign distinct shortcuts. Terminal labels survive migration. Reconfigure local preferences such as filters. To roll back, remove the new copy and restore the old directory and bindings, then restart Herdr.

## On its own

- The default dock is on the left, 300 pixels wide.
- Props it takes when a layout gives them, else: `newMenu` (New tab in… opens that mod; else the shipped `new-menu`), `menu` (a card's right-click menu; else none, as the shipped `menu` has no agent's) and `home` (settling the agent in view goes back to Home; else, as T3, to the next card).
- Settled and snoozed state are terminal labels on the agent itself (`hc label <address> settled=<ms>:<turn>`, `snoozed=<wake ms>`): they end with the terminal, and every mod and window can read them. Shelf folding, the filter and the last seen states are in the mod's `localStorage`; the rows as drawn are shared as `delivery-radar.rows` for a layout's keys to walk them.
- What Herdr T3's tab bar adds, its own key's returns (`t3-tabs.unsettled`) and the settled agent's hidden done dot, isn't there alone.
- Native Windows and local POSIX (Linux, macOS or Herdr inside WSL2) read in-home icons with `fs/promises` and pages with `readTextFile`. Optional `git rev-parse --show-toplevel` locates the repository, falling back to the current folder.
- Windows + WSL mode, SSH and named WSL2 machines use `sh` and `base64` on the target. Local POSIX also tries this when denied access outside home. Native Windows falls back to initials or a folder on denial, as do targets missing the tools. Icons are cached under `cache/t3-icons/` in the app directory.
- Inbox uses `git rev-parse` and `git worktree list --porcelain -z` on the pane's machine to identify linked checkouts.

## Watch out

- A Settle or Snooze label written with `hc label` takes about 0.65s to come back in `terminals()`. Keep the new value as pending so the row moves at once; drop it on failure and show an error `notify`. On a slow remote, writes to one label can land in any order: while more than one is out, keep the last intent and, once all have answered, write it again if the label says otherwise.
- `terminals()[].status_ms` is only as of the app's start; it is a fallback until the mod sees a change itself.
- Treat `done` and `idle` as one when tracking change times: looking at a done agent turns it idle, and looking is not news.
- Sub-agents without a pane aren't in `agents()`; walk `terminals()` by `parent` for them.
- A card moves away without a pointer-leave event: clear the hover state on Settle / Un-settle.
- A hover style reaches text but not an `svg`; keep hover as state so icon and label brighten together.
- Herdr eases only later changes to an element: a row that moves gets a new id, is drawn once where it was, then let go.
- In column mode `sidebar-lists` can omit `active`. Treat that as Inbox. Hide the sidebar or switch to Lists to cancel automatic reveal.
- Dialog `localStorage` is isolated. Pass changes back with `delivery-radar.save-settings` so the sidebar persists them.
- Include the measured Trains height divided by zoom when placing rows and calculating drag targets.
- Use `scroll_to_item` for programmatic reveal. Its index counts every direct list child, including Trains and shelf headers.
- `.tooltip()` takes only a string in the shell's own style, hence a `HoverCard`; it doesn't flip, so what sits at the window's bottom must open upward itself. The details card is solid: T3's glass blurs what's behind it, and a mod can't.
- No auto-settle. Settling never touches the process.

## Done when

- `herdr-app check mods/delivery-radar` passes.
- A finished agent shows `✓ Settle` on hover; clicking moves it to Settled within a second and `hc get <address> --json` shows `settled=<ms>:<turn>`.
- That Settle shows `Settled 1 agent, Undo` for 5s; Undo puts it back as it was.
- Snoozing a working agent for 1 hour moves it to Snoozed; a permission prompt shows it as Needs you, and answering it hides it again. Due, it wakes marked `Woke`.
- Hovering a card fades its details in beside it; moving to the next card shows that one's at once.
- Sending that agent a new prompt moves it to Working and clears its settlement label.
- Hovering a settled row and clicking the arrow returns it to Done.
- With 11+ settled agents, the open shelf shows 10 and `Show N more`.
- `agent.next` walks all scoped agents in section order, including folded rows.
