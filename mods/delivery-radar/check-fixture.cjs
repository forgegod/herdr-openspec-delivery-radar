const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const kit = require("./check-kit.js");
const element = kit.elements({ args: "all" }), { find } = kit;
// A mod as Herdr would load it (kit.bundle), button.js's helpers kept to the three the inbox imports.
const bundle = (dir, file = "main.js", seen = new Set()) => kit.bundle((name) => fs.readFileSync(path.join(dir, name), "utf8"), file,
  (name, src) => name === "button.js" ? "const { button, radiusOf, GROUP_GAP } = (() => {\n" + kit.strip(src) + "\nreturn { button, radiusOf, GROUP_GAP }; })();" : null, seen);

function slims(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.key?.startsWith("slim-") && !node.key.startsWith("slim-corner-") && !node.key.startsWith("slim-mark-") && !node.key.startsWith("slim-space-")) out.push(node.key.slice(5));
  else for (const child of node.items) slims(child, out);
  return out;
}

function cards(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.key?.startsWith("card-")) out.push(node.key.slice(5));
  else for (const child of node.items) cards(child, out);
  return out;
}

const shelfHeaders = ["working-header", "idle-header", "snoozed-header", "settled-header"];
const inboxChildren = (tree) => find(tree, "inbox-list").items;
function shelfChildren(tree, name) {
  const children = inboxChildren(tree), start = children.findIndex((n) => find(n, `${name}-header`));
  if (start < 0) return [];
  const end = children.findIndex((n, i) => i > start && shelfHeaders.some((id) => find(n, id)));
  return children.slice(start + 1, end < 0 ? undefined : end);
}

const texts = kit.strings;

// The element whose own child is this text: a card's title, or its branch line.
function holding(node, text) {
  if (!node || typeof node !== "object") return null;
  if (node.items.includes(text)) return node;
  for (const child of node.items) { const hit = holding(child, text); if (hit) return hit; }
  return null;
}

function lineOf(node, text) {
  if (!node || typeof node !== "object") return null;
  if (node.items.some((child) => child?.items?.includes(text))) return node;
  for (const child of node.items) { const hit = lineOf(child, text); if (hit) return hit; }
  return null;
}

function fixture(overrides = {}) {
  /** @type {any} */ const f = { watches: [], tick() { for (const w of [...f.watches]) if (!w.cancelled) w.fn(cx); }, pointer: { x: 0, y: 0 }, active: true, now: 1000, rows: [], terms: [], order: [], calls: [], jobs: [], timers: [], data: new Map(), pins: [], mode: "inbox", notifications: [], state: {}, options: {}, labelled: [], writes: [], orderWrites: 0 };
  let receive;
  // The real Date, with its clock at f.now.
  /** @type {any} */ const FakeDate = function (...args) { return args.length ? new Date(...args) : new Date(f.now); };
  FakeDate.now = () => f.now;
  const cx = {
    notify() { f.notified = true; }, stop_propagation() {}, bind_keys(b) { f.bound = b; },
    focus_handle: () => { const h = { focus() { f.keys = true; f.held = h; }, is_focused: () => f.held === h }; return h; },
    spawn: (fn) => f.jobs.push(fn),
    timer: {
      every(ms, fn) {
        const watch = { ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        f.watches.push(watch);
        return watch;
      },
      after(ms, fn) {
        const timer = { at: f.now + ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        f.timers.push(timer);
        return timer;
      },
    },
  };
  const env = {
    checking: () => false,
    window: Object.assign(() => ({ platform: "macos", active: f.active }), { mouse_position: () => f.pointer, viewport_size: () => ({ width: 1200, height: 800 }) }), View: class {}, div: element, image: (src) => { const e = element(); e.style.image = [src]; return e; }, svg: element, v_flex: element, h_flex: element,
    Popover: { new: (id) => element().id(id) }, HoverCard: { new: (id) => element().id(id) }, Popup: { new: (id, trigger) => element().id(id).child(trigger) }, Select: { new: (id) => element().id(id) }, Input: { new: element }, NumberInput: { new: element }, Button: { new: element },
    ScrollHandle: { new: () => ({ offset() { return { x: 0, y: this.scrollY ?? 0 }; }, scroll_to_item(index) { (f.reveals ??= []).push(index); }, release() { this.released = true; } }) },
    InputState: { new: (o = {}) => {
      f.inputs = (f.inputs ?? 0) + 1;
      let value = o.value ?? "";
      const input = { heard: {}, on(e, fn) { input.heard[e] = fn; }, value: () => value, set_value(v) { value = v; }, focus() { f.inputFocus = input; }, set_min(m) { this.min = m; } };
      return input;
    } },
    namer: () => (a) => a.mod ? f.state[`${a.mod}.titles`]?.[a.tab] || a.title : a.title ?? a.address, Date: FakeDate,
    programOf: (x) => x.mod ? f.state[`${x.mod}.program`] ?? null : x.program,
    modStatus: (x) => f.state[`${x.mod}.status`]?.[x.tab] ?? null,
    localStorage: { getItem: (k) => f.data.get(k) ?? null, setItem: (k, v) => f.data.set(k, v), removeItem: (k) => f.data.delete(k) },
    keys: () => [], agents: () => f.rows, terminals: () => [...f.terms], // a new list each call, as Herdr gives (tree.js indexes each list once)
    panes: () => [], machines: () => [{ name: "KVM", layout: "ready" }],
    spaces: () => [{ id: "s1", name: "One", tabs: [] }, { id: "s2", name: "Two", tabs: [] }],
    home: () => "/home/test",
    focused: () => ({ agent: f.rows.find((a) => a.focused)?.address }),
    theme: () => ({}), settings: () => ({}), props: () => ({}),
    layout: () => ({ id: "sidebar", hidden: f.hidden, children: [{ id: "sidebar-lists", active: f.mode }] }),
    layoutOptions: () => f.options,
    shared: (k) => k === "t3.pins" ? f.pins : f.state[k] ?? null,
    setShared: (k, v) => { f.writes.push(k); if (k === "t3.pins") f.pins = Array.from(v); else f.state[k] = v; },
    setAgentOrder: (xs) => { f.orderWrites++; f.order = Array.from(xs); },
    run: (...args) => f.calls.push(args), notify: (n) => f.notifications.push(n), openOverlay() {}, closeOverlay() {},
    hc: async (args) => { f.labelled.push(args.join(" ")); return { code: 0 }; }, nextCommand: () => new Promise((resolve) => { receive = resolve; }),
    t3Notice: { current: null, gen: 0 },
    ...overrides,
  };
  // name.js is the fake above: these cards are titled by what each test sets.
  const src = bundle(__dirname, "main.js", new Set(["name.js"]));
  const context = vm.createContext(env);
  vm.runInContext(src, context, { filename: "delivery-radar/main.js" });
  f.context = context;
  f.mod = new context.Mod(); f.mod.init({}, cx);
  f.loadAgents = () => {
    const src = bundle(path.join(__dirname, "../t3-agents"), "main.js", new Set(["name.js"]));
    const context = vm.createContext({ ...env });
    vm.runInContext(src, context);
    const mod = new context.Mod(); mod.init({}, cx);
    return () => mod.render(cx);
  };
  f.loadTabs = () => {
    const src = bundle(path.join(__dirname, "../t3-tabs"), "main.js", new Set(["name.js"]));
    const context = vm.createContext({ ...env });
    vm.runInContext(src, context);
    const mod = new context.Mod(); mod.init({}, cx);
    return mod;
  };
  f.add = (address, status = "done", ms = 100) => {
    const row = { address, status, seq: f.rows.length + 1, space: "s1", space_name: "One", pane: address, program: {}, focused: false };
    f.rows.push(row);
    f.terms.push({ address, status, status_ms: ms, state: "live", turn: 0, labels: {} });
    return row;
  };
  f.render = (now = f.now) => {
    f.now = now;
    for (const timer of f.timers) if (!timer.cancelled && timer.at <= now) { timer.cancel(); timer.fn(cx); }
    f.tree = f.mod.render(cx);
    return f.tree;
  };
  f.working = () => shelfChildren(f.tree, "working").flatMap((n) => cards(n));
  f.active = () => cards(find(f.tree, "inbox-list")).filter((a) => !f.working().includes(a) && !f.pins.includes(a));
  f.event = (id, name, e = {}) => {
    const node = find(f.tree, id);
    assert.ok(node, `missing ${id}`);
    assert.ok(node.handlers[name], `missing ${name} on ${id}`);
    node.handlers[name]({ position: { x: 20, y: 100 }, local_position: { x: 20, y: 100 }, bounds: { height: 82 }, modifiers: {}, ...e }, cx);
  };
  f.settle = () => f.mod.settleKey(cx);
  f.napping = () => shelfChildren(f.tree, "snoozed").flatMap((n) => slims(n));
  f.settled = () => shelfChildren(f.tree, "settled").flatMap((n) => slims(n));
  // Label writes run as jobs; the core's copy is what the next render reads.
  f.flush = () => { for (const job of f.jobs.splice(0)) job(cx); };
  f.command = async (name) => {
    assert.ok(name.startsWith("delivery-radar."), `not an Inbox command: ${name}`);
    assert.ok(receive, "the mod is waiting for commands");
    receive(name.slice("delivery-radar.".length));
    await new Promise(setImmediate);
    f.flush();
  };
  f.label = (address, key, value) => { f.terms.find((k) => k.address === address).labels[key] = value; };
  f.cx = cx;
  f.env = env;
  // A review in a tab of its own, and the tabs it shares its space with.
  f.review = (pane = "pm", tab = "tr", space = "s1") => {
    f.state["review.program"] = { icon: "mods/review/icons/logo.svg", tint: false, name: "Review", inbox: true };
    f.state["review.titles"] = { ...f.state["review.titles"], [tab]: `${pane} vs main` };
    const now = f.context.panes(), tabs = f.context.spaces();
    f.context.panes = () => [...now, { pane, mod: "review", tab, title: "review", terminal: null, focused: false }];
    f.context.spaces = () => tabs.map((s) => s.id === space ? { ...s, tabs: [...s.tabs, { id: tab }] } : s);
  };
  return f;
}

function fleetData(state = "idle", observed_at_ms = 42) {
  const vault = "/vault", lanes = { now: 1, next: 2, later: null, parked: 0, contributed: 0 };
  return {
    schema_version: 1, observed_at_ms,
    wikis: [{ vault, alias: "/roots/team-delivery-wiki", projects: [
      { project: "wiki", lanes, inbox: { incoming: 1, pending: 2, held: 0, pending_notes: 0 }, train: {
        state, reason: null, paused: false, wave: null, max_waves: null, waves_remaining: null, deadline_ms: null,
      }, budget: null },
      { project: "foo", lanes, inbox: { incoming: null, pending: null, held: null, pending_notes: 4 }, train: null, budget: null },
    ] }],
    diagnostics: [
      { vault, project: "foo", field: "bus", reason: "Other bus target" },
      { vault, project: "wiki", field: "later", reason: "Missing lane" },
    ],
  };
}
const fleetResult = data => ({ code: 0, stdout: JSON.stringify(data) });
const finishFleet = async f => { f.flush(); await new Promise(setImmediate); };

function trainFleet(state = "running") {
  const data = fleetData(state), p = data.wikis[0].projects[0];
  p.train = { state, reason: "runner.lock", paused: true, wave: 0, max_waves: 10, waves_remaining: 0, deadline_ms: 0 };
  p.budget = { paused: true, daily_usd: { used: 0, cap: null }, weekly_usd: { used: 8.25, cap: 10 }, signals: [
    { window: "weekly", metric: "usd", level: "warning", used: 8.25, cap: 10, percentage: 82.5 },
    { window: "daily", metric: "runs", level: "paused", used: 5, cap: 4, percentage: 125 },
  ] };
  return data;
}

module.exports = { kit, element, find, bundle, slims, cards, shelfHeaders, inboxChildren, shelfChildren, texts, holding, lineOf, fixture, fleetData, fleetResult, finishFleet, trainFleet };
