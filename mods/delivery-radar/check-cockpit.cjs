const assert = require("node:assert/strict");
const { test } = require("node:test");
const { kit, find, texts, holding, fixture, fleetData, trainFleet, inboxChildren } = require("./check-fixture.cjs");

test("full height board scrolls long fleets and releases its handle", async () => {
  const f = fixture(), data = fleetData();
  f.add("A").focused = true; f.add("B", "working");
  data.wikis = Array.from({ length: 20 }, (_, i) => ({ ...data.wikis[0], vault: "/vault" + i }));
  f.mod.delivery.hosts.get(null).snapshot = { ...data, received_at_ms: f.now };
  f.mod.selectView("delivery", f.cx); f.render();
  const panel = find(f.tree, "delivery-board");
  assert.equal(panel.style.max_h, undefined); assert.ok(panel.style.overflow_y_scroll);
  assert.deepEqual([panel.style.pt, panel.style.pb], [undefined, undefined]);
  assert.equal(find(f.tree, "inbox-list"), null);
  assert.ok(find(panel, "delivery-local-wiki-19-project-1"));
  assert.deepEqual(panel.style.min_h, [0]);
  assert.deepEqual(panel.items.at(-1).style.h, [8]);
  const handle = f.mod.boardScroll;
  assert.equal(panel.style.track_scroll[0], handle);
  assert.ok(texts(panel).includes("This computer"));
  assert.ok(texts(panel).includes("Set up KVM"));
  for (const [id, chevron] of [
    ["delivery-local", find(panel, "delivery-local").items.at(-1)],
    ["delivery-local-wiki-0", find(panel, "delivery-local-wiki-0").items[0].items.at(-1)],
  ]) {
    assert.deepEqual(chevron.style.size, [12], id);
    assert.match(chevron.kind, /chevron-down.svg$/, id);
  }
  f.context.window = Object.assign(() => ({ platform: "windows", active: true }), f.context.window);
  f.context.settings = () => ({ wsl: true });
  assert.ok(texts(f.render()).includes("This computer · WSL"));
  assert.equal(f.mod.boardScroll, handle);
  await f.mod.close();
  assert.ok(handle.released);
});

test("a sidebar column publishes live order, clears Woke and reveals unless hidden or in Lists", () => {
  const column = { id: "sidebar-lists", type: "column" }, rail = { id: "sidebar", children: [column] };
  const f = fixture({ layout: () => rail, props: () => ({ home: true }) });
  const a = f.add("A"), b = f.add("B", "idle");
  a.focused = true;
  f.label("B", "snoozed", "500");
  f.render();
  a.focused = false; b.focused = true;
  f.tick(); f.render();
  assert.deepEqual(f.order, ["A", "B"]);
  assert.equal(f.state["delivery-radar.rows"].view, "B");
  assert.equal(f.mod.pending.snoozed.B, "");
  assert.ok(find(inboxChildren(f.tree)[f.reveals[0]], "card-B"));
  for (const hidden of [rail, column]) {
    hidden.hidden = true;
    a.focused = !a.focused; b.focused = !b.focused;
    f.render(); f.render();
    hidden.hidden = false;
  }
  column.active = "lists";
  const writes = f.orderWrites;
  f.add("C"); b.focused = false; a.focused = true;
  f.render(); f.tick(); f.render();
  assert.equal(f.reveals.length, 1);
  assert.equal(f.orderWrites, writes);
  assert.equal(f.state["delivery-radar.rows"].view, "B");
});

test("bar controls, refresh eligibility, status values, theme colors and responsive setup", () => {
  const theme = { blocked: "blocked", working: "work", accent: "accent", dim: "dim" };
  const f = fixture({ theme: () => theme });
  f.state["t3.focus"] = "on";
  f.render();
  const bar = find(f.tree, "cockpit-bar"), strip = () => find(f.tree, "cockpit-strip");
  assert.deepEqual(bar.style.h, [32]);
  assert.deepEqual(bar.items[0].style.role, ["tab_list"]);
  assert.deepEqual(find(bar, "cockpit-overview").style.aria_selected, [true]);
  for (const key of ["overview", "delivery", "settings", "refresh"])
    assert.deepEqual(find(bar, "cockpit-" + key).style.tab_index, [0]);
  assert.deepEqual(texts(strip()), ["0", "Needs you", "0", "Working", "Set up delivery"]);
  assert.equal(strip().items[0].handlers.on_click, undefined);
  const refresh = () => find(f.tree, "cockpit-refresh");
  assert.deepEqual(refresh().style.accessibility_label, ["Choose folders in Settings first"]);
  assert.equal(refresh().handlers.on_click, undefined);
  f.event("cockpit-refresh", "on_hover");
  f.event("tip-over-cockpit-refresh", "on_hover"); f.render(f.now + 160);
  assert.ok(texts(f.tree).includes("Choose folders in Settings first"));
  const overlays = [], inputs = f.inputs;
  f.context.openOverlay = spec => overlays.push(spec);
  f.event("cockpit-setup", "on_click"); f.render();
  f.event("cockpit-settings", "on_click");
  assert.equal(overlays.length, 2);
  for (const spec of overlays) {
    assert.equal(spec.kind, "dialog");
    assert.equal(spec.props.cockpitSettings.host, null);
  }
  assert.equal(f.inputs, inputs);
  f.mod.selectView("overview", f.cx);
  f.add("A", "blocked"); f.add("B", "working");
  const client = f.mod.delivery, local = client.hosts.get(null), remote = client.hosts.get("KVM");
  local.prefs.roots = ["/roots"];
  local.snapshot = fleetData("running");
  local.discoveryAt = local.snapshotAt = Infinity;
  local.enabled = true;
  f.render();
  assert.deepEqual(texts(strip()), ["1", "Needs you", "1", "Working", "1", "Trains", "7+", "Intake"]);
  assert.deepEqual(strip().items.map(cell => cell.items[0].style.text_color[0]), ["blocked", "work", "work", "accent"]);
  const projects = local.snapshot.wikis[0].projects;
  projects.shift(); f.render();
  assert.ok(texts(strip()).includes("4+"));
  projects[0].inbox.pending_notes = 0; f.render();
  assert.ok(texts(strip()).includes("—"));
  projects[0].inbox = { incoming: 4, held: 0, pending: 0, pending_notes: 0 }; f.render();
  assert.ok(texts(strip()).includes("4"));
  const calls = [];
  client.refresh = host => calls.push(host);
  f.event("cockpit-refresh", "on_click");
  remote.prefs.roots = ["/roots"];
  remote.busy = "snapshot"; f.render();
  assert.deepEqual(refresh().style.accessibility_label, ["Checking for wikis…"]);
  assert.equal(refresh().handlers.on_click, undefined);
  remote.busy = false; remote.discoveryAt = remote.snapshotAt = Infinity; f.render();
  f.event("cockpit-refresh", "on_click");
  f.context.machines = () => []; f.render(); f.event("cockpit-refresh", "on_click");
  assert.deepEqual(calls, [null, null, "KVM", null]);
  local.prefs.roots = []; f.render();
  assert.ok(texts(strip()).includes("Intake"));
  assert.equal(find(f.tree, "cockpit-setup"), null);
  for (const height of [239, 240]) {
    f.event("delivery-radar-root", "on_size_change", { height, width: 300 }); f.render();
    assert.equal(Boolean(strip()), height === 240);
    assert.equal(f.mod.listTop, height === 240 ? 104 : 64);
  }
});

test("keyboard focus survives cockpit clicks and follows disappearing stops to Search", async () => {
  const f = fixture();
  f.add("A").focused = true;
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  const mode = f.state["t3.focus"];
  assert.ok(mode);
  const watch = f.mod.fs.watch;
  assert.equal(watch.ms, 150);
  const checkFocus = id => {
    f.render();
    for (let i = 0; i < 3; i++) {
      f.now += 150;
      assert.equal(watch.cancelled, false);
      watch.fn(f.cx);
      f.render();
    }
    assert.equal(f.state["t3.focus"], mode);
    assert.equal(f.context.onStop(f.mod), id);
    for (const key of ["overview", "delivery", "settings"])
      assert.deepEqual(find(f.tree, "cockpit-" + key).style.tab_index, [0]);
  };
  let overlay;
  f.context.openOverlay = spec => { overlay = spec; };
  for (const id of ["cockpit-delivery", "cockpit-settings", "cockpit-overview", "cockpit-setup"]) {
    f.context.focusStop(f.mod, id);
    f.event(id, "on_click");
    checkFocus(id);
  }
  const { hosts, cockpit } = overlay.props.cockpitSettings;
  hosts[0].prefs.roots = ["/roots"];
  await f.command("delivery-radar.save-settings:" + encodeURIComponent(JSON.stringify({ hosts, cockpit })));
  checkFocus("inbox-search");
  assert.equal(find(f.tree, "cockpit-setup"), null);

  f.context.focusStop(f.mod, "card-A"); f.tick();
  await f.command("delivery-radar.delivery");
  assert.equal(f.mod.fs.last, null);
  checkFocus("inbox-search");
});

test("view commands preserve top control focus during a query", async () => {
  const f = fixture();
  f.flush(); await f.command("delivery-radar.focus");
  f.mod.inlineInput.set_value("A"); f.mod.changeInline(f.cx); f.render();
  for (const [id, view] of [["inbox-new-space", "delivery"], ["inbox-new-tab", "overview"]]) {
    f.context.focusStop(f.mod, id);
    await f.command("delivery-radar." + view);
    f.render();
    assert.equal(f.context.onStop(f.mod), id);
  }
});

test("view commands leave keyboard focus inside the inline search input", async () => {
  const f = fixture();
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  f.held = null;
  f.mod.inlineInput.heard.focus({}, f.cx);
  await f.command("delivery-radar.delivery");
  assert.equal(f.context.onStop(f.mod), null);
});

test("view commands persist validated choices, preserve publication and restore focus and reveal", async () => {
  const f = fixture(), key = "cockpit.preferences";
  const defaults = { view: "overview", trains: "active", sort: "attention", cadence: "standard" };
  for (const bad of ["{", "null", "[]", '{"view":"bad","trains":false,"sort":1,"cadence":"fast"}']) {
    f.data.set(key, bad);
    assert.deepEqual(kit.plain(f.context.cockpitPreferences()), defaults);
  }
  const prefs = { view: "overview", trains: "off", sort: "name", cadence: "manual" };
  f.mod.cockpit = f.context.saveCockpit(prefs);
  f.data.set("scope", "[]");
  f.add("A").focused = true;
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  f.context.focusStop(f.mod, "card-A"); f.tick();
  assert.equal(f.mod.fs.last, "card-A");
  f.mod.requestReveal("A", f.cx);
  f.mod.hovered = f.mod.details = f.mod.napMenu = "A";
  await f.command("delivery-radar.delivery");
  f.add("B"); f.render();
  for (const name of ["hovered", "details", "napMenu", "motion", "reveal"]) assert.equal(f.mod[name], null);
  assert.deepEqual(JSON.parse(f.data.get(key)), { ...prefs, view: "delivery" });
  assert.equal(f.data.get("scope"), "[]");
  assert.ok(f.state["delivery-radar.rows"].order.includes("B"));
  f.inputFocus = null;
  await f.command("delivery-radar.focus");
  assert.equal(f.inputFocus, f.mod.inlineInput);
  for (const id of ["delivery-board", "inbox-list"]) {
    f.mod.inlineInput.set_value("A"); f.mod.changeInline(f.cx); f.render();
    for (const hidden of ["cockpit-bar", "cockpit-strip", id]) assert.equal(find(f.tree, hidden), null);
    assert.equal(f.mod.clockAt, Infinity);
    assert.ok(find(f.tree, "inbox-search-results"));
    f.mod.clearInline(f.cx); f.render();
    assert.ok(find(f.tree, id));
    if (id === "delivery-board") {
      await f.command("delivery-radar.overview"); f.render();
      assert.ok(find(inboxChildren(f.tree)[f.reveals.at(-1)], "card-A"));
    }
  }
});

test("Overview clocks survive board folding and stop during search", () => {
  const f = fixture(), state = f.mod.delivery.hosts.get(null);
  state.snapshot = trainFleet();
  state.snapshot.wikis[0].projects[0].train.deadline_ms = 9000;
  state.prefs.collapsed = true; state.folded.add("/vault");
  f.render(); f.notified = false; f.now += 1000; f.watches.find(w => w.ms === 1000).fn(f.cx);
  assert.equal(f.notified, true);
  f.mod.inline.query = "A"; f.render(); f.notified = false; f.now += 1000; f.watches.find(w => w.ms === 1000).fn(f.cx);
  assert.equal(f.notified, false);
});

test("Delivery keeps standalone Undo and agent commands available", async () => {
  const f = fixture();
  f.add("A").focused = true; f.flush();
  await f.command("delivery-radar.delivery"); f.render();
  await f.command("delivery-radar.settle"); f.render();
  assert.deepEqual(f.tree.items.at(-1).style.h, [28]);
  f.event("undo-notice-undo", "on_click");
  assert.equal(f.mod.pending.settled.A, "");
  await f.command("delivery-radar.custom-snooze:A:6000"); f.render();
  assert.equal(f.mod.pending.snoozed.A, "6000");
  await f.command("delivery-radar.undo");
  assert.equal(f.mod.pending.snoozed.A, "");
});

for (const zoom of [1, 1.1]) test("scrolled column with trains, reveal, pin reorder, drop and sweep at zoom " + zoom, () => {
  const f = fixture({ settings: () => ({ zoom }), layout: () => ({ id: "sidebar-lists", type: "column" }) });
  f.mod.listScroll.scrollY = 73;
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = fleetData("running");
  const projects = host.snapshot.wikis[0].projects;
  for (const state of ["held", "crashed", "idle", "ready"]) {
    const row = fleetData(state).wikis[0].projects[0];
    row.project = state;
    if (state === "ready") row.budget = { paused: true };
    projects.push(row);
  }
  f.add("X", "blocked");
  f.add("P"); f.add("Q"); f.pins = ["P", "Q"];
  f.add("A"); f.add("B");
  const working = f.add("W", "working");
  f.add("I", "idle"); f.add("N"); f.label("N", "snoozed", "9000");
  f.add("S"); f.label("S", "settled", "500:0");
  f.render();
  const children = inboxChildren(f.tree);
  const trains = find(f.tree, "cockpit-trains");
  assert.ok(children.includes(trains));
  assert.deepEqual(trains.style.gap, [4]);
  assert.deepEqual(trains.items.map(n => n.style.h[0]), [24, 76, 76, 76, 96]);
  assert.equal(f.mod.trainsH, 364);
  f.event("cockpit-trains", "on_size_change", { height: 260 * zoom });
  f.render();
  assert.equal(f.mod.trainsH, 260);
  const ids = ["card-X", "cockpit-trains", "pinned", "done", "inbox-shelf-start", "working-header",
    "idle-header", "snoozed-header", "settled-header", "active-rest"];
  assert.deepEqual(children.flatMap(n => ids.filter(id => find(n, id))), ids);
  const at = f.mod.motion.at;
  assert.equal(at.get("P").y, at.get("X").y + at.get("X").h + 260 + 24);
  assert.equal(at.get("m:working").y, at.get("B").y + at.get("B").h + 8);
  working.focused = true; f.render(); f.render();
  assert.ok(find(inboxChildren(f.tree)[f.reveals.at(-1)], "card-W"));
  assert.equal(f.mod.workOpen, false);
  const root = "delivery-radar-root";
  const lift = id => {
    f.event(id, "on_mouse_down:left", { local_position: { x: 20, y: 10 * zoom }, bounds: { height: 78 * zoom } });
    f.event(root, "on_mouse_move", { position: { x: 20, y: 300 * zoom }, local_position: { x: 20, y: 300 * zoom } });
    f.render();
  };
  lift("card-Q");
  f.event("pinned", "on_mouse_move"); f.render();
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.landed.y, 290 - 104 + 73);
  assert.deepEqual(f.pins, ["Q", "P"]);
  f.render(f.now + 300);
  lift("card-X");
  f.event("active-rest", "on_mouse_move"); f.render();
  assert.equal(f.mod.drag.target.section, "settled");
  assert.equal(find(f.tree, "badge-settle"), null);
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.pending.settled.X, undefined);
  f.render(f.now + 300);
  lift("card-A");
  f.event("active-rest", "on_mouse_move"); f.render();
  assert.ok(find(f.tree, "badge-settle"));
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.landed.y, 259);
  assert.ok(f.mod.pending.settled.A);
  f.mod.hovered = "Q"; f.render(f.now + 300);
  lift("settle-Q");
  f.event("card-P", "on_mouse_move"); f.render();
  f.event(root, "on_mouse_up:left");
  assert.ok(f.mod.pending.settled.P && f.mod.pending.settled.Q);
  assert.deepEqual(f.pins, []);
  f.mod.cockpit.trains = "all";
  projects[0].train.state = "unverified";
  projects.find(p => p.project === "idle").train.state = "unverified";
  projects[0].project = "zulu";
  f.render();
  assert.deepEqual(find(f.tree, "cockpit-trains").items.map(n => n.style.h[0]), [24, 76, 76, 76, 56, 24]);
  assert.equal(f.mod.trainsH, 352);
  projects[1].train = projects[0].train;
  f.render();
  assert.equal(f.mod.trainsH, 372);
  f.mod.cockpit.trains = "off";
  f.render();
  assert.equal(f.mod.trainsH, 0);
  assert.equal(f.mod.trainCount, 0);
  assert.equal(f.mod.trainsLayout, null);
});

test("switching away during motion ignores pending animation timers", () => {
  const f = fixture();
  f.add("A"); f.render();
  f.add("B"); f.render();
  assert.ok(f.mod.motion.step);
  f.event("cockpit-delivery", "on_click");
  f.render(f.now + 250);
  assert.equal(f.mod.motion, null);
  assert.ok(find(f.tree, "delivery-board"));
});

function measureRail(f, width, zoom = 1) {
  f.event("delivery-radar-root", "on_size_change", { width: width * zoom, height: 220 * zoom });
  f.render();
}

function configureRail(f) {
  const local = f.mod.delivery.hosts.get(null);
  local.prefs.roots = ["/demo"];
  local.enabled = true;
  local.discoveryAt = local.snapshotAt = Infinity;
  local.snapshot = fleetData("running");
  return local;
}

test("rail follows measured logical width, theme, strip totals and disabled states", () => {
  const theme = { blocked: "blocked", working: "work", accent: "accent", dim: "dim" };
  const f = fixture({ theme: () => theme, settings: () => ({ zoom: 1.25 }) });
  const cell = key => find(f.tree, "rail-" + key);
  assert.ok(find(f.render(), "cockpit-bar"));
  for (const w of [44, 160, 76, 159, 160, 44]) {
    measureRail(f, w, 1.25);
    assert.equal(Boolean(find(f.tree, "cockpit-bar")), w >= 160);
    assert.equal(Boolean(cell("needs")), w < 160);
  }
  assert.deepEqual(texts(f.tree), ["0", "0"]);
  assert.equal(cell("needs").handlers.on_click, undefined);
  assert.equal(cell("working").style.text_color[0], "dim");
  f.add("A", "blocked"); f.add("B", "working");
  const local = configureRail(f);
  f.render();
  assert.deepEqual(texts(f.tree), ["1", "1", "1", "7+"]);
  for (const [key, color] of [["needs", "blocked"], ["working", "work"], ["trains", "work"], ["intake", "accent"]]) {
    const n = cell(key);
    assert.deepEqual(n.style.size, [36]);
    assert.deepEqual(n.items[1].style.text_size, [11]);
    assert.match(n.items[0].kind, /\.svg$/);
    assert.deepEqual(n.style.text_color, [color]);
    assert.ok(n.handlers.on_click);
    assert.ok(n.style.accessibility_label[0].includes(texts(n)[0]));
  }
  f.event("rail-intake", "on_click");
  assert.equal(f.mod.cockpit.view, "delivery");
  local.snapshot = null; f.render();
  assert.deepEqual(texts(f.tree), ["1", "1", "0", "—"]);
  assert.equal(cell("intake").handlers.on_click, undefined);
});

for (const [key, label] of [
  ["needs", "Needs you 1 · Show first agent"],
  ["working", "Working 0 · None"],
  ["intake", "Intake — · Count unavailable"],
]) test("rail hover shows " + label, () => {
  const f = fixture();
  f.add("A", "blocked");
  configureRail(f).snapshot = null;
  f.render(); measureRail(f, 44);
  const id = "rail-" + key;
  const body = () => kit.walk(f.tree).find(n => n.key?.startsWith("tip-body-" + id + "-"));
  find(f.tree, id).handlers.on_hover(true, f.cx);
  find(f.tree, "tip-over-" + id).handlers.on_hover(true, f.cx);
  f.render(f.now + 149);
  assert.equal(body(), undefined);
  f.render(f.now + 1);
  assert.deepEqual(texts(body()), [label]);
  // The popup fades in after Herdr reports its first layout.
  f.event(body().key, "on_size_change");
  f.render();
  assert.deepEqual(body().style.opacity, [1]);
});

test("folded query and Delivery keep publishing, Settle and Undo without body work", async () => {
  const f = fixture();
  f.add("A").focused = true; f.flush(); f.render(); measureRail(f, 44);
  await f.command("delivery-radar.delivery");
  f.add("B", "working"); f.render();
  assert.deepEqual(f.order, ["A", "B"]);
  f.mod.inline.query = "A";
  f.add("C", "blocked"); f.render();
  assert.deepEqual(f.order, ["C", "A", "B"]);
  assert.equal(f.state["delivery-radar.rows"].order[0], "C");
  for (const id of ["inbox-list", "inbox-search-field", "inbox-search-results", "delivery-board", "card-A"]) assert.equal(find(f.tree, id), null);
  assert.equal(f.tree.handlers.on_mouse_move, undefined);
  assert.equal(f.mod.clockAt, Infinity);
  assert.equal(f.mod.deliveryClocks.length, 0);
  await f.command("delivery-radar.settle"); f.render();
  assert.match(find(f.tree, "rail-undo").items[0].kind, /undo.svg$/);
  f.event("rail-undo", "on_click"); f.render();
  assert.equal(f.mod.pending.settled.A, "");
  assert.equal(find(f.tree, "rail-undo"), null);
});

for (const key of ["needs", "working"]) test("rail reveals a different " + key + " agent and restores wide keyboard focus", async () => {
  const layout = Object.freeze({ id: "sidebar" });
  const f = fixture({ layout: () => layout });
  f.add("A").focused = true; f.add("B", key === "needs" ? "blocked" : "working");
  f.flush(); f.render(); measureRail(f, 320); measureRail(f, 44);
  await f.command("delivery-radar.focus"); f.render();
  f.context.focusStop(f.mod, "rail-" + key);
  f.event("rail-" + key, "on_key_down", { keystroke: "enter" });
  // Herdr delivers the focused button's click on release.
  f.event("rail-" + key, "on_click");
  assert.deepEqual(kit.plain(f.calls), [["layout.resize", { id: "sidebar", px: 320 }]]);
  f.render(); measureRail(f, 320); f.render();
  assert.equal(f.context.onStop(f.mod), "inbox-search");
  assert.equal(f.reveals.length, 1);
  assert.ok(find(inboxChildren(f.tree)[f.reveals[0]], "card-B"));
  if (key === "working") assert.equal(f.mod.workOpen, true);
});

test("rail explicit reveal respects hover, wheel, hidden sidebar and Lists", () => {
  for (const cancel of ["hover", "wheel", "hidden", "lists"]) {
    const f = fixture();
    f.add("A").focused = true; f.add("B", "blocked");
    f.render(); measureRail(f, 44); f.event("rail-needs", "on_click");
    assert.equal(f.calls[0][1].px, 300);
    if (cancel === "hidden") f.hidden = true;
    if (cancel === "lists") f.mode = "lists";
    if (cancel === "hover") f.mod.hovered = "B";
    if (cancel === "wheel") {
      f.tree.handlers.on_size_change({ width: 300, height: 400 }, f.cx);
      f.tree = f.mod.render(f.cx);
      f.event("inbox-list", "on_scroll_wheel");
    } else measureRail(f, 300);
    f.render();
    assert.equal(f.reveals?.length ?? 0, 0, cancel);
  }
});

test("rail focus follows visible stops and palette navigation leaves width alone", async () => {
  const overlays = [];
  const f = fixture({ openOverlay: spec => overlays.push(spec), layout: () => ({}) });
  f.add("A").focused = true; f.add("B", "blocked"); f.flush(); f.render();
  await f.command("delivery-radar.focus"); f.render();
  const active = () => f.context.onStop(f.mod);
  for (const id of ["card-A", "inbox-search"]) {
    f.context.focusStop(f.mod, id);
    if (id === "inbox-search") f.mod.inlineInput.heard.focus({}, f.cx);
    measureRail(f, 76);
    assert.equal(active(), "rail-needs");
    f.mod.inlineInput.heard.blur({}, f.cx);
    measureRail(f, 160);
    assert.equal(active(), "inbox-search");
  }
  measureRail(f, 44);
  f.mod.fs.last = "card-A";
  await f.command("delivery-radar.focus"); f.render();
  assert.equal(active(), "rail-needs");
  f.context.focusStop(f.mod, "rail-working");
  await f.command("delivery-radar.settings"); f.render();
  assert.equal(overlays.length, 1);
  assert.equal(active(), "rail-working");
  await f.command("delivery-radar.settle"); f.render();
  f.context.focusStop(f.mod, "rail-undo"); f.render(f.now + 5001); f.render();
  assert.equal(active(), "rail-needs");
  for (const name of ["delivery", "overview"]) {
    await f.command("delivery-radar." + name); f.render();
    assert.ok(find(f.tree, "rail-needs"));
    measureRail(f, 300);
    assert.ok(find(f.tree, name === "delivery" ? "delivery-board" : "inbox-list"));
    measureRail(f, 44);
  }
  configureRail(f); f.render(); f.event("rail-trains", "on_click");
  assert.equal(f.mod.cockpit.view, "delivery");
  assert.equal(f.calls.some(([name]) => name.startsWith("layout.")), false);
});

test("folding while typing preserves search until explicit rail navigation", () => {
  const f = fixture();
  f.add("A", "blocked");
  f.mod.inlineInput.set_value("A");
  f.mod.changeInline(f.cx);
  f.mod.inlineInput.heard.focus({}, f.cx);
  f.render(); measureRail(f, 44);
  assert.equal(f.context.onStop(f.mod), "rail-needs");
  assert.equal(f.mod.inline.query, "A");
  f.mod.inlineInput.heard.blur({}, f.cx);
  f.event("rail-needs", "on_click");
  measureRail(f, 300);
  assert.equal(f.mod.inline.query, "");
  assert.ok(find(f.tree, "card-A"));
});

test("manifest advertises exactly the four cockpit commands", () => {
  const manifest = require("./mod.json");
  assert.deepEqual(manifest, {
    place: "left", size: 300, title: "Delivery Radar", focusable: true,
    palette: ["Overview", "Delivery", "Settings", "Refresh"].map(name => ({
      title: "Delivery Radar: " + name, command: "delivery-radar." + name.toLowerCase(),
    })),
  });
});

for (const zoom of [1, 1.1]) test("Overview alerts, four-field Intake row, fallback click and exact compact heights at 300px zoom " + zoom, () => {
  const theme = {
    foreground: "#f3f4f6", muted: "#9196a1", dim: "#6b707b", border: "#272a31",
    selected: "#272a32", hover: "#1e2026", blocked: "#f59e0b", working: "#eab308",
    ansi1: "#f87171", accent: "#60a5fa",
  };
  const f = fixture({ theme: () => theme, settings: () => ({ zoom }), spaces: () => [] });
  f.render();
  f.event("delivery-radar-root", "on_size_change", { width: 300 * zoom, height: 640 * zoom });
  const local = f.mod.delivery.hosts.get(null);
  local.prefs.roots = ["/roots"];

  const makeProject = (name, train, budget, inbox, lanes = { now: 0, next: 0, later: 0, parked: 0 }) => ({
    project: name, lanes, inbox, train, budget,
  });
  const zeroInbox = { incoming: 0, pending: 0, held: 0, pending_notes: 0 };
  const unknownInbox = { incoming: null, pending: 0, held: 0, pending_notes: 0 };
  const posInbox = { incoming: 2, pending: 1, held: 0, pending_notes: 0 };
  const idleTrain = { state: "idle", reason: "no-grant", paused: false, wave: null, max_waves: null, waves_remaining: null, deadline_ms: null };
  const activeTrain = { state: "running", reason: "runner.lock", paused: false, wave: 2, max_waves: 5, waves_remaining: 3, deadline_ms: f.now + 60000 };
  const healthyBudget = { paused: false, daily_usd: { used: 1.4, cap: null }, weekly_usd: { used: 4.25, cap: 25 }, signals: [] };

  local.snapshot = {
    schema_version: 1, observed_at_ms: 42, received_at_ms: f.now,
    wikis: [{
      vault: "/v", alias: "/v/team-wiki",
      projects: [
        makeProject("combined", activeTrain, healthyBudget, posInbox, { now: 2, next: 3, later: 1, parked: 0 }),
        makeProject("activeOnly", { ...activeTrain, state: "held", reason: "" }, null, unknownInbox, { now: 0, next: 1, later: null, parked: 0 }),
        makeProject("budgetOnly", idleTrain, { ...healthyBudget, paused: true }, zeroInbox),
        makeProject("idleOnly", idleTrain, null, zeroInbox),
      ],
    }],
    diagnostics: [],
  };
  f.mod.cockpit.trains = "all";
  f.render();

  assert.deepEqual(find(f.tree, "cockpit-delivery").style.accessibility_label, ["Delivery"]);
  assert.equal(find(f.tree, "cockpit-trains-issues"), null);

  // Order by attention: activeOnly (held=1), budgetOnly (budget.paused=2), combined (running=4), idleOnly (idle=7)
  const trains = find(f.tree, "cockpit-trains");
  assert.deepEqual(trains.items.map(n => n.style.h[0]), [24, 76, 76, 76, 56]);
  assert.equal(f.mod.trainsH, 24 + (76 + 4) * 3 + (56 + 4));

  // R1-03: verify unknown ("Intake —"), positive ("Intake 3"), and confirmed zero ("Intake 0") in 16px Overview brief row
  const cardActive = find(f.tree, "cockpit-train-0");
  const cardBudget = find(f.tree, "cockpit-train-1");
  const cardCombined = find(f.tree, "cockpit-train-2");
  const cardIdle = find(f.tree, "cockpit-train-3");

  assert.ok(texts(cardActive).includes("Intake —"));
  assert.equal(holding(cardActive, "Intake —").style.text_color[0], theme.muted);

  assert.ok(texts(cardCombined).includes("Intake 3"));
  assert.equal(holding(cardCombined, "Intake 3").style.text_color[0], theme.accent);
  assert.equal(texts(cardCombined).at(-1), "Week $4.25 / $25.00");
  assert.equal(holding(cardCombined, "Week $4.25 / $25.00").style.text_color[0], theme.dim);

  assert.ok(texts(cardBudget).includes("Intake 0"));
  assert.equal(holding(cardBudget, "Intake 0").style.text_color[0], theme.dim);
  assert.ok(!texts(cardBudget).includes("No wave data"));
  assert.equal(texts(cardBudget).at(-1), "Budget paused · Week $4.25 / $25.00");

  assert.ok(texts(cardIdle).includes("Intake 0"));
  assert.equal(holding(cardIdle, "Intake 0").style.text_color[0], theme.dim);
  assert.ok(!texts(cardIdle).includes("No wave data"));

  // Add an actionable diagnostic -> Delivery tab badge, Trains heading ⚠ 1 link, and +20px compact issue cue
  local.snapshot.diagnostics.push({ vault: "/v", project: "activeOnly", field: "later", reason: "Missing lane" });
  f.render();
  const deliveryTab = find(f.tree, "cockpit-delivery");
  assert.deepEqual(deliveryTab.style.accessibility_label, ["Delivery · 1 issue"]);
  assert.ok(texts(deliveryTab).includes("1"));
  assert.equal(holding(deliveryTab, "1").style.text_color[0], theme.blocked);

  const headingIssue = find(f.tree, "cockpit-trains-issues");
  assert.ok(headingIssue);
  assert.equal(headingIssue.style.text_color[0], theme.blocked);
  assert.deepEqual(find(f.tree, "cockpit-trains").items.map(n => n.style.h[0]), [24, 96, 76, 76, 56]);
  assert.equal(f.mod.trainsH, 24 + (96 + 4) + (76 + 4) * 2 + (56 + 4));

  // Host error -> Delivery tab and Trains heading switch tone to ansi1 and increment count
  local.error = "Bearer secret_token /private/path";
  f.render();
  assert.deepEqual(find(f.tree, "cockpit-delivery").style.accessibility_label, ["Delivery · 2 issues"]);
  assert.equal(holding(find(f.tree, "cockpit-delivery"), "2").style.text_color[0], theme.ansi1);
  assert.equal(find(f.tree, "cockpit-trains-issues").style.text_color[0], theme.ansi1);
  for (const n of kit.walk(f.tree))
    assert.doesNotMatch([n.style.tooltip?.[0], ...n.items.filter(i => typeof i === "string")].join(" "), /secret_token|private/);

  // Clicking Trains heading ⚠ link opens Delivery; unlinked Overview card fallback click also opens Delivery
  f.event("cockpit-trains-issues", "on_click");
  assert.equal(f.mod.cockpit.view, "delivery");
  f.mod.selectView("overview", f.cx); f.render();
  f.event("cockpit-train-3", "on_click");
  assert.equal(f.mod.cockpit.view, "delivery");
});
