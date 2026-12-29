import { checking, exec, layout, machines, window } from "herdr";
import { sidebarParts } from "./sidebar.js";
import { loadDelivery, saveDelivery } from "./delivery-settings.js";

const DISCOVERY_TIMEOUT_MS = 10_000, SNAPSHOT_TIMEOUT_MS = 6_000;
const STALE_AFTER_MS = 180_000;
export const intakeFields = ["incoming", "pending", "held", "pending_notes"];
export const laneFields = ["now", "next", "later", "parked"];

export function deliveryStale(snapshot, now) {
  return snapshot && now - snapshot.received_at_ms >= STALE_AFTER_MS;
}

function parseFleet(stdout) {
  const data = JSON.parse(stdout);
  const name = s => typeof s === "string" && s.trim().length > 0;
  const count = v => v === null || (Number.isSafeInteger(v) && v >= 0);
  const positive = n => Number.isFinite(n) && n > 0;
  const amount = n => Number.isFinite(n) && n >= 0;
  const usage = u => amount(u?.used) && (u.cap === null || positive(u.cap));
  const signal = s => ["daily", "weekly"].includes(s?.window) && ["usd", "runs"].includes(s.metric)
    && ["warning", "paused"].includes(s.level) && amount(s.used) && positive(s.cap) && amount(s.percentage);
  const budget = b => b === null || (typeof b?.paused === "boolean" && Array.isArray(b.signals)
    && b.signals.every(signal) && usage(b.daily_usd) && usage(b.weekly_usd));
  const train = t => t === null || (["running", "held", "ready", "crashed", "ended", "idle", "unverified"].includes(t?.state)
    && (t.reason === null || name(t.reason)) && (t.paused === null || typeof t.paused === "boolean")
    && count(t.wave) && count(t.waves_remaining)
    && (t.max_waves === null || (Number.isSafeInteger(t.max_waves) && t.max_waves > 0))
    && (t.deadline_ms === null || (Number.isSafeInteger(t.deadline_ms) && Math.abs(t.deadline_ms) <= 8.64e15)));
  const validProject = p => name(p?.project) && intakeFields.every(k => count(p.inbox?.[k]))
    && laneFields.every(k => count(p.lanes?.[k])) && train(p.train) && budget(p.budget);
  const unique = (rows, key) => new Set(rows.map(row => row[key])).size === rows.length;
  const validWiki = w => name(w?.vault) && name(w.alias) && Array.isArray(w.projects)
    && w.projects.every(validProject) && unique(w.projects, "project");
  if (data?.schema_version !== 1 || !Number.isSafeInteger(data.observed_at_ms) || Math.abs(data.observed_at_ms) > 8.64e15
    || !Array.isArray(data.wikis) || !data.wikis.every(validWiki) || !unique(data.wikis, "vault")
    || !Array.isArray(data.diagnostics) || !data.diagnostics.every(d => name(d?.vault) && (d.project === null || name(d.project))
      && name(d.field) && name(d.reason))) throw new Error("Invalid fleet-status response");
  return { ...data, received_at_ms: Date.now() };
}

export function deliveryVisible(parts = sidebarParts(layout()), win = window()) {
  if (checking() || win?.visible === false || (win && "minimized" in win && win.minimized)) return false;
  const { rail, stack } = parts;
  return !rail?.hidden && !stack?.hidden && stack?.active !== "lists";
}

export const missingCli = "delivery-wiki not found · Check the command in Settings";

function deliveryLaunchError(error, command) {
  const message = String(error?.message ?? error);
  const launch = /^(?:failed to )?(?:spawn|start)\s+["'`]?(.+?)["'`]?(?::?\s+(?:ENOENT|(?:program\s+)?not found|no such file|(?:the system\s+)?cannot find|not installed)\b)/i;
  return error?.code === "ENOENT" || launch.exec(message)?.[1] === command ? missingCli : message;
}

const intervals = {
  standard: { active: 15000, idle: 60000, discovery: 300000, retry: 60000 },
  relaxed: { active: 60000, idle: 150000, discovery: 900000, retry: 150000 },
  manual: { active: Infinity, idle: Infinity, discovery: Infinity, retry: Infinity },
};

export function deliveryClient(cadence = "standard") {
  let timing = intervals[cadence];
  function schedule(state) {
    const active = state.snapshot?.wikis.some(w => w.projects.some(p => ["running", "held"].includes(p.train?.state)));
    state.snapshotAt = state.checkedAt + (active ? timing.active : timing.idle);
    // A queued refresh takes precedence over completion of a snapshot.
    if (state.discoveryAt !== 0) {
      state.discoveryAt = Math.min(state.discoveredAt + timing.discovery,
        state.failedAt == null ? Infinity : state.failedAt + timing.retry);
    }
  }

  const hosts = new Map();
  let closed = false;
  function reset(state, prefs) {
    Object.assign(state, { prefs, snapshot: null, vaults: [], error: null, discoveryAt: 0, snapshotAt: Infinity,
      folded: new Set(), stale: false, checkedAt: null, discoveredAt: null, failedAt: null });
  }

  function launch(state, cx, discover) {
    const { host, prefs, vaults } = state;
    const args = discover
      ? ["fleet-status", ...prefs.roots.flatMap(r => ["--root", r]), "--filter", prefs.filter, "--max-depth", String(prefs.maxDepth), "--json"]
      : ["fleet-status", ...vaults.flatMap(v => ["--vault", v]), "--json"];
    state.busy = discover ? "discovery" : "snapshot";
    const generation = state.generation;
    const current = () => !closed && generation === state.generation;
    cx.spawn(async cx => {
      try {
        if (!current() || !deliveryVisible() || !state.online) return;
        if (discover) {
          state.discoveredAt = Date.now();
          state.failedAt = null;
          state.discoveryAt = state.discoveredAt + timing.discovery;
        }
        let result;
        try {
          result = await exec(prefs.cliPath, args, { on: host, timeout: discover ? DISCOVERY_TIMEOUT_MS : SNAPSHOT_TIMEOUT_MS });
        } catch (error) {
          throw new Error(deliveryLaunchError(error, prefs.cliPath));
        }
        if (!current()) return;
        if (result.code !== 0) throw new Error(result.code === 127 ? missingCli : result.stderr || "fleet-status failed (" + result.code + ")");
        const data = parseFleet(result.stdout);
        if (discover) state.vaults = data.wikis.map(w => w.vault);
        else {
          // Explicit --vault returns the canonical path as alias. Keep the discovery name.
          const aliases = new Map(state.snapshot.wikis.map(w => [w.vault, w.alias]));
          for (const wiki of data.wikis) wiki.alias = aliases.get(wiki.vault) ?? wiki.alias;
        }
        state.snapshot = data;
        state.error = null;
      } catch (error) {
        if (current()) {
          state.error = String(error?.message ?? error);
          if (discover) state.failedAt = Date.now();
        }
      } finally {
        state.busy = false;
        if (current()) {
          state.checkedAt = Date.now();
          schedule(state);
        }
        if (!closed) { sync(cx); cx.notify(); }
      }
    });
  }

  // The Inbox's existing second tick and render detect visibility changes. No hidden polling timer.
  function sync(cx, parts, win) {
    if (closed) return;
    const visible = deliveryVisible(parts, win), now = Date.now();
    const available = new Map([[null, true]]);
    if (!checking()) for (const m of machines()) {
      if (m.name !== null) available.set(m.name, m.layout === "ready");
    }
    for (const host of available.keys()) if (!hosts.has(host)) {
      const state = { host, generation: 0 };
      reset(state, loadDelivery(host));
      hosts.set(host, state);
    }
    for (const state of hosts.values()) {
      const online = available.get(state.host) === true;
      const stale = Boolean(deliveryStale(state.snapshot, now));
      if (state.stale !== stale || (state.online !== undefined && state.online !== online)) cx.notify();
      state.stale = stale;
      state.online = online;
      const enabled = visible && online && state.prefs.roots.length > 0;
      // Reconnecting alone must not restart Manual after a completed check.
      if (cadence === "manual") {
        if (visible && !state.visible) {
          if (state.vaults.length) state.snapshotAt = 0;
          else state.discoveryAt = 0;
        }
      } else if (enabled && !state.enabled) state.snapshotAt = 0;
      state.visible = visible;
      state.enabled = enabled;
      if (!enabled || state.busy) continue;
      const discover = now >= state.discoveryAt;
      if (discover || (state.vaults.length && now >= state.snapshotAt)) launch(state, cx, discover);
    }
  }

  return {
    hosts, sync,
    setCadence(next) {
      if (next === cadence) return;
      cadence = next;
      timing = intervals[next];
      for (const state of hosts.values()) if (state.checkedAt != null) schedule(state);
    },
    configure(host, value, cx) {
      const state = hosts.get(host);
      state.generation++;
      reset(state, saveDelivery(host, value));
      sync(cx);
    },
    refresh(host, cx) {
      const state = hosts.get(host);
      if (state.busy !== "discovery" || !deliveryVisible()) state.discoveryAt = 0;
      sync(cx);
    },
    close() { closed = true; hosts.clear(); },
  };
}
